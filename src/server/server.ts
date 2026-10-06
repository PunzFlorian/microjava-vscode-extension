import {
  createConnection,
  TextDocuments,
  Diagnostic,
  DiagnosticSeverity,
  ProposedFeatures,
  InitializeParams,
  InitializeResult,
  TextDocumentSyncKind,
  type DocumentDiagnosticReport,
  TextDocumentPositionParams,
  CompletionItem,
  DocumentSymbol,
  SymbolKind,
  Location,
  ReferenceParams,
  DefinitionParams,
  Hover,
  HoverParams,
  RenameParams,
  PrepareRenameParams,
  WorkspaceEdit,
  ResponseError,
  ErrorCodes
} from 'vscode-languageserver/node';

import { TextDocument } from 'vscode-languageserver-textdocument';
import { CharStreams, CommonTokenStream, Token } from "antlr4ts";
import { ANTLRErrorListener, RecognitionException, Recognizer } from "antlr4ts";
import { fileURLToPath, pathToFileURL } from 'url';
import { existsSync, statSync } from 'fs';
import { dirname, join as joinPath } from 'path';
import { MicroJavaLexer } from '../grammar/generated/MicroJavaLexer';
import { MicroJavaParser } from '../grammar/generated/MicroJavaParser';
import { SymbolCollector, SymbolNode, SymbolNodeKind } from './symbols';
import { buildCompletions, Symbols } from './completions';
import { AdapterSupervisor } from '../adapter/supervisor';
import { toDiagnostics } from './diagnostics';
import { CompilerTier } from './compilerTier';
import { definitionAt, hoverAt, prepareRenameAt, referencesAt, renameAt } from './resolution';
import { AnalyzeResult } from '../adapter/protocol';
import { CrashContext } from './crashDiagnostic';
import { classDirectoriesOf, findJavaSource } from './javaSource';
import { supports } from '../adapter/capabilities';
import {
  AdapterInitOptions,
  COMPILER_CHANGED_NOTIFICATION,
  COMPILER_PATH_NOTIFICATION,
  CompilerPathNotification,
  TIER_NOTIFICATION
} from '../shared/tier';


const connection = createConnection(ProposedFeatures.all);

// vscode-jsonrpc's `sendRequest` rethrows a failed write from inside an async
// Promise executor (`connection.js`, "Sending request failed"), after already
// rejecting the request itself. The caller sees the rejection; the rethrown
// copy is unreachable and, under Node's default, kills this process - which a
// `java` that cannot start triggers on the adapter's first handshake. Logged
// instead, so one dead JVM cannot take the language server down with it.
process.on('unhandledRejection', (reason) => {
  connection.console.error(`unhandled rejection: ${reason instanceof Error ? reason.stack : String(reason)}`);
});

const documents = new TextDocuments(TextDocument);

/**
 * The compiler tier, wired up in `onInitialize` once the client has said where
 * `mjlsp.jar` is. Absent when the extension is running without it, which is
 * not an error - the ANTLR tier then answers everything, which is the whole
 * point of the tier split.
 */
let supervisor: AdapterSupervisor | undefined;
let compilerTier: CompilerTier | undefined;

interface Analysis {
  version: number;
  diagnostics: Diagnostic[];
  symbols: Symbols;
  documentSymbols: DocumentSymbol[];
}

/**
 * The outline comes from the ANTLR tier because it is *structure*: it has to be
 * available while the file is half-written and with no compiler configured. What
 * a name means - which declaration it resolves to, what type it has - is a
 * question for the compiler tier, which is why goto-definition, references,
 * hover and rename are all answered from `resolvableAnalysis` and none of
 * them from here.
 */
const SYMBOL_KINDS: Record<SymbolNodeKind, SymbolKind> = {
  class: SymbolKind.Class,
  singleton: SymbolKind.Object,
  method: SymbolKind.Method,
  field: SymbolKind.Field,
  constant: SymbolKind.Constant,
  variable: SymbolKind.Variable
};

function toDocumentSymbol(node: SymbolNode): DocumentSymbol {
  return {
    name: node.name,
    detail: node.detail,
    kind: SYMBOL_KINDS[node.kind],
    range: node.range,
    selectionRange: node.selectionRange,
    children: node.children.map(toDocumentSymbol)
  };
}

