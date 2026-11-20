import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import * as cp from 'child_process';

import { CompilerError, errorCount, parseCompilerOutput, stubRefusal } from './runOutput';
import { compileArgs, runArgs } from './javaCommand';
import { JAR_NAME, ResolvedCompiler } from './compilerPath';
import { Tier, TierState } from '../shared/tier';

interface RunDeps {
    output: vscode.OutputChannel;
    java(): string;
    resolveCompiler(): ResolvedCompiler;
}

let diagnostics: vscode.DiagnosticCollection;
/** Current tier; in the compiler tier the server already reports errors, so Run must not duplicate them. */
let tier: Tier = 'antlr';
/** The student's classes still at the skeleton's stubs, from the last probe; Run refuses while any are. */
let unfinished: readonly string[] | undefined;

/**
 * The live compile/program process. One at a time (runs share the `.obj`); a new run or
 * deactivation stops it so a looping program can't outlive the window.
 */
let activeRun: cp.ChildProcess | undefined;

/** A program printing forever would flood the output channel and starve the extension host. */
const OUTPUT_LIMIT = 1_000_000;
/** A student compiler that loops must not hold Run forever. */
const COMPILE_TIMEOUT_MS = 60_000;

/** Stops the current run, if there is one; says whether there was. */
export function stopActiveRun(): boolean {
    const run = activeRun;
    setActiveRun(undefined);
    if (!run || run.exitCode !== null || run.signalCode !== null) {
        return false;
    }
    run.kill();
    return true;
}

function setActiveRun(run: cp.ChildProcess | undefined): void {
    activeRun = run;
    void vscode.commands.executeCommand('setContext', 'microjava.running', run !== undefined);
}

export function runTierChanged(state: TierState): void {
    tier = state.tier;
    unfinished = state.unfinished;
    if (tier === 'compiler') {
        diagnostics?.clear();
    }
}

