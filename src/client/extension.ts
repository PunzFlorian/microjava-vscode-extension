import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import * as cp from 'child_process';

import { LanguageClient, LanguageClientOptions, ServerOptions, TransportKind } from 'vscode-languageclient/node';
import { MicroJavaCodeLensProvider } from './codeLens';
import { registerRun, runTierChanged, stopActiveRun } from './run';
import { javaExecutable, javaMajorVersion, MIN_JAVA } from './javaCommand';
import {
    compilerClasspath,
    compilerSearchWatchTargets,
    CompilerWatchTarget,
    compilerWatchKey,
    compilerWatchTargets,
    findCompiler,
    ResolvedCompiler,
} from './compilerPath';
import { joinEntries } from '../adapter/protocol';
import { milestoneLabel } from '../adapter/capabilities';
import { MilestoneNode, milestoneView } from './milestones';
import { TokenTree } from './tokenTree';
import { DerivationTree } from './derivationTree';
import { BytecodeDocuments } from './bytecodeDocument';
import {
    AdapterInitOptions,
    ANALYSED_NOTIFICATION,
    AnalysedNotification,
    BYTECODE_REQUEST,
    BytecodeResponse,
    COMPILER_CHANGED_NOTIFICATION,
    COMPILER_PATH_NOTIFICATION,
    CompilerPathNotification,
    DERIVATION_REQUEST,
    DerivationResponse,
    TIER_NOTIFICATION,
    TierState,
    TOKENS_REQUEST,
    TokensResponse,
} from '../shared/tier';

let client: LanguageClient;
let outputChannel: vscode.OutputChannel;
let tierStatus: vscode.StatusBarItem;
let tokenTree: TokenTree | undefined;
let derivationTree: DerivationTree | undefined;
let bytecodeDocuments: BytecodeDocuments | undefined;

/** The milestone panel; re-rendered from every tier notification. */
class MilestoneTree implements vscode.TreeDataProvider<MilestoneNode> {
    private nodes: MilestoneNode[] = [];
    private readonly changed = new vscode.EventEmitter<void>();
    readonly onDidChangeTreeData = this.changed.event;

    show(state: TierState): void {
        this.nodes = milestoneView(state);
        this.changed.fire();
    }

    getChildren(): MilestoneNode[] {
        return this.nodes;
    }

    getTreeItem(node: MilestoneNode): vscode.TreeItem {
        const item = new vscode.TreeItem(node.label);
        item.description = node.description;
        item.tooltip = node.tooltip;
        item.iconPath = new vscode.ThemeIcon(node.icon);
        if (node.command) {
            item.command = { title: node.label, ...node.command };
        }
        return item;
    }
}

const milestoneTree = new MilestoneTree();
/** Watchers on the currently resolved compiler; replaced only when what to watch changes. */
let compilerWatchers: vscode.Disposable[] = [];
/** `compilerWatchKey` of `compilerWatchers`, so an unchanged resolution keeps them (a swap can miss a rebuild). */
let compilerWatchersKey: string | undefined;
/** Last compiler path sent to the server; republishing is costly (class loader drop + re-probe). */
let publishedCompilerPath: string | null = null;

/**
 * Locates the compiler; first existing candidate wins, else returns what was searched.
 * Depends on the active editor (projects need not be workspace folders), so it reruns on editor change.
 */
function resolveCompiler(context: vscode.ExtensionContext): ResolvedCompiler {
    // Every candidate is code from the workspace that the JVM would run.
    if (!vscode.workspace.isTrusted) {
        return { searched: [] };
    }
    const configured = vscode.workspace.getConfiguration('microjava').get<string>('compilerPath');
    const workspaceRoots = vscode.workspace.workspaceFolders?.map((folder) => folder.uri.fsPath) ?? [];
    const active = vscode.window.activeTextEditor?.document;

    const lookup = findCompiler({
        configured,
        workspaceRoots,
        extensionPath: context.extensionPath,
        activeFile: active?.languageId === 'microjava' ? active.uri.fsPath : undefined,
        exists: (candidate) => fs.existsSync(candidate),
        readDirectory: (directory) => entriesOf(directory, 'directory'),
    });
    if ('searched' in lookup) {
        if (lookup.configuredMissing) {
            warnCompilerPathMissing(configured ?? '');
        }
        return { searched: lookup.searched };
    }
    const { found, candidates } = lookup;
    warnedCompilerPath = undefined; // a fixed setting broken again later warns again

    const entries = compilerClasspath({
        found,
        candidates,
        isDirectory,
        exists: (candidate) => fs.existsSync(candidate),
        listFiles: (directory) => entriesOf(directory, 'file'),
    });

    return { classpath: joinEntries(entries), entries, candidates };
}

