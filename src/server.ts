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
  CompletionItemKind,
  TextDocumentPositionParams,
  CompletionItem,
  DocumentSymbol,
  SymbolKind
} from 'vscode-languageserver/node';

import { TextDocument } from 'vscode-languageserver-textdocument';
import { CharStreams, CommonTokenStream, Token } from "antlr4ts";
import { ANTLRErrorListener, RecognitionException, Recognizer } from "antlr4ts";
import { MicroJavaLexer } from './antlr/MicroJavaLexer';
import { MicroJavaParser } from './antlr/MicroJavaParser';
import { SymbolCollector, SymbolNode, SymbolNodeKind } from './SymbolCollector';


const connection = createConnection(ProposedFeatures.all);
const documents = new TextDocuments(TextDocument);

interface Symbols {
  variables: string[];
  methods: string[];
  classes: string[];
}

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
 * question for the compiler tier, which is why there is no definition or hover
 * provider here.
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

const KEYWORDS = [
  'program',
  'class',
  'singleton',
  'final',
  'void',
  'if',
  'else',
  'while',
  'break',
  'return',
  'read',
  'print',
  'new'
];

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

connection.onInitialize((_params: InitializeParams): InitializeResult => {
  return {
    capabilities: {
      textDocumentSync: TextDocumentSyncKind.Incremental,
      diagnosticProvider: {
        interFileDependencies: false,
        workspaceDiagnostics: false
      },
      documentSymbolProvider: true,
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

connection.languages.diagnostics.on(async (params) => {
  const document = documents.get(params.textDocument.uri);
  if (document) {
    return {
      kind: 'full',
      items: analyze(document).diagnostics
    } satisfies DocumentDiagnosticReport;
  }

  return { kind: 'full', items: [] };
});

connection.onDocumentSymbol(params => {
  const document = documents.get(params.textDocument.uri);
  return document ? analyze(document).documentSymbols : [];
});

documents.onDidClose(event => {
  analysisCache.delete(event.document.uri);
});

connection.onCompletion(
  (params: TextDocumentPositionParams): CompletionItem[] => {
    const document = documents.get(params.textDocument.uri);
    if (!document) {
      return [];
    }

    const { symbols } = analyze(document);
    const completions: CompletionItem[] = [];

    symbols.classes.forEach(cls => {
      completions.push({
        label: cls,
        kind: CompletionItemKind.Class,
        detail: 'Class',
        insertText: `${cls}()`,
        insertTextFormat: 2,
      });
    });

    symbols.methods.forEach(method => {
      completions.push({
        label: method,
        kind: CompletionItemKind.Method,
        detail: 'Method',
        insertText: `${method}($0)`,
        insertTextFormat: 2,
      });
    });

    symbols.variables.forEach(variable => {
      completions.push({
        label: variable,
        kind: CompletionItemKind.Variable,
        detail: 'Variable'
      });
    });

    KEYWORDS.forEach(keyword => {
      completions.push({
        label: keyword,
        kind: CompletionItemKind.Keyword,
        detail: 'Keyword'
      });
    });

    return completions;
  }
);

documents.listen(connection);
connection.listen();
