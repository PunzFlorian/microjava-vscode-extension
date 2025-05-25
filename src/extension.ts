import * as vscode from "vscode";
import * as path from "path";
import * as fs from 'fs';
import * as cp from 'child_process';

import {
  LanguageClient,
  LanguageClientOptions,
  ServerOptions,
  TransportKind,
} from "vscode-languageclient/node";
import { MicroJavaCodeLensProvider } from "./MicroJavaCodeLensProvider";

let client: LanguageClient;

export function activate(context: vscode.ExtensionContext) {

  vscode.window.showInformationMessage('Init extension!');

  const runCommand = vscode.commands.registerCommand('microjava.runFile', () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'microjava') {
      vscode.window.showErrorMessage('No MicroJava file selected.');
      return;
    }

    const filePath = editor.document.uri.fsPath;
    const fileDir = path.dirname(filePath);
    const fileBase = path.basename(filePath, '.mj');
    const objPath = path.join(fileDir, `${fileBase}.obj`);

    const jarPath = path.join(context.extensionPath, 'microjava.jar');

    if (!fs.existsSync(jarPath)) {
      vscode.window.showErrorMessage(`Could not find microjava.jar at ${jarPath}`);
      return;
    }

    const outputChannel = vscode.window.createOutputChannel('MicroJava');
    outputChannel.clear();
    outputChannel.show(true);
    outputChannel.appendLine(`Compiling ${fileBase}.mj...`);

    cp.exec(`java -jar "${jarPath}" "${filePath}"`, (compileErr, compileStdout, compileStderr) => {
      if (compileErr) {
        outputChannel.appendLine(`Compilation failed:\n${compileStderr}`);
        vscode.window.showErrorMessage(`MicroJava compilation failed. See output for details.`);
        return;
      }

      outputChannel.appendLine(compileStdout);
      outputChannel.appendLine(`Compilation succeeded.`);
      outputChannel.appendLine(`Running ${fileBase}.obj...`);

      const runProcess = cp.spawn('java', [
        '-cp',
        jarPath,
        'ssw.mj.Run',
        objPath
      ]);

      runProcess.stdout.on('data', (data) => {
        outputChannel.append(data.toString());
      });

      runProcess.stderr.on('data', (data) => {
        outputChannel.appendLine(`Runtime Error: ${data.toString()}`);
      });

      runProcess.on('close', (code) => {
        outputChannel.appendLine('');
        outputChannel.appendLine(`Execution finished with exit code ${code}`);
      });
    });
  });


  context.subscriptions.push(runCommand);

  context.subscriptions.push(
    vscode.languages.registerCodeLensProvider(
      { language: 'microjava', scheme: 'file' },
      new MicroJavaCodeLensProvider()
    )
  );

  const serverModule = path.join(context.extensionPath, "out", "server.js");

  const serverOptions: ServerOptions = {
    run: { module: serverModule, transport: TransportKind.ipc },
    debug: { module: serverModule, transport: TransportKind.ipc, options: { execArgv: ["--nolazy", "--inspect=6009"] } },
  };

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