/** The setting value last warned about, so resolving again on every editor switch does not repeat it. */
let warnedCompilerPath: string | undefined;

function warnCompilerPathMissing(configured: string): void {
    if (configured === warnedCompilerPath) {
        return;
    }
    warnedCompilerPath = configured;
    const problem =
        `microjava.compilerPath is set to "${configured}", but nothing is there,` +
        ' so only syntax is checked. Point it at MicroJava.jar or your class output, or clear it to search automatically.';
    outputChannel.appendLine(problem);
    void vscode.window.showWarningMessage(problem, 'Open Settings').then((choice) => {
        if (choice) {
            void vscode.commands.executeCommand('workbench.action.openSettings', 'microjava.compilerPath');
        }
    });
}

function isDirectory(candidate: string): boolean {
    try {
        return fs.statSync(candidate).isDirectory();
    } catch {
        return false;
    }
}

/** The files or subdirectories of a directory; none when it is absent or unreadable. */
function entriesOf(directory: string, want: 'file' | 'directory'): string[] {
    try {
        return fs
            .readdirSync(directory, { withFileTypes: true })
            .filter((entry) => (want === 'file' ? entry.isFile() : entry.isDirectory()))
            .map((entry) => entry.name);
    } catch {
        return [];
    }
}

/** Turns a resolution into the server notification and re-arms the watchers on it (single call site keeps them in sync). */
function compilerPathNotification(resolved: ResolvedCompiler, onSearchChanged: () => void): CompilerPathNotification {
    watchResolution(resolved, onSearchChanged);
    return 'classpath' in resolved
        ? { compilerPath: resolved.classpath }
        : { compilerPath: null, searched: resolved.searched };
}

/**
 * Watches the resolved compiler so a rebuild (e.g. in IntelliJ) reaches the server.
 * Deletes count too: removing `Tab.class` moves the milestone back. Coalescing and recycle live in `CompilerTier`.
 * Also watches every searched project root: `onSearchChanged` runs when an output appears or goes
 * (a first build, a `mvn clean`), which may change what resolves.
 */
function watchResolution(resolved: ResolvedCompiler, onSearchChanged: () => void): void {
    const entries = 'classpath' in resolved ? resolved.entries : [];
    const searched = 'classpath' in resolved ? resolved.candidates : resolved.searched;
    const key = compilerWatchKey(entries, searched, isDirectory);
    if (key === compilerWatchersKey) {
        return;
    }
    disposeCompilerWatchers();
    compilerWatchersKey = key;
    const watch = (target: CompilerWatchTarget, onEvent: () => void) => {
        const watcher = vscode.workspace.createFileSystemWatcher(
            new vscode.RelativePattern(vscode.Uri.file(target.base), target.pattern),
        );
        compilerWatchers.push(
            watcher,
            watcher.onDidCreate(onEvent),
            watcher.onDidChange(onEvent),
            watcher.onDidDelete(onEvent),
        );
    };
    compilerWatchTargets(entries, isDirectory).forEach((target) => watch(target, notifyCompilerChanged));
    compilerSearchWatchTargets(searched).forEach((target) => watch(target, onSearchChanged));
}

function disposeCompilerWatchers(): void {
    for (const watcher of compilerWatchers) {
        watcher.dispose();
    }
    compilerWatchers = [];
    compilerWatchersKey = undefined;
}

function notifyCompilerChanged(): void {
    if (!client) {
        return;
    }
    // Rejects only when the client is stopped; nothing to tell the user then.
    client
        .sendNotification(COMPILER_CHANGED_NOTIFICATION)
        .catch((error) => outputChannel.appendLine(`Could not tell the server about the rebuild: ${error}`));
}

/** The `java` everything is started with, read fresh so a changed setting applies. */
function java(): string {
    return javaExecutable(vscode.workspace.getConfiguration('microjava').get<string>('javaPath'));
}

/**
 * Warns when `java` is missing or too old (an old JDK otherwise fails deep in the adapter
 * with UnsupportedClassVersionError). Fire-and-forget: must not hold up activation.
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
        void vscode.window
            .showWarningMessage(`${problem} Set microjava.javaPath to a newer one.`, 'Open Settings')
            .then((choice) => {
                if (choice) {
                    void vscode.commands.executeCommand('workbench.action.openSettings', 'microjava.javaPath');
                }
            });
    });
}

/**
 * Status bar: which tier answers and which milestone the compiler is at, so a student
 * doesn't read syntax-only "no problems" as "correct" or a missing feature as broken.
 */
