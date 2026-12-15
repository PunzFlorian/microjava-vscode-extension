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
    ErrorCodes,
    LSPErrorCodes,
    SemanticTokens,
} from 'vscode-languageserver/node';

import { TextDocument } from 'vscode-languageserver-textdocument';
import { CharStreams, CommonTokenStream, Token } from 'antlr4ts';
import { ANTLRErrorListener, RecognitionException } from 'antlr4ts';
import { fileURLToPath, pathToFileURL } from 'url';
import { existsSync, statSync } from 'fs';
import { dirname, join as joinPath } from 'path';
import { MicroJavaLexer } from '../grammar/generated/MicroJavaLexer';
import { MicroJavaParser } from '../grammar/generated/MicroJavaParser';
import { MethodScope, SymbolCollector, SymbolNode, SymbolNodeKind } from './symbols';
import { fallbackCompletions, scopedCompletions, Symbols } from './completions';
import { AdapterSupervisor } from '../adapter/supervisor';
import { errorDiagnostics, toDiagnostics } from './diagnostics';
import { CompilerTier } from './compilerTier';
import {
    definitionAt,
    hoverAt,
    prepareRenameAt,
    referencesAt,
    renameAt,
    SEMANTIC_TOKENS_LEGEND,
    semanticTokensOf,
} from './resolution';
import { AnalyzeResult } from '../adapter/protocol';
import { CrashContext } from './crashDiagnostic';
import { classDirectoriesOf, findJavaSource } from './javaSource';
import { supports } from '../adapter/capabilities';
import {
    AdapterInitOptions,
    ANALYSED_NOTIFICATION,
    BYTECODE_REQUEST,
    BytecodeMethod,
    BytecodeParams,
    BytecodeResponse,
    COMPILER_CHANGED_NOTIFICATION,
    COMPILER_PATH_NOTIFICATION,
    CompilerPathNotification,
    DERIVATION_REQUEST,
    DerivationParams,
    DerivationResponse,
    TIER_NOTIFICATION,
    TOKENS_REQUEST,
    TokensParams,
    TokensResponse,
} from '../shared/tier';

const connection = createConnection(ProposedFeatures.all);

// vscode-jsonrpc rethrows failed writes inside a promise executor; unhandled, that
// kills the server when `java` cannot start. Log instead.
process.on('unhandledRejection', (reason) => {
    connection.console.error(`unhandled rejection: ${reason instanceof Error ? reason.stack : String(reason)}`);
});

const documents = new TextDocuments(TextDocument);

// Absent without `mjlsp.jar`; the ANTLR tier then answers everything.
let supervisor: AdapterSupervisor | undefined;
let compilerTier: CompilerTier | undefined;

interface Analysis {
    version: number;
    diagnostics: Diagnostic[];
    /** `diagnostics` without the lexer's: what ANTLR adds when the student's scanner reports the lexical errors. */
    syntaxDiagnostics: Diagnostic[];
    symbols: Symbols;
    documentSymbols: DocumentSymbol[];
    outline: SymbolNode[];
    methodScopes: MethodScope[];
}

const SYMBOL_KINDS: Record<SymbolNodeKind, SymbolKind> = {
    class: SymbolKind.Class,
    singleton: SymbolKind.Object,
    method: SymbolKind.Method,
    field: SymbolKind.Field,
    constant: SymbolKind.Constant,
    variable: SymbolKind.Variable,
};

function toDocumentSymbol(node: SymbolNode): DocumentSymbol {
    return {
        name: node.name,
        detail: node.detail,
        kind: SYMBOL_KINDS[node.kind],
        range: node.range,
        selectionRange: node.selectionRange,
        children: node.children.map(toDocumentSymbol),
    };
}

/** ANTLR analysis, one per document version, shared by completion, outline and diagnostics. */
const analysisCache = new Map<string, Analysis>();

/** Collects lexer and parser errors; lexer errors have no token, so position comes from line/column. */
class DiagnosticErrorListener implements ANTLRErrorListener<unknown> {
    public readonly diagnostics: Diagnostic[] = [];
    // Keyed on position + message: ANTLR reports one token from several rules.
    private readonly seen = new Set<string>();