/**
 * One analysis per document version. Completion and diagnostics used to lex and
 * parse the whole file separately, so every keystroke cost two full parses.
 */
const analysisCache = new Map<string, Analysis>();

/**
 * Collects lexer and parser errors as diagnostics. The lexer reports errors
 * without an offending token, so the position has to come from the line and
 * column arguments in that case.
 */
class DiagnosticErrorListener implements ANTLRErrorListener<any> {
  public readonly diagnostics: Diagnostic[] = [];
  // Keyed on position and message rather than token identity: ANTLR can report
  // the same token from several rules, but two different messages on one token
  // are both worth showing.
  private readonly seen = new Set<string>();

  syntaxError(
    _recognizer: Recognizer<any, any>,
    offendingSymbol: any,
    line: number,
    charPositionInLine: number,
    msg: string,
    _e: RecognitionException | undefined
  ): void {
    const key = `${line}:${charPositionInLine}:${msg}`;
    if (this.seen.has(key)) {
      return;
    }
    this.seen.add(key);

    const token = offendingSymbol as Token | undefined;
    const length = token?.text?.length || 1;

    this.diagnostics.push({
      severity: DiagnosticSeverity.Error,
      range: {
        start: { line: Math.max(0, line - 1), character: charPositionInLine },
        end: { line: Math.max(0, line - 1), character: charPositionInLine + length },
      },
      message: msg,
      source: "antlr",
    });
  }
}

function analyze(document: TextDocument): Analysis {
  const cached = analysisCache.get(document.uri);
  if (cached && cached.version === document.version) {
    return cached;
  }

  const inputStream = CharStreams.fromString(document.getText());
  const lexer = new MicroJavaLexer(inputStream);
  const listener = new DiagnosticErrorListener();

  // Without a replacement listener, removing the default one dropped every
  // lexical error silently.
  lexer.removeErrorListeners();
  lexer.addErrorListener(listener);

  const tokenStream = new CommonTokenStream(lexer);
  const parser = new MicroJavaParser(tokenStream);
  parser.removeErrorListeners();
  parser.addErrorListener(listener);

  const collector = new SymbolCollector();
  collector.visitProgram(parser.program());

  const analysis: Analysis = {
    version: document.version,
    diagnostics: listener.diagnostics,
    symbols: {
      variables: collector.variables,
      methods: collector.methods,
      classes: collector.classes
    },
    documentSymbols: collector.documentSymbols.map(toDocumentSymbol)
  };

  analysisCache.set(document.uri, analysis);
  return analysis;
}

/**
 * The path to name in the compiler's messages.
 *
 * Only a label - the buffer is what gets analysed, never the file on disk - so
 * a URI that is not a file (an untitled buffer) falls back to the URI itself
 * rather than failing the analysis.
 */
function labelFor(uri: string): string {
  try {
    return fileURLToPath(uri);
  } catch {
    return uri;
  }
}

/**
 * Brings the compiler tier up, if the client told us where the adapter is.
 *
 * Nothing here starts a JVM: the supervisor spawns one the first time a
 * compiler is actually asked something, and a shallow probe is the first thing
 * asked. A student with no compiler configured never pays for one.
 */
function startCompilerTier(options: AdapterInitOptions): void {
  if (!options.adapterJar) {
    return;
  }
  const adapterJar = options.adapterJar;
  supervisor = new AdapterSupervisor({
    adapterJar,
    javaExecutable: options.javaPath,
    onEvent: (event) => {
      // The adapter's own log, and every restart, recycle and kill. Worth
      // having in the trace when a student reports "it stopped underlining".
      connection.console.log(`[mjlsp ${event.kind}] ${event.compilerPath}: ${event.detail}`);
    }
  });

  const activeSupervisor = supervisor;
  compilerTier = new CompilerTier({
    // Deep: on the course handout only behaviour tells the rows apart.
    // Once per load and per rebuild, never per keystroke.
    probe: (compilerPath) => activeSupervisor.probe(compilerPath, true),
    analyze: (compilerPath, request) => activeSupervisor.analyze(compilerPath, request),
    // How a rebuild reaches the running JVM: the loader is dropped and the next
    // question re-reads the classes. Queued by the supervisor, which is a
    // requirement rather than a detail - answering `mj/recycle` on the read
    // loop blocks on the analysis in progress.
    recycle: (compilerPath) => activeSupervisor.recycle(compilerPath, 'the compiler was rebuilt'),
    // A rebuild is the one event that can make a compiler which kept failing
    // work, so the failure history it was refused on is dropped with it.
    clearFailures: (compilerPath) => activeSupervisor.clearFailures(compilerPath),
    // Pull diagnostics cannot be pushed to, so a late answer is announced by
    // asking the client to pull again.
    onReady: () => void connection.languages.diagnostics.refresh(),
    // Same mechanism, different occasion: a probe that rules the compiler out
    // lands after the refresh the compiler-path notification already did, and
    // there is nothing else that would ask.
    onInvalidated: () => void connection.languages.diagnostics.refresh(),
    onTier: (state) => void connection.sendNotification(TIER_NOTIFICATION, state)
  });
}