function publishCompilerErrors(uri: vscode.Uri, errors: CompilerError[]) {
    diagnostics.set(
        uri,
        errors.map((error) => {
            // Compiler positions are 1-based in both axes, VS Code is 0-based.
            const start = new vscode.Position(Math.max(0, error.line - 1), Math.max(0, error.col - 1));
            return {
                severity: vscode.DiagnosticSeverity.Error,
                range: new vscode.Range(start, start.translate(0, 1)),
                message: error.message,
                source: 'microjava',
            } satisfies vscode.Diagnostic;
        }),
    );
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
            vscode.window.showErrorMessage(
                'Running MicroJava needs a trusted workspace: it runs the compiler found in it.',
            );
            return;
        }

        const refusal = stubRefusal(unfinished);
        if (refusal) {
            vscode.window.showErrorMessage(refusal);
            return;
        }

        const documentUri = editor.document.uri;
        const filePath = documentUri.fsPath;
        const fileDir = path.dirname(filePath);
        const fileBase = path.basename(filePath, '.mj');
        const objPath = path.join(fileDir, `${fileBase}.obj`);

        const resolved = deps.resolveCompiler();

        if ('searched' in resolved) {
            deps.output.show(true);
            deps.output.appendLine(`Could not find ${JAR_NAME}. Looked in:`);
            resolved.searched.forEach((candidate) => deps.output.appendLine(`  ${candidate}`));
            deps.output.appendLine(`Put ${JAR_NAME} in the workspace folder, or set "microjava.compilerPath".`);
            vscode.window.showErrorMessage(
                `Could not find ${JAR_NAME}. Put it in the workspace folder or set "microjava.compilerPath". See output for the paths searched.`,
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

        // execFile, not exec: argv needs no quoting for paths with spaces.
        const compile = cp.execFile(
            deps.java(),
            compileArgs(classpath, filePath),
            {
                timeout: COMPILE_TIMEOUT_MS,
                maxBuffer: 16 * OUTPUT_LIMIT,
            },
            (compileErr, compileStdout, compileStderr) => {
                // A newer run stopped this one, and has already cleared the output.
                if (activeRun !== compile) {
                    return;
                }
                setActiveRun(undefined);
                deps.output.appendLine(compileStdout.trimEnd());

                // Nonzero exit = the JVM failed; `ssw.mj.Compiler` exits 0 on compile errors.
                if (compileErr) {
                    if (compileErr.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
                        deps.output.appendLine('The compiler printed too much output, so it was stopped.');
                    } else if (compileErr.killed) {
                        deps.output.appendLine(
                            `The compiler did not finish within ${COMPILE_TIMEOUT_MS / 1000} s, so it was stopped.`,
                        );
                    }
                    deps.output.appendLine(`Could not run the compiler:\n${compileStderr}`);
                    vscode.window.showErrorMessage('Could not run the MicroJava compiler. See output for details.');
                    return;
                }

                const output = parseCompilerOutput(compileStdout);
                // The compiler tier already reports these from the buffer.
                if (tier !== 'compiler') {
                    publishCompilerErrors(documentUri, output.errors);
                }

                const errors = errorCount(output);
                if (errors > 0) {
                    deps.output.appendLine(`Compilation failed with ${errors} error(s). Not running.`);
                    vscode.window.showErrorMessage(`MicroJava compilation failed with ${errors} error(s).`);
                    return;
                }

                // Don't silently run a stale .obj from an earlier compile.
                let objStat: fs.Stats | undefined;
                try {
                    objStat = fs.statSync(objPath);
                } catch {
                    objStat = undefined;
                }

                // Allow a second of slack for coarse file-system timestamps.
                if (!objStat || objStat.mtimeMs < compileStart - 1000) {
                    deps.output.appendLine(
                        `Compiler reported no errors but did not write ${fileBase}.obj. Not running.`,
                    );
                    vscode.window.showErrorMessage(`MicroJava produced no ${fileBase}.obj. See output for details.`);
                    return;
                }

                deps.output.appendLine('Compilation succeeded.');
                deps.output.appendLine(`Running ${fileBase}.obj...`);

                const runProcess = cp.spawn(deps.java(), runArgs(classpath, objPath));
                setActiveRun(runProcess);
                // The output channel cannot take input; EOF lets read() return instead of hanging.
                runProcess.stdin.end();

                let printed = 0;
                const show = (text: string) => {
                    if (activeRun !== runProcess) {
                        return;
                    }
                    printed += text.length;
                    if (printed > OUTPUT_LIMIT) {
                        stopActiveRun();
                        deps.output.appendLine('');
                        deps.output.appendLine(
                            `Stopped: the program printed more than ${OUTPUT_LIMIT.toLocaleString('en')} characters.`,
                        );
                        return;
                    }
                    deps.output.append(text);
                };

                runProcess.stdout.on('data', (data) => show(data.toString()));
                runProcess.stderr.on('data', (data) => show(`Runtime Error: ${data.toString()}\n`));

                runProcess.on('error', (err) => {
                    deps.output.appendLine(`Could not start the MicroJava VM: ${err.message}`);
                });

                runProcess.on('close', (code) => {
                    if (activeRun !== runProcess) {
                        return;
                    }
                    setActiveRun(undefined);
                    deps.output.appendLine('');
                    deps.output.appendLine(`Execution finished with exit code ${code}`);
                });
            },
        );
        setActiveRun(compile);
    });

    // Returns whether a run was stopped, so tests can see it.
    const stopCommand = vscode.commands.registerCommand('microjava.stopRun', () => {
        const stopped = stopActiveRun();
        if (stopped) {
            deps.output.appendLine('');
            deps.output.appendLine('Stopped.');
        }
        return stopped;
    });

    const closed = vscode.workspace.onDidCloseTextDocument((document) => diagnostics.delete(document.uri));

    // VS Code doesn't shift these ranges on edit, so the first edit makes them wrong; drop them.
    const edited = vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.contentChanges.length > 0) {
            diagnostics.delete(event.document.uri);
        }
    });

    return [diagnostics, runCommand, stopCommand, closed, edited];
}
