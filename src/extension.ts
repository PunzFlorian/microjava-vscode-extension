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
let compilerDiagnostics: vscode.DiagnosticCollection;
let outputChannel: vscode.OutputChannel;

/** One reported error line, e.g. `-- line 6 col 21: undefinedVar not found`. */
export interface CompilerError {
  line: number;
  col: number;
  message: string;
}

/**
 * `ssw.mj.Compiler` exits 0 even when compilation fails and writes its errors to
 * stdout, so the exit code carries no information. The error lines and the final
 * summary line have to be parsed out of stdout instead.
 */
export function parseCompilerOutput(stdout: string): { errors: CompilerError[], reportedCount: number | undefined } {
  const errors: CompilerError[] = [];
  let reportedCount: number | undefined;

  for (const rawLine of stdout.split(/\r?\n/)) {
    const error = /^-- line (\d+) col (\d+): (.*)$/.exec(rawLine);
    if (error) {
      errors.push({
        line: parseInt(error[1], 10),
        col: parseInt(error[2], 10),
        message: error[3].trim()
      });
      continue;
    }

    const summary = /^(\d+) errors?\.$/.exec(rawLine);
    if (summary) {
      reportedCount = parseInt(summary[1], 10);
    }
  }

  return { errors, reportedCount };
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

    // The file on disk is MicroJava.jar. A lower-case spelling here works on
    // case-insensitive file systems (macOS, Windows) and fails on Linux.
    const jarPath = path.join(context.extensionPath, 'MicroJava.jar');

    if (!fs.existsSync(jarPath)) {
      vscode.window.showErrorMessage(`Could not find MicroJava.jar at ${jarPath}`);
      return;
    }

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

      const { errors, reportedCount } = parseCompilerOutput(compileStdout);
      publishCompilerErrors(documentUri, errors);

      const errorCount = reportedCount ?? errors.length;
      if (errorCount > 0) {
        outputChannel.appendLine(`Compilation failed with ${errorCount} error(s). Not running.`);
        vscode.window.showErrorMessage(
          `MicroJava compilation failed with ${errorCount} error(s).`
        );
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