function useCompiler(notification: CompilerPathNotification): void {
  setClassDirectories(notification.compilerPath);
  compilerTier?.setCompiler(notification.compilerPath, notification.searched ?? []);
}

/**
 * The compiler's class directories, which are where a crashed frame's `.java`
 * file is looked for.
 *
 * Directories only: a jar's source is not on the student's disk, so offering a
 * jump into the reference compiler would land nowhere. Recomputed whenever the
 * compiler changes, and cached because a crash resolves up to eight frames and
 * each one walks the same ancestors.
 */
let classDirectories: string[] = [];

/**
 * Frames already looked up, including the ones that found nothing.
 *
 * A crashing parser is re-analysed on every debounce while the student debugs
 * it, and each report resolves up to eight frames that walk the same four
 * ancestors against the same four source roots. The frames repeat - a
 * recursive-descent parser dies in the same handful of classes - so the second
 * pull onwards costs one map lookup.
 *
 * **Negative answers are cached too, and that is what makes clearing it
 * mandatory.** A student whose sources were not beside their classes gets a
 * null, and if that null outlived the rebuild that put them there, their frames
 * would stay unclickable for the rest of the session. So it is dropped wherever
 * `classDirectories` is rebuilt - which is also per compiler, for whenever
 * there is more than one of those.
 */
const javaSources = new Map<string, string | null>();

function setClassDirectories(compilerPath: string | null): void {
  javaSources.clear();
  classDirectories = classDirectoriesOf(compilerPath, (entry) => {
    try {
      return statSync(entry).isDirectory();
    } catch {
      return false; // gone, or never there - not a directory either way
    }
  });
}

/**
 * How a crash's Java frames become clickable.
 *
 * Kept out of `crashDiagnostic.ts` so that file stays pure: this is the half
 * that has to touch the disk.
 */
const crashContext: CrashContext = {
  sourceUriOf: (frame) => {
    // Keyed on the class and its file rather than on the frame: every frame of
    // the same class resolves to the same `.java`, which is the whole reason
    // the repeats are worth caching.
    const key = `${frame.className}\0${frame.fileName ?? ''}`;
    const cached = javaSources.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const found = findJavaSource(frame, classDirectories, {
      exists: existsSync,
      join: joinPath,
      dirname
    });
    const uri = found ? pathToFileURL(found).toString() : null;
    javaSources.set(key, uri);
    return uri;
  }
};

connection.onInitialize((params: InitializeParams): InitializeResult => {
  const options = (params.initializationOptions ?? {}) as Partial<AdapterInitOptions>;
  startCompilerTier({
    adapterJar: options.adapterJar ?? null,
    compilerPath: options.compilerPath ?? null,
    searched: options.searched,
    javaPath: options.javaPath
  });
  useCompiler({ compilerPath: options.compilerPath ?? null, searched: options.searched });

  return {
    capabilities: {
      textDocumentSync: TextDocumentSyncKind.Incremental,
      diagnosticProvider: {
        interFileDependencies: false,
        workspaceDiagnostics: false
      },
      documentSymbolProvider: true,
      // Registered unconditionally and gated per request instead. The row is
      // not known at initialize - it needs a probe - and it changes under a
      // running server every time the student rebuilds, which a static
      // capability cannot express. `resolutionAllowed` is the real gate.
      definitionProvider: true,
      referencesProvider: true,
      hoverProvider: true,
      // `prepareProvider` is what lets a rename be refused *before* the
      // student types a new name, with a reason - rather than accepting it
      // and producing an edit that quietly does less than it looks like.
      renameProvider: { prepareProvider: true },
      completionProvider: {
        resolveProvider: false,
        // Identifier characters are not trigger characters: VS Code already
        // asks for completions while a word is being typed, and listing every
        // letter reopened the popup on every keystroke.
        triggerCharacters: ['.', '(']
      }
    }
  };
});