function showTier(state: TierState): void {
    runTierChanged(state);
    milestoneTree.show(state);
    // The row decides whether there are tokens or a tree at all, so a new one may change the answer.
    tokenTree?.refresh();
    derivationTree?.refresh();
    bytecodeDocuments?.refresh();
    const row = state.milestone ? milestoneLabel(state.milestone) : null;
    if (state.tier === 'compiler') {
        // Spinner makes a reload visible even when it changes nothing.
        const icon = state.reloading ? '$(sync~spin)' : '$(check)';
        tierStatus.text = row ? `${icon} MicroJava: ${row}` : `${icon} MicroJava: compiler`;
        const tooltip = [`Diagnostics come from the configured MicroJava compiler.\n\n\`${state.detail}\``];
        if (state.backfilled && state.backfilled.length > 0) {
            // Some answers come from the reference compiler, not the student's.
            tooltip.push(
                '**Some answers are not yours.** Your build output has no ' +
                    state.backfilled.map((name) => `\`${name}\``).join(', ') +
                    ', so the reference compiler behind it is answering for them.' +
                    " Errors that need those classes are the reference's, not your compiler's.",
            );
        }
        if (state.recovers === false) {
            tooltip.push(
                '**Only the first syntax error is shown.** Your parser has no error recovery yet,' +
                    ' so it stops at the first one; the rest of the file is not checked until it does.',
            );
        }
        if (state.unfinished && state.unfinished.length > 0) {
            tooltip.push(unfinishedNote(state.unfinished));
        }
        tierStatus.tooltip = new vscode.MarkdownString(tooltip.join('\n\n'));
        tierStatus.backgroundColor =
            state.backfilled && state.backfilled.length > 0
                ? new vscode.ThemeColor('statusBarItem.warningBackground')
                : undefined;
    } else {
        tierStatus.text = '$(alert) MicroJava: syntax only';
        tierStatus.tooltip = new vscode.MarkdownString(
            'No MicroJava compiler is available, so only **syntax** errors are reported -' +
                ' nothing semantic, and nothing type-related.\n\n' +
                (row ? `Your compiler is at **${row}**.\n\n` : '') +
                (state.unfinished && state.unfinished.length > 0 ? `${unfinishedNote(state.unfinished)}\n\n` : '') +
                `${state.detail}\n\nSet \`microjava.compilerPath\` to change that.`,
        );
        tierStatus.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    }
    tierStatus.show();
}

