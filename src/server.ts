// microjava-server.ts
import {
  createConnection,
  TextDocuments,
  Diagnostic,
  DiagnosticSeverity,
  ProposedFeatures,
  InitializeParams,
  InitializeResult,
  TextDocumentSyncKind,
  type DocumentDiagnosticReport
} from 'vscode-languageserver/node';

import { TextDocument } from 'vscode-languageserver-textdocument';
import { CharStreams, CommonTokenStream, Token } from "antlr4ts";
import { ANTLRErrorListener, RecognitionException, Recognizer } from "antlr4ts";
import { MicroJavaLexer } from './antlr/MicroJavaLexer';
import { MicroJavaParser } from './antlr/MicroJavaParser';


const connection = createConnection(ProposedFeatures.all);
const documents = new TextDocuments(TextDocument);

connection.onInitialize((_params: InitializeParams): InitializeResult => {
  return {
    capabilities: {
      textDocumentSync: TextDocumentSyncKind.Incremental,
      diagnosticProvider: {
        interFileDependencies: false,
        workspaceDiagnostics: false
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

documents.onDidChangeContent(change => {
  validateTextDocument(change.document).then(diagnostics => {
    connection.sendDiagnostics({ uri: change.document.uri, diagnostics });
  });
});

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

documents.listen(connection);
connection.listen();