/**
 * Diagnostics, from whichever tier is entitled to speak.
 *
 * The ANTLR analysis runs either way - it is what the outline and completion
 * are built from - but its *diagnostics* are dropped while a compiler is
 * available. That is the scoped hard rule: a configured compiler is the
 * authority on whether a program is correct, and a second opinion from a
 * grammar that is a year out of date is how valid code gets flagged as broken.
 *
 * While the compiler's answer for this version is still coming, the report is
 * `unchanged` rather than empty, so what is on screen stays put instead of
 * flickering off on every keystroke. There is nothing to keep on the very
 * first pull, which is the one case that shows nothing for ~300 ms.
 */
connection.languages.diagnostics.on(async (params) => {
  const document = documents.get(params.textDocument.uri);
  if (!document) {
    return { kind: 'full', items: [] } satisfies DocumentDiagnosticReport;
  }

  const structure = analyze(document);
  const answer = compilerTier?.requestDiagnostics({
    uri: document.uri,
    version: document.version,
    path: labelFor(document.uri),
    source: document.getText()
  }) ?? { kind: 'antlr' as const };

  if (answer.kind === 'fresh') {
    return {
      kind: 'full',
      resultId: answer.resultId,
      items: toDiagnostics(answer.result, crashContext)
    } satisfies DocumentDiagnosticReport;
  }

  if (answer.kind === 'pending') {
    if (params.previousResultId) {
      return { kind: 'unchanged', resultId: params.previousResultId } satisfies DocumentDiagnosticReport;
    }
    return { kind: 'full', items: [] } satisfies DocumentDiagnosticReport;
  }

  return {
    kind: 'full',
    items: structure.diagnostics
  } satisfies DocumentDiagnosticReport;
});

/**
 * The tier as it stands once the client can hear it.
 *
 * `onInitialize` already set the compiler, and the tier published then - but
 * a notification sent before the initialize response never reaches the
 * client. With a compiler that goes unnoticed, because the probe publishes
 * again when it answers. With none, nothing else ever changes, the client's
 * own `compilerPath` notification repeats the same answer, `publish` drops it
 * as unchanged, and the status bar item never appears.
 */
connection.onInitialized(() => {
  if (compilerTier) {
    void connection.sendNotification(TIER_NOTIFICATION, compilerTier.tierState);
  }
});

connection.onNotification(COMPILER_PATH_NOTIFICATION, (notification: CompilerPathNotification) => {
  useCompiler(notification);
  // The tier may have changed, and with it who is allowed to answer.
  void connection.languages.diagnostics.refresh();
});

/**
 * A `.class` file under the configured compiler was written, removed or
 * replaced. Nothing about *where* the compiler is has changed.
 *
 * No refresh here: the tier coalesces the burst of file events one build
 * produces, and asks for the re-pull itself once it knows what the rebuilt
 * compiler is. Refreshing on the notification would ask the client to pull
 * against the compiler that is about to be thrown away.
 */
connection.onNotification(COMPILER_CHANGED_NOTIFICATION, () => {
  // The paths have not moved, so `classDirectories` still holds. The *sources*
  // beside them may have: a student who had none when their parser first
  // crashed keeps a cached null otherwise, and their frames stay unclickable
  // for as long as the window is open.
  javaSources.clear();
  compilerTier?.compilerRebuilt();
});

connection.onDocumentSymbol(params => {
  const document = documents.get(params.textDocument.uri);
  return document ? analyze(document).documentSymbols : [];
});

