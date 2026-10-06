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
import { MicroJavaCodeLensProvider } from "./codeLens";
import { registerRun, runTierChanged, stopActiveRun } from "./run";
import { javaExecutable, javaMajorVersion, MIN_JAVA } from "./javaCommand";
import { compilerCandidates, compilerClasspath, compilerWatchTargets, ResolvedCompiler } from "./compilerPath";
import { joinEntries } from "../adapter/protocol";
import { milestoneLabel } from "../adapter/capabilities";
import {
  AdapterInitOptions,
  COMPILER_CHANGED_NOTIFICATION,
  COMPILER_PATH_NOTIFICATION,
  CompilerPathNotification,
  Tier,
  TIER_NOTIFICATION,
  TierState
} from "../shared/tier";

let client: LanguageClient;
let outputChannel: vscode.OutputChannel;
let tierStatus: vscode.StatusBarItem;
/**
 * The watchers on the compiler that is configured right now.
 *
 * Replaced wholesale whenever resolution runs again, because the entries they
 * watch are exactly what resolution decides - a setting pointing somewhere else
 * makes every one of them watch the wrong folder.
 */
let compilerWatchers: vscode.Disposable[] = [];
/**
 * The compiler path the server was last told about.
 *
 * Kept so that re-resolving on an editor change can be compared against the
 * answer already in force: the resolution is cheap, telling the server is not
 * - it drops the class loader and re-probes.
 */
let publishedCompilerPath: string | null = null;

/**
 * Where the compiler is, right now.
 *
 * The jar is deliberately not shipped inside the `.vsix`, so it has to be
 * located at run time: the first candidate that exists wins, and when none
 * does the list that was searched comes back so the error message can name it.
 *
 * Reads the active editor, which is why it is called again when that changes:
 * a student's project need not be a workspace folder, so one of the candidate
 * sources is a walk up from the `.mj` file they are looking at.
 */
function resolveCompiler(context: vscode.ExtensionContext): ResolvedCompiler {
  // Every candidate is code from the workspace that the JVM would run.
  if (!vscode.workspace.isTrusted) {
    return { searched: [] };
  }
  const configured = vscode.workspace.getConfiguration('microjava').get<string>('compilerPath');
  const workspaceRoots = vscode.workspace.workspaceFolders?.map(folder => folder.uri.fsPath) ?? [];
  const active = vscode.window.activeTextEditor?.document;

  const searched = compilerCandidates({
    configured,
    workspaceRoots,
    extensionPath: context.extensionPath,
    activeFile: active?.languageId === 'microjava' ? active.uri.fsPath : undefined,
    exists: candidate => fs.existsSync(candidate),
    readDirectory
  });

  const found = searched.find((candidate: string) => fs.existsSync(candidate));
  if (!found) {
    return { searched };
  }

  const entries = compilerClasspath({
    found,
    candidates: searched,
    isDirectory,
    exists: candidate => fs.existsSync(candidate),
    listFiles
  });

  return { classpath: joinEntries(entries), entries };
}

