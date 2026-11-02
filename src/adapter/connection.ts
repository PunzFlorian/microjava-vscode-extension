import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
    createMessageConnection,
    MessageConnection,
    StreamMessageReader,
    StreamMessageWriter,
} from 'vscode-jsonrpc/node';

import {
    AdapterMethod,
    AdapterNotification,
    AnalyzeParams,
    AnalyzeResult,
    joinEntries,
    LogNotification,
    ProbeParams,
    ProbeResult,
    ScanParams,
    ScanResult,
    splitEntries,
    StatusNotification,
} from './protocol';

/**
 * One `mjlsp` process serving one compiler; restarts and deadlines live in the supervisor.
 * See docs/ARCHITECTURE.md "Adapter process model" for why one JVM per compiler.
 */
export interface StartAdapterOptions {
    /** Path to mjlsp.jar. */
    adapterJar: string;
    /** The MicroJava compiler: a jar, or a directory of classes. */
    compilerPath: string;
    /** Defaults to `java` on PATH. */
    javaExecutable?: string;
    onLog?: (notification: LogNotification) => void;
    onStatus?: (notification: StatusNotification) => void;
    /** JVM stderr; stdout is the transport, so crashes surface here. */
    onStderr?: (chunk: string) => void;
    onExit?: (code: number | null, signal: NodeJS.Signals | null) => void;
    /** `java` missing or not executable. Node may never send `exit` for it, so it would look like a hang. */
    onSpawnError?: (error: Error) => void;
}

export class AdapterConnection {
    private readonly child: cp.ChildProcessWithoutNullStreams;
    private readonly connection: MessageConnection;
    private exited = false;

    private constructor(
        child: cp.ChildProcessWithoutNullStreams,
        connection: MessageConnection,
        readonly workingDirectory: string,
    ) {
        this.child = child;
        this.connection = connection;
    }

    static start(options: StartAdapterOptions): AdapterConnection {
        // `compilerPath` is itself a classpath; adapter first, then its entries in order.
        // Absolute, because the JVM runs in `scratch`, not here.
        const compilerPath = joinEntries(splitEntries(options.compilerPath).map(entry => path.resolve(entry)));
        const classpath = joinEntries([path.resolve(options.adapterJar), compilerPath]);
        const args = [
            '-cp',
            classpath,
            'mjlsp.Main',
            '--compiler',
            compilerPath,
        ];

        // `TracingClassLoader` writes instrumented `ssw/mj/...class` files into the cwd
        // (javassist `debugWriteFile()`); keep them out of the student's workspace.
        const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mjlsp-'));
        const removeScratch = () => {
            try {
                fs.rmSync(scratch, { recursive: true, force: true });
            } catch {
                // Best effort (a file still locked on Windows): a throw here would skip onExit.
            }
        };

        let child: cp.ChildProcessWithoutNullStreams;
        try {
            child = cp.spawn(options.javaExecutable ?? 'java', args, {
                cwd: scratch,
                stdio: ['pipe', 'pipe', 'pipe'],
                windowsHide: true,
            }) as cp.ChildProcessWithoutNullStreams;
        } catch (error) {
            removeScratch();
            throw error;
        }

        const connection = createMessageConnection(
            new StreamMessageReader(child.stdout),
            new StreamMessageWriter(child.stdin),
        );

        const adapter = new AdapterConnection(child, connection, scratch);

        if (options.onLog) {
            connection.onNotification(AdapterNotification.log, options.onLog);
        }
        if (options.onStatus) {
            connection.onNotification(AdapterNotification.status, options.onStatus);
        }
        if (options.onStderr) {
            child.stderr.setEncoding('utf8');
            child.stderr.on('data', options.onStderr);
        }
        child.on('exit', (code, signal) => {
            adapter.exited = true;
            removeScratch();
            options.onExit?.(code, signal);
        });
        child.on('error', (error) => {
            adapter.exited = true;
            removeScratch();
            options.onStderr?.(`failed to start ${options.javaExecutable ?? 'java'}: ${error.message}\n`);
            // `error` also fires for a failed kill or write; only a pid-less child failed to start.
            if (child.pid === undefined) {
                options.onSpawnError?.(error);
            }
        });

        connection.listen();
        return adapter;
    }

    get pid(): number | undefined {
        return this.child.pid;
    }

    get hasExited(): boolean {
        return this.exited;
    }

    request<T>(method: string, params?: unknown): Promise<T> {
        return this.connection.sendRequest<T>(method, params ?? {});
    }

    /** Describes the adapter and its compiler; `deep` also parses a fixture (see `ProbeParams.deep`). */
    probe(deep = false, deadlineMs?: number): Promise<ProbeResult> {
        const params: ProbeParams = deadlineMs === undefined ? { deep } : { deep, deadlineMs };
        return this.request<ProbeResult>(AdapterMethod.probe, params);
    }

    analyze(params: AnalyzeParams): Promise<AnalyzeResult> {
        return this.request<AnalyzeResult>(AdapterMethod.analyze, params);
    }

    scan(params: ScanParams): Promise<ScanResult> {
        return this.request<ScanResult>(AdapterMethod.scan, params);
    }

    /** Drops the compiler's class loader so the next analysis picks up a recompile. */
    recycle(): Promise<void> {
        return this.request<void>(AdapterMethod.recycle);
    }

    /** Asks the adapter to stop, then kills it if it did not (a hung parse cannot be stopped from inside). */
    async shutdown(timeoutMs = 2000): Promise<void> {
        if (this.exited) {
            this.connection.dispose();
            return;
        }
        // The reply may never come (a stuck read loop, or a process that died with the request
        // open: the connection does not reject pending requests on close), so the timeout runs
        // from the start, not after the answer. Either way, kill below.
        const exited = this.waitForExit(timeoutMs);
        await Promise.race([this.connection.sendRequest(AdapterMethod.shutdown).catch(() => undefined), exited]);
        const stopped = await exited;
        if (!stopped) {
            this.child.kill('SIGKILL');
            await this.waitForExit(timeoutMs);
        }
        this.connection.dispose();
    }

    kill(): void {
        this.connection.dispose();
        this.child.kill('SIGKILL');
    }

    private waitForExit(timeoutMs: number): Promise<boolean> {
        if (this.exited) {
            return Promise.resolve(true);
        }
        return new Promise((resolve) => {
            const timer = setTimeout(() => {
                this.child.removeListener('exit', onExit);
                resolve(false);
            }, timeoutMs);
            const onExit = () => {
                clearTimeout(timer);
                resolve(true);
            };
            this.child.once('exit', onExit);
        });
    }
}