/**
 * The analysis the resolution features are allowed to answer from.
 *
 * Two gates, and both have to hold. The compiler must have produced an
 * analysis of this document at all - the ANTLR tier knows where names are
 * declared but not which declaration a *use* binds to, and guessing is how a
 * click on a shadowed `arr` lands on the wrong one - or, for rename, how one
 * of its occurrences is left behind. And the student's
 * compiler must be at the `tab` row or beyond, because below it the symbol
 * table answering is the reference jar's rather than theirs, and a confidently
 * wrong jump is worse than a missing menu item.
 *
 * Returning nothing leaves the context-menu entry inert, which is the same
 * thing the student sees today for every unimplemented provider.
 */
function resolvableAnalysis(uri: string): AnalyzeResult | null {
  const row = compilerTier?.row;
  if (!row || !supports(row, 'resolution')) {
    return null;
  }
  return compilerTier?.analysisFor(uri) ?? null;
}

connection.onDefinition((params: DefinitionParams): Location | null => {
  const result = resolvableAnalysis(params.textDocument.uri);
  return result ? definitionAt(result, params.textDocument.uri, params.position) : null;
});

connection.onReferences((params: ReferenceParams): Location[] => {
  const result = resolvableAnalysis(params.textDocument.uri);
  return result
    ? referencesAt(result, params.textDocument.uri, params.position, params.context.includeDeclaration)
    : [];
});

connection.onHover((params: HoverParams): Hover | null => {
  const result = resolvableAnalysis(params.textDocument.uri);
  return result ? hoverAt(result, params.position) : null;
});

/**
 * A refusal reaches the student as a message, not as a silent no-op.
 *
 * LSP has no "refused, and here is why" result for either rename request -
 * the way to say it is an error response, which VS Code shows in a
 * notification. Returning null instead would leave the rename box open on a
 * name that cannot be renamed, with nothing said.
 */
function refuse(reason: string): ResponseError<void> {
  return new ResponseError(ErrorCodes.InvalidRequest, reason);
}

/**
 * The analysis a rename may act on, or why there is none.
 *
 * Stricter than `resolvableAnalysis`: hover and goto-def can afford an
 * analysis one keystroke old, but a rename's edits are offsets into the text
 * the compiler saw, and VS Code applies them to the buffer as it is now.
 */
function renameableAnalysis(uri: string): AnalyzeResult | ResponseError<void> {
  const result = resolvableAnalysis(uri);
  if (!result) {
    return refuse('Rename needs the compiler tier, and a compiler that has got as far as its symbol table.');
  }
  if (compilerTier?.analysedVersion(uri) !== documents.get(uri)?.version) {
    return refuse('The compiler has not caught up with your last edit yet - try again in a moment.');
  }
  return result;
}

connection.onPrepareRename((params: PrepareRenameParams) => {
  const result = renameableAnalysis(params.textDocument.uri);
  if (result instanceof ResponseError) {
    return result;
  }
  const prepared = prepareRenameAt(result, params.position);
  return typeof prepared === 'string' ? refuse(prepared) : prepared;
});

connection.onRenameRequest((params: RenameParams) => {
  const result = renameableAnalysis(params.textDocument.uri);
  if (result instanceof ResponseError) {
    return result;
  }
  const edit = renameAt(result, params.textDocument.uri, params.position, params.newName);
  return typeof edit === 'string' ? refuse(edit) : (edit satisfies WorkspaceEdit);
});

documents.onDidClose(event => {
  analysisCache.delete(event.document.uri);
  compilerTier?.forget(event.document.uri);
});

connection.onCompletion(
  (params: TextDocumentPositionParams): CompletionItem[] => {
    const document = documents.get(params.textDocument.uri);
    if (!document) {
      return [];
    }

    return buildCompletions(analyze(document).symbols);
  }
);

/**
 * A JVM outlives the language server unless it is told not to.
 *
 * `onShutdown` is the request; `onExit` is the notification that follows it,
 * and also the only thing that arrives when the client goes away abruptly - so
 * both stop the processes, and `dispose()` is safe to run twice.
 */
async function stopCompilerTier(): Promise<void> {
  compilerTier?.dispose();
  compilerTier = undefined;
  const running = supervisor;
  supervisor = undefined;
  await running?.dispose();
}

connection.onShutdown(() => stopCompilerTier());
connection.onExit(() => void stopCompilerTier());

documents.listen(connection);
connection.listen();