function isDirectory(candidate: string): boolean {
  try {
    return fs.statSync(candidate).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The entries of a directory, or none when it is absent or unreadable.
 *
 * Resolution runs on every configuration change and on activation, so a
 * missing `out/production` is the common case rather than an error.
 */
function listFiles(directory: string): string[] {
  try {
    return fs.readdirSync(directory, { withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => entry.name);
  } catch {
    return [];
  }
}

function readDirectory(directory: string): string[] {
  try {
    return fs.readdirSync(directory, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name);
  } catch {
    return [];
  }
}

/**
 * Where the compiler is, in the shape the server expects - and watched.
 *
 * Resolution stays on this side of the wire because the setting and the
 * workspace folders are the client's to read; the server is told the answer.
 * The watchers are re-armed here rather than anywhere else because they watch
 * precisely what resolution just decided, and one call site means the two
 * cannot drift into watching a compiler that is no longer configured.
 */
function compilerPathNotification(resolved: ResolvedCompiler): CompilerPathNotification {
  watchCompiler('classpath' in resolved ? resolved.entries : []);
  return 'classpath' in resolved
    ? { compilerPath: resolved.classpath }
    : { compilerPath: null, searched: resolved.searched };
}

/**
 * Watches the resolved compiler, so a rebuild reaches the server.
 *
 * `onDidChangeConfiguration` was the only thing that invalidated anything, and
 * a student rebuilding in IntelliJ changes no configuration at all - so the
 * editor kept underlining what the compiler they had ten minutes ago thought,
 * and the milestone row went with it. Create, change *and* delete all count:
 * a build that removes `Tab.class` moves the student back a row, and saying so
 * is more use than pretending the class is still there.
 *
 * The notification is deliberately thin - "something changed" - and the
 * coalescing, the recycle and the re-probe all live server-side in
 * `CompilerTier`, where they can be unit-tested without a file system.
 */
function watchCompiler(entries: readonly string[]): void {
  disposeCompilerWatchers();
  for (const target of compilerWatchTargets(entries, isDirectory)) {
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(target.base), target.pattern)
    );
    compilerWatchers.push(
      watcher,
      watcher.onDidCreate(() => notifyCompilerChanged()),
      watcher.onDidChange(() => notifyCompilerChanged()),
      watcher.onDidDelete(() => notifyCompilerChanged())
    );
  }
}

function disposeCompilerWatchers(): void {
  for (const watcher of compilerWatchers) {
    watcher.dispose();
  }
  compilerWatchers = [];
}

function notifyCompilerChanged(): void {
  if (!client) {
    return;
  }
  // Rejects only when the client is stopped, and a `.class` file written after
  // that is nothing to report to the user.
  client.sendNotification(COMPILER_CHANGED_NOTIFICATION)
    .catch(error => outputChannel.appendLine(`Could not tell the server about the rebuild: ${error}`));
}

/** The `java` everything is started with, read fresh so a changed setting applies. */
function java(): string {
  return javaExecutable(vscode.workspace.getConfiguration('microjava').get<string>('javaPath'));
}

/**
 * Warns once when the `java` in use cannot run the extension at all.
 *
 * A lab machine's `PATH` is whatever the image put there, and a JDK 17 fails
 * deep inside the adapter with an `UnsupportedClassVersionError` that reads
 * like an extension bug - or, with no `java` at all, the tier silently stays
 * on syntax only. Asking once up front turns both into a sentence naming the
 * setting that fixes it. Asynchronous and fire-and-forget: it must not hold up
 * activation, and a check that fails to run is no reason to stop anything.
 */
function checkJava(): void {
  const executable = java();
  cp.execFile(executable, ['-version'], (error, stdout, stderr) => {
    const found = javaMajorVersion(`${stderr}\n${stdout}`);
    let problem: string | undefined;
    if (error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
      problem = `Java was not found (\`${executable}\`). MicroJava needs Java ${MIN_JAVA} or newer.`;
    } else if (found !== null && found < MIN_JAVA) {
      problem = `\`${executable}\` is Java ${found}, and MicroJava needs Java ${MIN_JAVA} or newer.`;
    }
    if (!problem) {
      return;
    }
    outputChannel.appendLine(`${problem} Set "microjava.javaPath" to a newer java.`);
    void vscode.window.showWarningMessage(`${problem} Set microjava.javaPath to a newer one.`, 'Open Settings')
      .then(choice => {
        if (choice) {
          void vscode.commands.executeCommand('workbench.action.openSettings', 'microjava.javaPath');
        }
      });
  });
}

/**
 * Shows which tier is answering and which milestone it is at, because neither
 * is interchangeable with the other.
 *
 * With a compiler configured the diagnostics are the ones the student's work is
 * graded by; without one they are a year-old grammar's best effort at
 * *structure*, which never reports a semantic error. A student who cannot tell
 * those apart will read "no problems" as "correct".
 *
 * The milestone is the second half of the same honesty. `+ Parser` in the
 * status bar is how a student knows that the goto-definition they cannot find
 * is waiting on the `Tab` they have not written, rather than broken.
 */
function showTier(state: TierState): void {
  runTierChanged(state.tier);
  const row = state.milestone ? milestoneLabel(state.milestone) : null;
  if (state.tier === 'compiler') {
    // A reload that changes nothing is otherwise invisible, and a student who
    // cannot see their rebuild being picked up has no way to tell it apart from
    // the extension not noticing. It lasts about as long as a probe.
    const icon = state.reloading ? '$(sync~spin)' : '$(check)';
    tierStatus.text = row ? `${icon} MicroJava: ${row}` : `${icon} MicroJava: compiler`;
    const tooltip = [
      `Diagnostics come from the configured MicroJava compiler.\n\n\`${state.detail}\``
    ];
    if (state.backfilled && state.backfilled.length > 0) {
      // The one thing the row cannot say for itself, and the reason this
      // field crosses the wire: the answers on screen are partly the
      // reference compiler's, and a student reading them as their own would
      // conclude their half-written compiler does more than it does.
      tooltip.push(
        '**Some answers are not yours.** Your build output has no ' +
        state.backfilled.map(name => `\`${name}\``).join(', ') +
        ', so the reference compiler behind it is answering for them.' +
        ' Errors that need those classes are the reference\'s, not your compiler\'s.'
      );
    }
    if (state.recovers === false) {
      tooltip.push(
        '**Only the first syntax error is shown.** Your parser has no error recovery yet,' +
        ' so it stops at the first one; the rest of the file is not checked until it does.'
      );
    }
    if (state.unfinished && state.unfinished.length > 0) {
      tooltip.push(unfinishedNote(state.unfinished));
    }
    tierStatus.tooltip = new vscode.MarkdownString(tooltip.join('\n\n'));
    tierStatus.backgroundColor = state.backfilled && state.backfilled.length > 0
      ? new vscode.ThemeColor('statusBarItem.warningBackground')
      : undefined;
  } else {
    tierStatus.text = '$(alert) MicroJava: syntax only';
    tierStatus.tooltip = new vscode.MarkdownString(
      'No MicroJava compiler is available, so only **syntax** errors are reported -' +
      ' nothing semantic, and nothing type-related.\n\n' +
      (row ? `Your compiler is at **${row}**.\n\n` : '') +
      (state.unfinished && state.unfinished.length > 0 ? `${unfinishedNote(state.unfinished)}\n\n` : '') +
      `${state.detail}\n\nSet \`microjava.compilerPath\` to change that.`
    );
    tierStatus.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
  }
  tierStatus.show();
}

/**
 * The handout's stubs, named. Not a warning: a stub is where every student
 * starts, and the row already says how far the editor goes with what is done.
 */
function unfinishedNote(unfinished: readonly string[]): string {
  return 'Not started yet: ' + unfinished.map(name => `\`${name.replace('ssw.mj.impl.', '')}\``).join(', ') +
    ' - still the course skeleton\'s stubs, so the editor uses your compiler only up to the row shown.';
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {

  outputChannel = vscode.window.createOutputChannel('MicroJava');
  tierStatus = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  tierStatus.command = 'workbench.action.openSettings';
  context.subscriptions.push(outputChannel, tierStatus);
  // The watchers are replaced on every resolution, so what is registered here
  // is the *current* set rather than any one watcher.
  context.subscriptions.push({ dispose: disposeCompilerWatchers });

  context.subscriptions.push(...registerRun({
    output: outputChannel,
    java,
    resolveCompiler: () => resolveCompiler(context)
  }));

  context.subscriptions.push(
    vscode.languages.registerCodeLensProvider(
      { language: 'microjava', scheme: 'file' },
      new MicroJavaCodeLensProvider()
    )
  );

  const serverModule = path.join(context.extensionPath, "out", "server", "server.js");

  const serverOptions: ServerOptions = {
    run: { module: serverModule, transport: TransportKind.ipc },
    debug: { module: serverModule, transport: TransportKind.ipc, options: { execArgv: ["--nolazy", "--inspect=6009"] } },
  };

  // Ships inside the .vsix, unlike the compiler jar - see .vscodeignore.
  const adapterJar = path.join(context.extensionPath, 'mjlsp', 'mjlsp.jar');
  // A function rather than a value: it is read again on every server start,
  // and *Reload Compiler* and a changed `microjava.javaPath` both restart the
  // server to get a fresh JVM and a fresh resolution.
  const initializationOptions = (): AdapterInitOptions => {
    const initial = compilerPathNotification(resolveCompiler(context));
    // Recorded here and not only in `republishCompilerPath`, because this is
    // the first thing the server is told and the editor-change guard compares
    // against it.
    publishedCompilerPath = initial.compilerPath;
    return {
      adapterJar: fs.existsSync(adapterJar) ? adapterJar : null,
      javaPath: java(),
      ...initial
    };
  };

  const clientOptions: LanguageClientOptions = {
    documentSelector: [{ scheme: "file", language: "microjava" }],
    initializationOptions
  };

  client = new LanguageClient(
    "microjavaLanguageServer",
    "MicroJava Language Server",
    serverOptions,
    clientOptions
  );

  context.subscriptions.push(client.onNotification(TIER_NOTIFICATION, (state: TierState) => showTier(state)));

  // The compiler can move without the extension restarting: the setting
  // changes, or a folder carrying the jar is added to the workspace. Re-resolve
  // and tell the server, which re-probes and re-pulls diagnostics.
  const republishCompilerPath = () => {
    const resolved = resolveCompiler(context);
    const notification = compilerPathNotification(resolved);
    publishedCompilerPath = notification.compilerPath;
    // Rejects only when the client is stopped or failed to start, and a setting
    // changed after that is nothing to report to the user.
    client.sendNotification(COMPILER_PATH_NOTIFICATION, notification)
      .catch(error => outputChannel.appendLine(`Could not tell the server about the compiler: ${error}`));
  };

  /**
   * The editor moved to another file, which can mean another compiler.
   *
   * A student's project need not be a workspace folder, so resolution walks up
   * from the file being edited - and until now nothing re-ran it when that
   * file changed. Activation is `onLanguage:microjava`, so the *first* `.mj`
   * file resolved correctly and a second project opened in the same window
   * never did: their own `target/classes` was never found and they were
   * silently analysed with the reference jar, which is the exact failure the
   * candidate list exists to prevent.
   *
   * Guarded on the answer rather than on the event. Switching between two
   * files of one project resolves to the same compiler, and republishing that
   * would drop the class loader and re-probe the JVM on every tab change.
   */
  const republishIfCompilerMoved = () => {
    const resolved = resolveCompiler(context);
    const compilerPath = 'classpath' in resolved ? resolved.classpath : null;
    if (compilerPath === publishedCompilerPath) {
      return;
    }
    republishCompilerPath();
  };

  /**
   * Starts the server over: a new JVM, a fresh resolution, fresh watchers.
   *
   * The manual escape hatch for everything automatic that can miss. The
   * `FileSystemWatcher` is unreliable on the SMB and NFS home directories lab
   * machines mount, so a rebuild can go unnoticed; a hung or crashed adapter
   * can have exhausted its restarts. A restart answers all of them, and costs
   * one JVM start - fine for a command a student runs by hand.
   */
  let restarting: Promise<void> = Promise.resolve();
  const restartServer = (): Promise<void> => {
    // Serialised: a javaPath change and a Reload can overlap, and stop/start on a
    // client that is still starting or stopping throws.
    restarting = restarting.then(async () => {
      checkJava();
      try {
        await client.stop();
      } catch (error) {
        outputChannel.appendLine(`Stopping the language server failed: ${error}`);
      }
      await client.start();
      republishCompilerPath();
    }).catch(error => outputChannel.appendLine(`Restarting the language server failed: ${error}`));
    return restarting;
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('microjava.reloadCompiler', restartServer),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('microjava.javaPath')) {
        void restartServer();
      } else if (event.affectsConfiguration('microjava.compilerPath')) {
        republishCompilerPath();
      }
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(republishCompilerPath),
    vscode.workspace.onDidGrantWorkspaceTrust(republishCompilerPath),
    vscode.window.onDidChangeActiveTextEditor(editor => {
      // Only a MicroJava file can change the answer - `resolveCompiler` ignores
      // the active document otherwise - and a null editor is the transient
      // state between two tabs.
      if (editor?.document.languageId === 'microjava') {
        republishIfCompilerMoved();
      }
    })
  );

  // Awaited, so activation is only reported complete once the server can
  // actually answer. Started fire-and-forget, `activate` returns while the
  // client is still coming up, and a `.mj` file that was already open when the
  // window did gets no diagnostics at all: the pull that VS Code makes on open
  // arrives before there is a provider to serve it, and nothing asks again
  // until the student types. Waiting here also makes `extension.isActive` mean
  // what a test reading it assumes it means.
  checkJava();
  await client.start();

  // The first pull for documents that were already open has, by then, been
  // answered by nobody. The server's handler for this notification asks the
  // client to pull again, which is the only way a late answer reaches a
  // pull-based client.
  republishCompilerPath();
}

export function deactivate(): Thenable<void> | undefined {
  stopActiveRun();
  if (!client) {
    return undefined;
  }
  return client.stop();
}
