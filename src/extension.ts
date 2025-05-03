import * as vscode from "vscode";
import * as path from "path";
import {
  LanguageClient,
  LanguageClientOptions,
  ServerOptions,
  TransportKind,
} from "vscode-languageclient/node";

let client: LanguageClient;

export function activate(context: vscode.ExtensionContext) {

	const disposable = vscode.commands.registerCommand('test.helloWorld', () => {
		vscode.window.showInformationMessage('Hello World from test!');
	});

  vscode.window.showInformationMessage('Init extension!');


	context.subscriptions.push(disposable);


  const serverModule = path.join(context.extensionPath, "out", "server.js");

  const serverOptions: ServerOptions = {
    run: { module: serverModule, transport: TransportKind.ipc },
    debug: { module: serverModule, transport: TransportKind.ipc, options: { execArgv: ["--nolazy", "--inspect=6009"] } },
  };

  console.log("test")
  const clientOptions: LanguageClientOptions = {
    documentSelector: [{ scheme: "file", language: "microjava" }],
  };

  client = new LanguageClient(
    "microjavaLanguageServer",
    "MicroJava Language Server",
    serverOptions,
    clientOptions
  );

  client.start();
}

export function deactivate(): Thenable<void> | undefined {
  if (!client) {
    return undefined;
  }
  return client.stop();
}
