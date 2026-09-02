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
import { CompilerError, errorCount, parseCompilerOutput } from "./compilerOutput";
import { compilerJarCandidates, JAR_NAME } from "./compilerPath";

let client: LanguageClient;
let compilerDiagnostics: vscode.DiagnosticCollection;
let outputChannel: vscode.OutputChannel;

/**
 * The jar is deliberately not shipped inside the .vsix, so it has to be located
 * at run time. Returns the first candidate that exists, or the list that was
 * searched so the error message can name it.
 */
function resolveCompilerJar(context: vscode.ExtensionContext): { jarPath: string } | { searched: string[] } {
  const configured = vscode.workspace.getConfiguration('microjava').get<string>('compilerPath');
  const workspaceRoots = vscode.workspace.workspaceFolders?.map(folder => folder.uri.fsPath) ?? [];

  const searched = compilerJarCandidates({
    configured,
    workspaceRoots,
    extensionPath: context.extensionPath
  });

  const found = searched.find(candidate => fs.existsSync(candidate));
  return found ? { jarPath: found } : { searched };
}

function publishCompilerErrors(uri: vscode.Uri, errors: CompilerError[]) {
  compilerDiagnostics.set(uri, errors.map(error => {
    // Compiler positions are 1-based in both axes, VS Code is 0-based.
    const start = new vscode.Position(Math.max(0, error.line - 1), Math.max(0, error.col - 1));
    return {
      severity: vscode.DiagnosticSeverity.Error,
      range: new vscode.Range(start, start.translate(0, 1)),
      message: error.message,
      source: 'microjava'
    } satisfies vscode.Diagnostic;
  }));
}

export function activate(context: vscode.ExtensionContext) {

  outputChannel = vscode.window.createOutputChannel('MicroJava');
  compilerDiagnostics = vscode.languages.createDiagnosticCollection('microjava-compiler');
  context.subscriptions.push(outputChannel, compilerDiagnostics);

  const runCommand = vscode.commands.registerCommand('microjava.runFile', async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'microjava') {
      vscode.window.showErrorMessage('No MicroJava file selected.');
      return;
    }

    // The compiler reads the file from disk, so an unsaved buffer would compile
    // and run the previous contents.
    if (editor.document.isDirty) {
      await editor.document.save();
    }

    const documentUri = editor.document.uri;
    const filePath = documentUri.fsPath;
    const fileDir = path.dirname(filePath);
    const fileBase = path.basename(filePath, '.mj');
    const objPath = path.join(fileDir, `${fileBase}.obj`);

    // The file on disk is MicroJava.jar. A lower-case spelling anywhere here
    // works on case-insensitive file systems (macOS, Windows) and fails on Linux.
    const resolved = resolveCompilerJar(context);

    if ('searched' in resolved) {
      outputChannel.show(true);
      outputChannel.appendLine(`Could not find ${JAR_NAME}. Looked in:`);
      resolved.searched.forEach(candidate => outputChannel.appendLine(`  ${candidate}`));
      outputChannel.appendLine(`Put ${JAR_NAME} in the workspace folder, or set "microjava.compilerPath".`);
      vscode.window.showErrorMessage(
        `Could not find ${JAR_NAME}. Put it in the workspace folder or set "microjava.compilerPath". See output for the paths searched.`
      );
      return;
    }

    const { jarPath } = resolved;

    outputChannel.clear();
    outputChannel.show(true);
    outputChannel.appendLine(`Compiling ${fileBase}.mj...`);

    compilerDiagnostics.delete(documentUri);
    const compileStart = Date.now();

    cp.exec(`java -jar "${jarPath}" "${filePath}"`, (compileErr, compileStdout, compileStderr) => {
      outputChannel.appendLine(compileStdout.trimEnd());

      // A nonzero exit code means the JVM itself failed (no java on PATH, bad
      // jar). Compilation errors never reach this branch.
      if (compileErr) {
        outputChannel.appendLine(`Could not run the compiler:\n${compileStderr}`);
        vscode.window.showErrorMessage('Could not run the MicroJava compiler. See output for details.');
        return;
      }

      const output = parseCompilerOutput(compileStdout);
      publishCompilerErrors(documentUri, output.errors);

      const errors = errorCount(output);
      if (errors > 0) {
        outputChannel.appendLine(`Compilation failed with ${errors} error(s). Not running.`);
        vscode.window.showErrorMessage(`MicroJava compilation failed with ${errors} error(s).`);
        return;
      }

      // No .obj is written when compilation fails, so an .obj left over from an
      // earlier successful compile would otherwise be run silently. Require the
      // file to exist and to have been written by this compile.
      let objStat: fs.Stats | undefined;
      try {
        objStat = fs.statSync(objPath);
      } catch {
        objStat = undefined;
      }

      // Allow a second of slack for coarse file-system timestamps.
      if (!objStat || objStat.mtimeMs < compileStart - 1000) {
        outputChannel.appendLine(
          `Compiler reported no errors but did not write ${fileBase}.obj. Not running.`
        );
        vscode.window.showErrorMessage(`MicroJava produced no ${fileBase}.obj. See output for details.`);
        return;
      }

      outputChannel.appendLine('Compilation succeeded.');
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

      runProcess.on('error', (err) => {
        outputChannel.appendLine(`Could not start the MicroJava VM: ${err.message}`);
      });

      runProcess.on('close', (code) => {
        outputChannel.appendLine('');
        outputChannel.appendLine(`Execution finished with exit code ${code}`);
      });
    });
  });


  context.subscriptions.push(runCommand);

  context.subscriptions.push(
    vscode.workspace.onDidCloseTextDocument(document => {
      compilerDiagnostics.delete(document.uri);
    })
  );

  // Compiler diagnostics describe one particular compile of one particular file
  // on disk, and VS Code does not move diagnostic ranges when the buffer is
  // edited. So the first edit both invalidates them and starts pointing them at
  // the wrong lines - drop them instead of leaving them until the next run.
  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument(event => {
      if (event.contentChanges.length === 0) {
        return;
      }
      if (compilerDiagnostics.has(event.document.uri)) {
        compilerDiagnostics.delete(event.document.uri);
      }
    })
  );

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