    syntaxError(
        _recognizer: unknown,
        offendingSymbol: unknown,
        line: number,
        charPositionInLine: number,
        msg: string,
        _e: RecognitionException | undefined,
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
            source: 'antlr',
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
    const lexerListener = new DiagnosticErrorListener();
    const parserListener = new DiagnosticErrorListener();

    lexer.removeErrorListeners();
    lexer.addErrorListener(lexerListener);

    const tokenStream = new CommonTokenStream(lexer);
    const parser = new MicroJavaParser(tokenStream);
    parser.removeErrorListeners();
    parser.addErrorListener(parserListener);

    const collector = new SymbolCollector();
    collector.visitProgram(parser.program());

    const analysis: Analysis = {
        version: document.version,
        diagnostics: [...lexerListener.diagnostics, ...parserListener.diagnostics],
        syntaxDiagnostics: parserListener.diagnostics,
        symbols: {
            variables: collector.variables,
            methods: collector.methods,
            classes: collector.classes,
        },
        documentSymbols: collector.documentSymbols.map(toDocumentSymbol),
        outline: collector.documentSymbols,
        methodScopes: collector.methodScopes,
    };

    analysisCache.set(document.uri, analysis);
    return analysis;
}

/** Path the compiler names in messages; only a label, so untitled buffers fall back to the URI. */
function labelFor(uri: string): string {
    try {
        return fileURLToPath(uri);
    } catch {
        return uri;
    }
}

/** Wires up the compiler tier if the adapter jar is known. JVMs start lazily, on first question. */
function startCompilerTier(options: AdapterInitOptions): void {
    if (!options.adapterJar) {
        return;
    }
    const adapterJar = options.adapterJar;
    supervisor = new AdapterSupervisor({
        adapterJar,
        javaExecutable: options.javaPath,
        onEvent: (event) => {
            connection.console.log(`[mjlsp ${event.kind}] ${event.compilerPath}: ${event.detail}`);
        },
    });

    const activeSupervisor = supervisor;
    compilerTier = new CompilerTier({
        // Deep: on the handout stubs only behaviour tells rows apart (see ARCHITECTURE.md "Milestone detection").
        probe: (compilerPath) => activeSupervisor.probe(compilerPath, true),
        analyze: (compilerPath, request, wanted) => activeSupervisor.analyze(compilerPath, request, wanted),
        scan: (compilerPath, request, wanted) => activeSupervisor.scan(compilerPath, request, wanted),
        recycle: (compilerPath) => activeSupervisor.recycle(compilerPath, 'the compiler was rebuilt'),
        clearFailures: (compilerPath) => activeSupervisor.clearFailures(compilerPath),
        onReady: (uri) => {
            refreshCompilerViews();
            void connection.sendNotification(ANALYSED_NOTIFICATION, { uri });
        },
        onInvalidated: () => refreshCompilerViews(),
        onTier: (state) => void connection.sendNotification(TIER_NOTIFICATION, state),
    });
}

/** Both pull-model views that read the compiler's analysis; neither hears about a late answer otherwise. */
function refreshCompilerViews(): void {
    void connection.languages.diagnostics.refresh();
    void connection.languages.semanticTokens.refresh();
}

function useCompiler(notification: CompilerPathNotification): void {
    setClassDirectories(notification.compilerPath);
    compilerTier?.setCompiler(notification.compilerPath, notification.searched ?? []);
}

/** Where a crashed frame's `.java` is looked for; directories only, a jar's source is not on disk. */
let classDirectories: string[] = [];

function setClassDirectories(compilerPath: string | null): void {
    classDirectories = classDirectoriesOf(compilerPath, (entry) => {
        try {
            return statSync(entry).isDirectory();
        } catch {
            return false; // gone, or never there - not a directory either way
        }
    });
}

/** Disk access for making a crash's Java frames clickable. */
const crashContext: CrashContext = {
    sourceUriOf: (frame) => {
        const found = findJavaSource(frame, classDirectories, { exists: existsSync, join: joinPath, dirname });
        return found ? pathToFileURL(found).toString() : null;
    },
};

connection.onInitialize((params: InitializeParams): InitializeResult => {
    const options = (params.initializationOptions ?? {}) as Partial<AdapterInitOptions>;
    startCompilerTier({
        adapterJar: options.adapterJar ?? null,
        compilerPath: options.compilerPath ?? null,
        searched: options.searched,
        javaPath: options.javaPath,
    });
    useCompiler({ compilerPath: options.compilerPath ?? null, searched: options.searched });

    return {
        capabilities: {
            textDocumentSync: TextDocumentSyncKind.Incremental,
            diagnosticProvider: {
                interFileDependencies: false,
                workspaceDiagnostics: false,
            },
            documentSymbolProvider: true,
            // Registered unconditionally: the row changes on every rebuild, so
            // `resolvableAnalysis` gates per request.
            definitionProvider: true,
            referencesProvider: true,
            hoverProvider: true,
            // `prepareProvider` refuses a rename, with a reason, before a new name is typed.
            renameProvider: { prepareProvider: true },
            semanticTokensProvider: { legend: SEMANTIC_TOKENS_LEGEND, full: true },
            completionProvider: {
                resolveProvider: false,
                // No identifier characters: VS Code already completes words, and they reopened the popup per keystroke.
                triggerCharacters: ['.', '('],
            },
        },
    };
});

/**
 * Diagnostics from whichever tier may speak (ANTLR only when no compiler is available; at the
 * `scanner` row the student's lexical errors and ANTLR's syntax errors).
 * While the compiler is pending, report `unchanged` so the screen does not flicker.
 */
connection.languages.diagnostics.on(async (params) => {
    const document = documents.get(params.textDocument.uri);
    if (!document) {
        return { kind: 'full', items: [] } satisfies DocumentDiagnosticReport;
    }

    const answer = compilerTier?.requestDiagnostics({
        uri: document.uri,
        version: document.version,
        path: labelFor(document.uri),
        source: document.getText(),
    }) ?? { kind: 'antlr' as const };

    if (answer.kind === 'fresh') {
        return {
            kind: 'full',
            resultId: answer.resultId,
            items: toDiagnostics(answer.result, crashContext),
        } satisfies DocumentDiagnosticReport;
    }

    if (answer.kind === 'lexical') {
        return {
            kind: 'full',
            resultId: answer.resultId,
            items: [...errorDiagnostics(answer.result), ...analyze(document).syntaxDiagnostics],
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
        items: analyze(document).diagnostics,
    } satisfies DocumentDiagnosticReport;
});

// Re-sends the tier: notifications before the initialize response are lost, and with
// no compiler nothing would publish again, so the status bar item would never appear.
connection.onInitialized(() => {
    if (compilerTier) {
        void connection.sendNotification(TIER_NOTIFICATION, compilerTier.tierState);
    }
});

connection.onNotification(COMPILER_PATH_NOTIFICATION, (notification: CompilerPathNotification) => {
    useCompiler(notification);
    void connection.languages.diagnostics.refresh();
});

// No refresh here: the tier refreshes itself once the rebuilt compiler is probed.
connection.onNotification(COMPILER_CHANGED_NOTIFICATION, () => {
    compilerTier?.compilerRebuilt();
});

connection.onDocumentSymbol((params) => {
    const document = documents.get(params.textDocument.uri);
    return document ? analyze(document).documentSymbols : [];
});

/**
 * The compiler analysis resolution may answer from: needs the `tab` row (below it the symbol
 * table is the reference jar's), and never ANTLR (it cannot bind a use to its declaration).
 */
function resolvableAnalysis(uri: string): AnalyzeResult | null {
    const row = compilerTier?.row;
    if (!row || !supports(row, 'resolution')) {
        return null;
    }
    return compilerTier?.analysisFor(uri) ?? null;
}

/**
 * Like `resolvableAnalysis`, but only of the buffer as it is: positions from an older version
 * can land on another name. Null meanwhile, and after a failed analysis until one succeeds.
 */
function currentAnalysis(uri: string): AnalyzeResult | null {
    const result = resolvableAnalysis(uri);
    return result && compilerTier?.analysedVersion(uri) === documents.get(uri)?.version ? result : null;
}

connection.onDefinition((params: DefinitionParams): Location | null => {
    const result = currentAnalysis(params.textDocument.uri);
    return result ? definitionAt(result, params.textDocument.uri, params.position) : null;
});

connection.onReferences((params: ReferenceParams): Location[] => {
    const result = currentAnalysis(params.textDocument.uri);
    return result
        ? referencesAt(result, params.textDocument.uri, params.position, params.context.includeDeclaration)
        : [];
});

connection.onHover((params: HoverParams): Hover | null => {
    const result = currentAnalysis(params.textDocument.uri);
    return result ? hoverAt(result, params.position) : null;
});

/** LSP has no "refused because" rename result; an error response is what VS Code shows the student. */
function refuse(reason: string): ResponseError<void> {
    return new ResponseError(ErrorCodes.InvalidRequest, reason);
}

/** Like `resolvableAnalysis` but must match the current version: rename edits are offsets into that text. */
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

/**
 * Highlighting from the student's own symbol table, at the `tab` row; below it, or with no
 * analysis, an empty answer leaves the editor's grammar colouring. A stale analysis would paint
 * old offsets, so it is cancelled instead: VS Code keeps the tokens it has, and the refresh when
 * the analysis lands asks again.
 */
connection.languages.semanticTokens.on((params): SemanticTokens => {
    const uri = params.textDocument.uri;
    const result = resolvableAnalysis(uri);
    if (!result) {
        return { data: [] };
    }
    if (compilerTier?.analysedVersion(uri) !== documents.get(uri)?.version) {
        throw new ResponseError(LSPErrorCodes.ServerCancelled, 'the compiler has not caught up with this edit');
    }
    return semanticTokensOf(result);
});

documents.onDidClose((event) => {
    analysisCache.delete(event.document.uri);
    compilerTier?.forget(event.document.uri);
});

connection.onRequest<TokensResponse, never>(TOKENS_REQUEST, async (params: TokensParams): Promise<TokensResponse> => {
    const document = documents.get(params.uri);
    if (!document) {
        return { unavailable: 'Open a MicroJava file to see its tokens.' };
    }
    if (!compilerTier) {
        return { unavailable: 'The compiler tier is not running (the adapter jar was not found).' };
    }
    const version = document.version;
    const answer = await compilerTier.scan(
        {
            uri: document.uri,
            version,
            path: labelFor(document.uri),
            source: document.getText(),
        },
        undefined,
        // An edit since this request supersedes it: the client asks again, and drops this answer anyway.
        () => documents.get(document.uri)?.version === version,
    );
    return answer.kind === 'tokens' ? { version, scan: answer.result } : { unavailable: answer.why };
});

connection.onRequest<DerivationResponse, never>(DERIVATION_REQUEST, (params: DerivationParams): DerivationResponse => {
    if (!documents.get(params.uri)) {
        return { unavailable: 'Open a MicroJava file to see its derivation tree.' };
    }
    if (!compilerTier) {
        return { unavailable: 'The compiler tier is not running (the adapter jar was not found).' };
    }
    const answer = compilerTier.derivation(params.uri);
    switch (answer.kind) {
        case 'unavailable':
            return { unavailable: answer.why };
        case 'pending':
            return { pending: true };
        case 'fresh': {
            const { trace, errors, tokens, crash, panicked } = answer.result;
            return { version: answer.version, analysis: { trace, errors, tokens, crash, panicked } };
        }
    }
});

connection.onRequest<BytecodeResponse, never>(BYTECODE_REQUEST, (params: BytecodeParams): BytecodeResponse => {
    const document = documents.get(params.uri);
    if (!document) {
        return { unavailable: 'Open a MicroJava file to see its bytecode.' };
    }
    if (!compilerTier) {
        return { unavailable: 'The compiler tier is not running (the adapter jar was not found).' };
    }
    const answer = compilerTier.bytecode(params.uri);
    switch (answer.kind) {
        case 'unavailable':
            return { unavailable: answer.why };
        case 'pending':
            return { pending: true };
        case 'fresh': {
            const { code, symtab, errorCount } = answer.result;
            if (!code) {
                // Null only after a crash or panic: the protocol version rules out an adapter that omits it.
                return {
                    unavailable: 'Your compiler stopped before the end of the program, so there is no code to show.',
                };
            }
            // Source positions only for the version analysed: an older one's lines can point anywhere.
            const outline = answer.version === document.version ? analyze(document).outline : null;
            return { version: answer.version, errorCount, code, methods: bytecodeMethods(symtab, outline) };
        }
    }
});

/** The student's methods with their code address, joined to their names in the source (MicroJava has no overloading). */
function bytecodeMethods(symtab: AnalyzeResult['symtab'], outline: SymbolNode[] | null): BytecodeMethod[] {
    return (symtab?.program?.members ?? [])
        .filter((member) => member.kind === 'Meth' && member.adr !== undefined)
        .map((member) => {
            const declared = outline?.find((symbol) => symbol.kind === 'method' && symbol.name === member.name);
            return { name: member.name, adr: member.adr!, at: declared?.selectionRange.start ?? null };
        });
}

connection.onCompletion((params: TextDocumentPositionParams): CompletionItem[] => {
    const document = documents.get(params.textDocument.uri);
    if (!document) {
        return [];
    }

    const structure = analyze(document);
    // Same gate as resolution: below `tab` the symbol table is not the student's.
    const row = compilerTier?.row;
    const good = row && supports(row, 'resolution') ? compilerTier?.goodAnalysisFor(document.uri) : null;
    const caret = params.position;
    const input = {
        outline: structure.outline,
        methods: structure.methodScopes,
        caret,
        linePrefix: document.getText({ start: { line: caret.line, character: 0 }, end: caret }),
    };
    return good?.symtab
        ? scopedCompletions({ ...input, symtab: good.symtab })
        : fallbackCompletions(structure.symbols, input);
});

// Called from both shutdown and exit (exit alone arrives on an abrupt client loss); safe twice.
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
