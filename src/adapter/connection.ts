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
    LogNotification,
    ProbeParams,
    ProbeResult,
    StatusNotification,
} from './protocol';

/**
 * One `mjlsp` process, serving one MicroJava compiler.
 *
 * One process per compiler is a constraint, not a simplification: javassist's
 * `ClassPool.getDefault()` is a static singleton and the institute's
 * TracingClassLoader instruments a class only while it is unfrozen, so a
 * second, different `ssw.mj.impl.Parser` in the same JVM silently inherits the
 * first one's instrumented bytecode.
 *
 * This class owns exactly one process and nothing more. Keying processes by
 * compiler, restarting them, and enforcing per-request deadlines belong to the
 * supervisor above it.
 */
export interface StartAdapterOptions {
    /** Path to mjlsp.jar. */
    adapterJar: string;
    /** The MicroJava compiler: a jar, or a directory of classes. */
    compilerPath: string;
    /** Defaults to `java` on PATH. */
    javaExecutable?: string;
    /** Extra JVM arguments, before the classpath. */
    jvmArgs?: string[];
    onLog?: (notification: LogNotification) => void;
    onStatus?: (notification: StatusNotification) => void;
    /**
     * Anything the JVM writes to stderr. The adapter keeps stdout clean for
     * the transport, so crashes and framing complaints surface here.
     */
    onStderr?: (chunk: string) => void;
    onExit?: (code: number | null, signal: NodeJS.Signals | null) => void;
    /**
     * The process never started - `java` missing or not executable. Reported
     * on its own because Node does not throw for it, and may never send
     * `exit` either: without this, a missing `java` looks like a JVM that
     * hangs on its handshake.
     */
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
        // `compilerPath` is itself a classpath - a student's own compiler is a
        // directory of class files that only runs with the reference jar
        // behind it - so this concatenation puts the adapter first and the
        // compiler's own entries after it, in the order they were resolved.
        //
        // Every entry is made absolute here because the JVM does not run where
        // this process does - see `scratch` below.
        const compilerPath = options.compilerPath.split(path.delimiter)
            .map(entry => entry === '' ? entry : path.resolve(entry))
            .join(path.delimiter);
        const classpath = [path.resolve(options.adapterJar), compilerPath].join(path.delimiter);
        const args = [
            ...(options.jvmArgs ?? []),
            '-cp',
            classpath,
            'mjlsp.Main',
            '--compiler',
            compilerPath,
        ];

        // The course handout's `TracingClassLoader` calls javassist's
        // `debugWriteFile()` on every class it instruments, which writes
        // `ssw/mj/...class` into the JVM's working directory. Inherited, that
        // is the language server's - the student's workspace folder - so each
        // JVM gets a directory of its own, removed when it exits.
        const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mjlsp-'));
        const removeScratch = () => fs.rmSync(scratch, { recursive: true, force: true });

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
        // A missing `java` arrives here rather than as a failed request, so it
        // has to be reported even when nobody asked for stderr.
        child.on('error', (error) => {
            adapter.exited = true;
            removeScratch();
            options.onStderr?.(`failed to start ${options.javaExecutable ?? 'java'}: ${error.message}\n`);
            // `error` also fires for a failed kill or write; only a child that
            // never got a pid failed to start.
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

    /**
     * Describes the adapter and its compiler.
     *
     * A deep probe additionally loads the parser and parses a fixture, which
     * fills in the two tracing checks - and is not side-effect free: the
     * parser ends up instrumented and frozen in the compiler's shared
     * ClassPool. That is what this process exists for, but it is why the
     * shallow probe is the default.
     */
    probe(deep = false, deadlineMs?: number): Promise<ProbeResult> {
        const params: ProbeParams = deadlineMs === undefined ? { deep } : { deep, deadlineMs };
        return this.request<ProbeResult>(AdapterMethod.probe, params);
    }

    analyze(params: AnalyzeParams): Promise<AnalyzeResult> {
        return this.request<AnalyzeResult>(AdapterMethod.analyze, params);
    }

    /**
     * Drops the compiler's class loader so the next analysis picks up a
     * recompile - a student rebuilding their compiler in their IDE while the
     * editor stays open.
     */
    recycle(): Promise<void> {
        return this.request<void>(AdapterMethod.recycle);
    }

    /**
     * Asks the adapter to stop, then makes sure it did.
     *
     * A student's parser can loop forever inside `parse()`, and Java has no
     * way to abort a thread that is not cooperating - so a hung adapter can
     * only ever be ended by killing the process. That is why this waits and
     * then kills rather than trusting the request.
     */
    async shutdown(timeoutMs = 2000): Promise<void> {
        if (this.exited) {
            this.connection.dispose();
            return;
        }
        try {
            await this.connection.sendRequest(AdapterMethod.shutdown);
        } catch {
            // Already gone, or never answered. Either way, kill below.
        }
        const stopped = await this.waitForExit(timeoutMs);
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