/** Names the classes still at the handout's stubs (informational, not a warning). */
function unfinishedNote(unfinished: readonly string[]): string {
    return (
        'Not started yet: ' +
        unfinished.map((name) => `\`${name.replace('ssw.mj.impl.', '')}\``).join(', ') +
        " - still the course skeleton's stubs, so the editor uses your compiler only up to the row shown."
    );
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
    outputChannel = vscode.window.createOutputChannel('MicroJava');
    tierStatus = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    tierStatus.command = 'microjava.showMilestones';
    context.subscriptions.push(
        outputChannel,
        tierStatus,
        vscode.window.registerTreeDataProvider('microjava.milestones', milestoneTree),
        // `<view id>.focus` is generated by VS Code for every contributed view.
        vscode.commands.registerCommand('microjava.showMilestones', () =>
            vscode.commands.executeCommand('microjava.milestones.focus'),
        ),
    );
    // Gates the view: it lives in the Explorer, which every workspace has.
    void vscode.commands.executeCommand('setContext', 'microjava.active', true);
    // Disposes whatever watcher set is current at shutdown.
    context.subscriptions.push({ dispose: disposeCompilerWatchers });

    context.subscriptions.push(
        ...registerRun({
            output: outputChannel,
            java,
            resolveCompiler: () => resolveCompiler(context),
        }),
    );

    context.subscriptions.push(
        vscode.languages.registerCodeLensProvider(
            { language: 'microjava', scheme: 'file' },
            new MicroJavaCodeLensProvider(),
        ),
    );

    const serverModule = path.join(context.extensionPath, 'out', 'server', 'server.js');

    const serverOptions: ServerOptions = {
        run: { module: serverModule, transport: TransportKind.ipc },
        debug: {
            module: serverModule,
            transport: TransportKind.ipc,
            options: { execArgv: ['--nolazy', '--inspect=6009'] },
        },
    };

    // Ships inside the .vsix, unlike the compiler jar - see .vscodeignore.
    const adapterJar = path.join(context.extensionPath, 'mjlsp', 'mjlsp.jar');
    // A function: re-read on every server (re)start so it picks up a fresh resolution.
    const initializationOptions = (): AdapterInitOptions => {
        const initial = compilerPathNotification(resolveCompiler(context), () => republishIfCompilerMoved());
        publishedCompilerPath = initial.compilerPath;
        return {
            adapterJar: fs.existsSync(adapterJar) ? adapterJar : null,
            javaPath: java(),
            ...initial,
        };
    };

    const clientOptions: LanguageClientOptions = {
        documentSelector: [{ scheme: 'file', language: 'microjava' }],
        initializationOptions,
    };

    client = new LanguageClient('microjavaLanguageServer', 'MicroJava Language Server', serverOptions, clientOptions);

    context.subscriptions.push(client.onNotification(TIER_NOTIFICATION, (state: TierState) => showTier(state)));
    tokenTree = new TokenTree((uri) => client.sendRequest<TokensResponse>(TOKENS_REQUEST, { uri }));
    context.subscriptions.push(tokenTree);
    derivationTree = new DerivationTree((uri) => client.sendRequest<DerivationResponse>(DERIVATION_REQUEST, { uri }));
    bytecodeDocuments = new BytecodeDocuments((uri) => client.sendRequest<BytecodeResponse>(BYTECODE_REQUEST, { uri }));
    context.subscriptions.push(
        derivationTree,
        bytecodeDocuments,
        client.onNotification(ANALYSED_NOTIFICATION, (notification: AnalysedNotification) => {
            derivationTree?.analysed(notification.uri);
            bytecodeDocuments?.analysed(notification.uri);
        }),
    );

    // Re-resolve and tell the server (which re-probes and re-pulls diagnostics).
    const republishCompilerPath = (resolved = resolveCompiler(context)) => {
        const notification = compilerPathNotification(resolved, () => republishIfCompilerMoved());
        publishedCompilerPath = notification.compilerPath;
        // Rejects only when the client is stopped or failed to start.
        client
            .sendNotification(COMPILER_PATH_NOTIFICATION, notification)
            .catch((error) => outputChannel.appendLine(`Could not tell the server about the compiler: ${error}`));
    };

    /**
     * Another active file can mean another project's compiler (resolution walks up from it).
     * Only republish when the answer changes; otherwise every tab switch would re-probe the JVM.
     */
    const republishIfCompilerMoved = () => {
        const resolved = resolveCompiler(context);
        const compilerPath = 'classpath' in resolved ? resolved.classpath : null;
        if (compilerPath !== publishedCompilerPath) {
            republishCompilerPath(resolved);
        } else {
            // Same compiler, but another file can mean other places searched (#35).
            watchResolution(resolved, () => republishIfCompilerMoved());
        }
    };

    /**
     * Restarts the server (new JVM, fresh resolution and watchers). Manual escape hatch for
     * watchers missing rebuilds on SMB/NFS homes, or an adapter that exhausted its restarts.
     */
    let restarting: Promise<void> = Promise.resolve();
    const restartServer = (): Promise<void> => {
        // Serialised: stop/start on a client that is still starting or stopping throws.
        restarting = restarting
            .then(async () => {
                checkJava();
                try {
                    await client.stop();
                } catch (error) {
                    outputChannel.appendLine(`Stopping the language server failed: ${error}`);
                }
                await client.start();
                disposeCompilerWatchers(); // re-arm even an unchanged set: the escape hatch for missed events
                republishCompilerPath();
            })
            .catch((error) => outputChannel.appendLine(`Restarting the language server failed: ${error}`));
        return restarting;
    };

    context.subscriptions.push(
        vscode.commands.registerCommand('microjava.reloadCompiler', restartServer),
        vscode.workspace.onDidChangeConfiguration((event) => {
            if (event.affectsConfiguration('microjava.javaPath')) {
                void restartServer();
            } else if (event.affectsConfiguration('microjava.compilerPath')) {
                republishCompilerPath();
            }
        }),
        vscode.workspace.onDidChangeWorkspaceFolders(() => republishCompilerPath()),
        vscode.workspace.onDidGrantWorkspaceTrust(() => republishCompilerPath()),
        vscode.window.onDidChangeActiveTextEditor((editor) => {
            // Only a MicroJava file can change the answer; null is the transient state between tabs.
            if (editor?.document.languageId === 'microjava') {
                republishIfCompilerMoved();
            }
        }),
    );

    // Awaited so activation completes only once the server can answer (tests rely on isActive).
    checkJava();
    await client.start();

    // Diagnostics pulls for already-open files went unanswered before start; this makes the server ask for a re-pull.
    republishCompilerPath();
}

export function deactivate(): Thenable<void> | undefined {
    stopActiveRun();
    if (!client) {
        return undefined;
    }
    return client.stop();
}
