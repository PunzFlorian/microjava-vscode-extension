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
  CompletionItem
} from 'vscode-languageserver/node';

import { TextDocument } from 'vscode-languageserver-textdocument';
import { CharStreams, CommonTokenStream, Token } from "antlr4ts";
import { ANTLRErrorListener, RecognitionException, Recognizer } from "antlr4ts";
import { MicroJavaLexer } from './antlr/MicroJavaLexer';
import { MicroJavaParser } from './antlr/MicroJavaParser';
import { SymbolCollector } from './SymbolCollector';


const connection = createConnection(ProposedFeatures.all);
const documents = new TextDocuments(TextDocument);
const symbolCache = new Map<string, {
  variables: string[],
  methods: string[],
  classes: string[]
}>();


connection.onInitialize((_params: InitializeParams): InitializeResult => {
  return {
    capabilities: {
      textDocumentSync: TextDocumentSyncKind.Incremental,
      diagnosticProvider: {
        interFileDependencies: false,
        workspaceDiagnostics: false
      },
      completionProvider: {
        resolveProvider: false,
        triggerCharacters: ['.', ' ', ';', '(', ...'abcdefghijklmnopqrstuvwxyz']
      }
    }
  };
});

connection.languages.diagnostics.on(async (params) => {
  const document = documents.get(params.textDocument.uri);
  if (document) {
    return {
      kind: 'full',
      items: await validateTextDocument(document)
    } satisfies DocumentDiagnosticReport;
  }

  return { kind: 'full', items: [] };
});

documents.onDidOpen(change => {
  updateSymbolCache(change.document);
});

documents.onDidSave(change => {
  updateSymbolCache(change.document);
});

documents.onDidChangeContent(change => {
  validateTextDocument(change.document).then(diagnostics => {
    connection.sendDiagnostics({ uri: change.document.uri, diagnostics });
  });

  updateSymbolCache(change.document);
});

function updateSymbolCache(document: TextDocument) {
  const input = document.getText();
  const inputStream = CharStreams.fromString(input);
  const lexer = new MicroJavaLexer(inputStream);
  const tokenStream = new CommonTokenStream(lexer);
  const parser = new MicroJavaParser(tokenStream);

  const collector = new SymbolCollector();
  collector.visitProgram(parser.program());

  symbolCache.set(document.uri, {
    variables: collector.variables,
    methods: collector.methods,
    classes: collector.classes
  });

  validateTextDocument(document).then(diagnostics => {
    connection.sendDiagnostics({ uri: document.uri, diagnostics });
  });
}

async function validateTextDocument(textDocument: TextDocument): Promise<Diagnostic[]> {
  const diagnostics: Diagnostic[] = [];

  const input = textDocument.getText();
  const inputStream = CharStreams.fromString(input);
  const lexer = new MicroJavaLexer(inputStream);
  const tokenStream = new CommonTokenStream(lexer);
  const parser = new MicroJavaParser(tokenStream);

  class ErrorListener implements ANTLRErrorListener<any> {
    syntaxError(
      recognizer: Recognizer<any, any>,
      offendingSymbol: any,
      line: number,
      charPositionInLine: number,
      msg: string,
      e: RecognitionException | undefined
    ): void {
      const token = offendingSymbol as Token;
      const tokenText = token.text ?? "";
      const length = tokenText.length;

      diagnostics.push({
        severity: DiagnosticSeverity.Error,
        range: {
          start: { line: line - 1, character: charPositionInLine },
          end: { line: line - 1, character: charPositionInLine + length },
        },
        message: msg,
        source: "antlr",
      });
    }
  }

  parser.removeErrorListeners();
  parser.addErrorListener(new ErrorListener());

  parser.program();

  return diagnostics;
}

connection.onCompletion(
  (params: TextDocumentPositionParams): CompletionItem[] => {
    console.log('[Completion] requested at', params.position);
    const symbols = symbolCache.get(params.textDocument.uri);
    console.log('Symbols:', symbols);
    if (!symbols) {
      return [];
    }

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

    const keywords = [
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
    
    keywords.forEach(keyword => {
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
