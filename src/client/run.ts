import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import * as cp from 'child_process';

import { CompilerError, errorCount, parseCompilerOutput } from './runOutput';
import { compileArgs, runArgs } from './javaCommand';
import { JAR_NAME, ResolvedCompiler } from './compilerPath';
import { Tier } from '../shared/tier';

interface RunDeps {
  output: vscode.OutputChannel;
  java(): string;
  resolveCompiler(): ResolvedCompiler;
}

let diagnostics: vscode.DiagnosticCollection;
/**
 * Which tier the server says is answering. While it is the compiler, the server
 * already underlines every error in the buffer, so Run must not add a second set.
 */
let tier: Tier = 'antlr';

/**
 * The compile or the program the Run button started last, while it is alive.
 *
 * One at a time: two runs compile to the same `.obj`, so a second click while
 * the first program is still reading it would run whatever half-written file
 * it finds. A new run stops the old one, and deactivating stops it too - a
 * MicroJava program stuck in a loop would otherwise outlive the window.
 */
let activeRun: cp.ChildProcess | undefined;

/** Stops the current run, if there is one; says whether there was. */
export function stopActiveRun(): boolean {
  const run = activeRun;
  activeRun = undefined;
  if (!run || run.exitCode !== null || run.signalCode !== null) {
    return false;
  }
  run.kill();
  return true;
}

export function runTierChanged(next: Tier): void {
  tier = next;
  if (next === 'compiler') {
    diagnostics?.clear();
  }
}

function publishCompilerErrors(uri: vscode.Uri, errors: CompilerError[]) {
  diagnostics.set(uri, errors.map(error => {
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

/** The Run command, and the diagnostics it publishes while no compiler tier is live. */
export function registerRun(deps: RunDeps): vscode.Disposable[] {
  diagnostics = vscode.languages.createDiagnosticCollection('microjava-compiler');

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

    if (!vscode.workspace.isTrusted) {
      vscode.window.showErrorMessage('Running MicroJava needs a trusted workspace: it runs the compiler found in it.');
      return;
    }

    const documentUri = editor.document.uri;
    const filePath = documentUri.fsPath;
    const fileDir = path.dirname(filePath);
    const fileBase = path.basename(filePath, '.mj');
    const objPath = path.join(fileDir, `${fileBase}.obj`);

    // The file on disk is MicroJava.jar. A lower-case spelling anywhere here
    // works on case-insensitive file systems (macOS, Windows) and fails on Linux.
    const resolved = deps.resolveCompiler();

    if ('searched' in resolved) {
      deps.output.show(true);
      deps.output.appendLine(`Could not find ${JAR_NAME}. Looked in:`);
      resolved.searched.forEach(candidate => deps.output.appendLine(`  ${candidate}`));
      deps.output.appendLine(`Put ${JAR_NAME} in the workspace folder, or set "microjava.compilerPath".`);
      vscode.window.showErrorMessage(
        `Could not find ${JAR_NAME}. Put it in the workspace folder or set "microjava.compilerPath". See output for the paths searched.`
      );
      return;
    }

    const { classpath } = resolved;

    const stopped = stopActiveRun();
    deps.output.clear();
    deps.output.show(true);
    if (stopped) {
      deps.output.appendLine('Stopped the previous run.');
    }
    deps.output.appendLine(`Compiling ${fileBase}.mj...`);

    diagnostics.delete(documentUri);
    const compileStart = Date.now();

    // `-cp` and the main class rather than `-jar`: the configured compiler can
    // be a *classpath* since M2 - a student's `target/classes` with the
    // reference jar behind it - and `java -jar` takes exactly one jar. See
    // `javaCommand.ts`. `execFile` rather than `exec` because these are
    // arguments, not a shell command, and a project path with a space in it
    // was previously the shell's business.
    const compile = cp.execFile(deps.java(), compileArgs(classpath, filePath), (compileErr, compileStdout, compileStderr) => {
      // A newer run stopped this one, and has already cleared the output.
      if (activeRun !== compile) {
        return;
      }
      activeRun = undefined;
      deps.output.appendLine(compileStdout.trimEnd());

      // A nonzero exit code means the JVM itself failed (no java on PATH, a
      // classpath with no compiler on it). Compilation errors never reach this
      // branch - `ssw.mj.Compiler` exits 0 on them.
      if (compileErr) {
        deps.output.appendLine(`Could not run the compiler:\n${compileStderr}`);
        vscode.window.showErrorMessage('Could not run the MicroJava compiler. See output for details.');
        return;
      }

      const output = parseCompilerOutput(compileStdout);
      // Only when nothing else is reporting them. With the compiler tier live
      // the language server has already underlined these, from the buffer
      // rather than from disk, so publishing here would duplicate every one.
      if (tier !== 'compiler') {
        publishCompilerErrors(documentUri, output.errors);
      }

      const errors = errorCount(output);
      if (errors > 0) {
        deps.output.appendLine(`Compilation failed with ${errors} error(s). Not running.`);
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
        deps.output.appendLine(
          `Compiler reported no errors but did not write ${fileBase}.obj. Not running.`
        );
        vscode.window.showErrorMessage(`MicroJava produced no ${fileBase}.obj. See output for details.`);
        return;
      }

      deps.output.appendLine('Compilation succeeded.');
      deps.output.appendLine(`Running ${fileBase}.obj...`);

      const runProcess = cp.spawn(deps.java(), runArgs(classpath, objPath));
      activeRun = runProcess;
      // The output channel cannot take input; EOF lets read() return instead of hanging.
      runProcess.stdin.end();

      runProcess.stdout.on('data', (data) => {
        deps.output.append(data.toString());
      });

      runProcess.stderr.on('data', (data) => {
        deps.output.appendLine(`Runtime Error: ${data.toString()}`);
      });

      runProcess.on('error', (err) => {
        deps.output.appendLine(`Could not start the MicroJava VM: ${err.message}`);
      });

      runProcess.on('close', (code) => {
        if (activeRun !== runProcess) {
          return;
        }
        activeRun = undefined;
        deps.output.appendLine('');
        deps.output.appendLine(`Execution finished with exit code ${code}`);
      });
    });
    activeRun = compile;
  });

  const closed = vscode.workspace.onDidCloseTextDocument(document => diagnostics.delete(document.uri));

  // Compiler diagnostics describe one particular compile of one particular file
  // on disk, and VS Code does not move diagnostic ranges when the buffer is
  // edited. So the first edit both invalidates them and starts pointing them at
  // the wrong lines - drop them instead of leaving them until the next run.
  const edited = vscode.workspace.onDidChangeTextDocument(event => {
    if (event.contentChanges.length > 0) {
      diagnostics.delete(event.document.uri);
    }
  });

  return [diagnostics, runCommand, closed, edited];
}
