/**
 * Keeps one `mjlsp` process per compiler alive, serialises requests to it, and
 * ends it when it stops behaving.
 *
 * `AdapterConnection` deliberately owns one process and nothing else. This is
 * the layer above it, and it exists because of three facts that are not
 * negotiable:
 *
 * - **One process per compiler.** javassist's `ClassPool.getDefault()` is a
 *   static singleton, so a second, different `ssw.mj.impl.Parser` in the same
 *   JVM silently inherits the first one's instrumented bytecode. Hosts are
 *   therefore keyed by compiler path, and reference-diff (Phase 4 D) gets two
 *   processes rather than one shared one.
 * - **A hung parse can only be ended from outside.** A student's parser can
 *   loop forever inside `parse()`, and Java cannot abort a thread that is not
 *   cooperating. The adapter's deadline is a *report*; the kill lives here.
 * - **Requests are serialised.** The adapter has one worker thread for the same
 *   reason: one class loader, one injected recorder, and a trace that can only
 *   be attributed to the parse that produced it.
 *
 * Deliberately free of `vscode` and of LSP vocabulary, like the rest of
 * `src/adapter/`, so the language server, a stdio server and an MCP skin can
 * all sit on it.
 */
import {
    AnalyzeParams,
    AnalyzeResult,
    DEADLINE_EXCEEDED,
    isProtocolCompatible,
    LogNotification,
    PROTOCOL_VERSION,
    ProbeResult,
    StatusNotification,
} from './protocol';
import { AdapterConnection, StartAdapterOptions } from './connection';
import { buildTraceTree } from './trace';

/** The part of `AdapterConnection` the supervisor uses, so tests can stand in. */
export interface AdapterHandle {
    readonly hasExited: boolean;
    readonly pid?: number;
    probe(deep?: boolean, deadlineMs?: number): Promise<ProbeResult>;
    analyze(params: AnalyzeParams): Promise<AnalyzeResult>;
    recycle(): Promise<void>;
    shutdown(timeoutMs?: number): Promise<void>;
    kill(): void;
}

export type StartAdapter = (options: StartAdapterOptions) => AdapterHandle;

/** Why a process was ended and replaced. */
export type RestartCause =
    /** It blew the hard deadline and was killed. */
    | 'timeout'
    /** It exited on its own, crash or otherwise. */
    | 'exit'
    /** It answered something this client cannot read. */
    | 'desync';

export interface SupervisorEvent {
    compilerPath: string;
    kind:
        | 'started'
        | 'stopped'
        | 'restarted'
        | 'recycled'
        | 'deadline-exceeded'
        | 'unavailable'
        | 'log'
        | 'stderr';
    detail: string;
}

export interface SupervisorOptions {
    /** Path to `mjlsp.jar`. */
    adapterJar: string;
    javaExecutable?: string;
    jvmArgs?: string[];
    /**
     * How long a request may take before the process is killed. The only
     * enforcement that exists - see the note about hung parses above.
     */
    requestTimeoutMs?: number;
    /**
     * The advisory deadline handed to the adapter, which reports rather than
     * enforces. Shorter than the hard one on purpose: the report is meant to
     * arrive while the request is still alive, so a caller can say "still
     * compiling" instead of waiting in silence.
     */
    softDeadlineMs?: number;
    /** Restarts allowed inside `restartWindowMs` before a host gives up. */
    maxRestarts?: number;
    restartWindowMs?: number;
    onEvent?: (event: SupervisorEvent) => void;
    /** Seam for tests. Defaults to spawning a real JVM. */
    startAdapter?: StartAdapter;
}

const DEFAULTS = {
    requestTimeoutMs: 5000,
    softDeadlineMs: 2000,
    maxRestarts: 3,
    restartWindowMs: 60_000,
};

/** The options with every default filled in, which is what a host is given. */
interface HostOptions {
    adapterJar: string;
    javaExecutable?: string;
    jvmArgs?: string[];
    requestTimeoutMs: number;
    softDeadlineMs: number;
    maxRestarts: number;
    restartWindowMs: number;
    onEvent?: (event: SupervisorEvent) => void;
    startAdapter: StartAdapter;
}

/** The request outlived the hard deadline and its process was killed. */
export class AdapterTimeoutError extends Error {
    constructor(readonly method: string, readonly timeoutMs: number, readonly compilerPath: string) {
        super(
            `${method} did not answer within ${timeoutMs} ms and the adapter for ${compilerPath}` +
            ' was killed. A parse that never returns cannot be cancelled from inside the JVM.',
        );
        this.name = 'AdapterTimeoutError';
    }
}

/** The adapter answered something this client cannot read. */
export class AdapterDesyncError extends Error {
    constructor(readonly method: string, detail: string) {
        super(`${method} answered something unreadable: ${detail}`);
        this.name = 'AdapterDesyncError';
    }
}

/**
 * This compiler is not usable, and retrying will not change that.
 *
 * Either it failed too often too quickly, or it speaks a protocol version this
 * client does not - which no number of restarts fixes.
 */
export class AdapterUnavailableError extends Error {
    constructor(readonly compilerPath: string, readonly reason: string) {
        super(`the adapter for ${compilerPath} is unavailable: ${reason}`);
        this.name = 'AdapterUnavailableError';
    }
}

/** The process died while this request was in flight. */
export class AdapterExitError extends Error {
    constructor(readonly method: string, detail: string) {
        super(`the adapter exited while answering ${method}: ${detail}`);
        this.name = 'AdapterExitError';
    }
}

type JobKind = 'handshake' | 'probe' | 'analyze' | 'recycle';

interface Job {
    kind: JobKind;
    method: string;
    run(handle: AdapterHandle): Promise<unknown>;
    resolve(value: unknown): void;
    reject(error: Error): void;
}

export class AdapterSupervisor {
    private readonly hosts = new Map<string, CompilerHost>();
    private readonly options: HostOptions;

    constructor(options: SupervisorOptions) {
        this.options = { ...DEFAULTS, startAdapter: AdapterConnection.start, ...options };
        if (this.options.softDeadlineMs >= this.options.requestTimeoutMs) {
            // Otherwise the report never arrives before the kill, which is the
            // one thing it is for.
            throw new Error(
                `softDeadlineMs (${this.options.softDeadlineMs}) must be below` +
                ` requestTimeoutMs (${this.options.requestTimeoutMs}), or the adapter's` +
                ' report always loses the race against the kill',
            );
        }
    }

    /** Describes a compiler, starting its process if it is not up yet. */
    probe(compilerPath: string, deep = false): Promise<ProbeResult> {
        return this.host(compilerPath).probe(deep);
    }

    analyze(compilerPath: string, params: AnalyzeParams): Promise<AnalyzeResult> {
        return this.host(compilerPath).analyze(params);
    }

    /**
     * Drops the compiler's class loader, so the next analysis picks up a
     * recompile - the student rebuilding their compiler while the editor stays
     * open.
     */
    recycle(compilerPath: string, reason = 'requested'): Promise<void> {
        return this.host(compilerPath).recycle(reason);
    }

    /** Whether a compiler has given up, and why. */
    unavailableReason(compilerPath: string): string | null {
        return this.hosts.get(compilerPath)?.unavailable ?? null;
    }

    /**
     * Forgets a host's failure history so it will be started again.
     *
     * For the case where the reason it kept failing has been addressed - the
     * student fixed their parser, or pointed the setting somewhere else.
     */
    clearFailures(compilerPath: string): void {
        this.hosts.get(compilerPath)?.clearFailures();
    }

    /** How many processes are currently up. */
    get runningCount(): number {
        let running = 0;
        for (const host of this.hosts.values()) {
            if (host.isRunning) {
                running++;
            }
        }
        return running;
    }

    async dispose(): Promise<void> {
        const hosts = [...this.hosts.values()];
        this.hosts.clear();
        await Promise.all(hosts.map((host) => host.dispose()));
    }

    private host(compilerPath: string): CompilerHost {
        let host = this.hosts.get(compilerPath);
        if (!host) {
            host = new CompilerHost(compilerPath, this.options);
            this.hosts.set(compilerPath, host);
        }
        return host;
    }
}

/**
 * One compiler, one process, one queue.
 *
 * The queue is plain FIFO. Coalescing superseded edits is not done here: the
 * language server already debounces and cancels on its side (Phase 0 adopted
 * pull diagnostics), and a queue that silently drops requests is the wrong
 * thing to hand an MCP client.
 */
class CompilerHost {
    private handle: AdapterHandle | undefined;
    private readonly queue: Job[] = [];
    private inFlight: Job | undefined;
    private timer: NodeJS.Timeout | undefined;
    /** Set while we are the ones ending the process, so its exit is expected. */
    private ending = false;
    /**
     * Which process the callbacks below are allowed to speak for.
     *
     * A killed JVM's `exit` arrives a tick or more after the kill, and by then
     * the replacement has already been started - so `ending` alone cannot tell
     * the two apart, and the late exit was read as a fresh crash: it charged a
     * second failure, dropped the *replacement* from `handle` without killing
     * it, and started a third process. Every hard deadline therefore cost two
     * of the restart budget and leaked one JVM. Stamping each process and
     * ignoring anything a superseded one says is what actually separates them.
     */
    private generation = 0;
    /** Queued ahead of the next request, after a parse that left damage. */
    private recycleBeforeNext: string | undefined;
    private failureTimes: number[] = [];
    private givenUp: string | undefined;

    constructor(
        private readonly compilerPath: string,
        private readonly options: HostOptions,
    ) { }

    get isRunning(): boolean {
        return this.handle !== undefined && !this.handle.hasExited;
    }

    get unavailable(): string | undefined {
        return this.givenUp;
    }

    clearFailures(): void {
        this.failureTimes = [];
        this.givenUp = undefined;
    }

    probe(deep: boolean): Promise<ProbeResult> {
        return this.enqueue<ProbeResult>({
            kind: 'probe',
            method: 'mj/probe',
            run: (handle) => handle.probe(deep, this.options.softDeadlineMs),
        });
    }

    analyze(params: AnalyzeParams): Promise<AnalyzeResult> {
        return this.enqueue<AnalyzeResult>({
            kind: 'analyze',
            method: 'mj/analyze',
            run: (handle) => handle.analyze({ ...params, deadlineMs: this.options.softDeadlineMs }),
        });
    }

    recycle(reason: string): Promise<void> {
        return this.enqueue<void>({
            kind: 'recycle',
            method: 'mj/recycle',
            run: (handle) => handle.recycle(),
        }).then(() => {
            this.emit('recycled', `dropped the class loader: ${reason}`);
        });
    }

    async dispose(): Promise<void> {
        this.ending = true;
        this.clearTimer();
        this.drain((job) => new AdapterExitError(job.method, 'the supervisor was disposed'));
        this.inFlight?.reject(new AdapterExitError(this.inFlight.method, 'the supervisor was disposed'));
        this.inFlight = undefined;
        const handle = this.handle;
        this.handle = undefined;
        if (handle) {
            await handle.shutdown();
            this.emit('stopped', 'shut down');
        }
    }

    // ------------------------------------------------------------------ queue

    private enqueue<T>(job: Omit<Job, 'resolve' | 'reject'>): Promise<T> {
        if (this.givenUp) {
            return Promise.reject(new AdapterUnavailableError(this.compilerPath, this.givenUp));
        }
        return new Promise<T>((resolve, reject) => {
            this.queue.push({
                ...job,
                resolve: (value) => resolve(value as T),
                reject,
            });
            // pumpNext, not pump: a recycle owed from the previous parse has to
            // go in front of this request, and the previous parse finished with
            // an empty queue - so this is where the debt is settled.
            this.pumpNext();
        });
    }

    private pump(): void {
        if (this.inFlight || this.queue.length === 0) {
            return;
        }
        if (this.givenUp) {
            const reason = this.givenUp;
            this.drain(() => new AdapterUnavailableError(this.compilerPath, reason));
            return;
        }

        const handle = this.ensureHandle();
        if (!handle) {
            return; // ensureHandle gave up and drained the queue
        }

        const job = this.queue.shift() as Job;
        this.inFlight = job;

        let settled = false;
        this.timer = setTimeout(() => {
            if (settled) {
                return;
            }
            settled = true;
            this.onTimeout(job);
        }, this.options.requestTimeoutMs);

        job.run(handle).then(
            (value) => {
                if (settled) {
                    return; // the process was already killed for being late
                }
                settled = true;
                this.onAnswer(job, value);
            },
            (error: unknown) => {
                if (settled) {
                    return;
                }
                settled = true;
                this.onFailure(job, error);
            },
        );
    }

    /**
     * The process, started if needed, with a version handshake ahead of the
     * first request on it.
     *
     * The handshake is a queued job rather than an awaited call in here so that
     * starting stays synchronous and the queue keeps its order: it is put in
     * front of whatever is waiting, and everything else runs behind it.
     */
    private ensureHandle(): AdapterHandle | undefined {
        if (this.handle && !this.handle.hasExited) {
            return this.handle;
        }
        if (this.handle?.hasExited) {
            this.handle = undefined;
        }

        this.ending = false;
        const generation = ++this.generation;
        try {
            this.handle = this.options.startAdapter({
                adapterJar: this.options.adapterJar,
                compilerPath: this.compilerPath,
                javaExecutable: this.options.javaExecutable,
                jvmArgs: this.options.jvmArgs,
                onLog: (notification: LogNotification) => {
                    if (generation === this.generation) {
                        this.emit('log', `${notification.level}: ${notification.message}`);
                    }
                },
                onStatus: (notification: StatusNotification) => {
                    if (generation === this.generation) {
                        this.onStatus(notification);
                    }
                },
                onStderr: (chunk: string) => {
                    if (generation === this.generation) {
                        this.emit('stderr', chunk.trimEnd());
                    }
                },
                onExit: (code, signal) => this.onExit(generation, code, signal),
                onSpawnError: (error) => this.onSpawnError(generation, error),
            });
        } catch (error) {
            // A `java` that cannot be spawned arrives here rather than as a
            // failed request, and no restart will conjure a JVM.
            const detail = error instanceof Error ? error.message : String(error);
            this.giveUp(`the adapter process could not be started: ${detail}`);
            return undefined;
        }

        this.emit('started', `pid ${describePid(this.handle)}`);
        this.queue.unshift(this.handshakeJob());
        // The class loader is per process, so anything owed from the previous
        // one is void.
        this.recycleBeforeNext = undefined;
        return this.handle;
    }

    /**
     * Refuses a compiler whose adapter speaks a different wire format.
     *
     * Deliberately fatal for this host rather than a restart: a version
     * mismatch is a stale `mjlsp.jar` or a stale extension, and restarting
     * reproduces it exactly. Restarts are for the transient failures.
     */
    private handshakeJob(): Job {
        return {
            kind: 'handshake',
            method: 'mj/probe',
            run: (handle) => handle.probe(false),
            resolve: (value) => {
                const probe = value as ProbeResult;
                if (!isProtocolCompatible(probe)) {
                    this.giveUp(
                        `it speaks protocol ${probe.adapter.protocol}, this client speaks` +
                        ` ${PROTOCOL_VERSION}. Rebuild mjlsp.jar (npm run build:java).`,
                    );
                    this.kill();
                }
            },
            reject: () => {
                // Whatever went wrong is reported by the failure path that
                // rejected it; the handshake itself has no caller waiting.
            },
        };
    }

    private onAnswer(job: Job, value: unknown): void {
        this.clearTimer();
        this.inFlight = undefined;

        const desync = this.readabilityOf(job, value);
        if (desync) {
            job.reject(desync);
            this.restart('desync', desync.message);
            return;
        }

        if (job.kind === 'analyze') {
            this.noteTraceHealth(value as AnalyzeResult);
        }
        job.resolve(value);
        this.pumpNext();
    }

    private onFailure(job: Job, error: unknown): void {
        this.clearTimer();
        this.inFlight = undefined;

        // A `-32803` out of the compiler is an answer, not a broken process:
        // the adapter caught a Throwable and stayed up on purpose.
        job.reject(error instanceof Error ? error : new Error(String(error)));
        this.pumpNext();
    }

    /**
     * The hard deadline: kill the process and replace it.
     *
     * The request is not retried. If the source is what sent the parser into a
     * loop, retrying hangs again - and this is the path a student's broken
     * parser takes, so it has to be cheap and quiet rather than clever.
     */
    private onTimeout(job: Job): void {
        this.inFlight = undefined;
        this.emit('deadline-exceeded', `${job.method} passed ${this.options.requestTimeoutMs} ms; killing`);
        job.reject(new AdapterTimeoutError(job.method, this.options.requestTimeoutMs, this.compilerPath));
        this.restart('timeout', `${job.method} did not answer in ${this.options.requestTimeoutMs} ms`);
    }

    /**
     * A soft deadline report from the adapter.
     *
     * Passed on and nothing more. The adapter cannot stop the task, and the
     * hard timer above is already running - acting on this too would kill twice
     * on two different clocks.
     */
    private onStatus(notification: StatusNotification): void {
        if (notification.state !== DEADLINE_EXCEEDED) {
            return;
        }
        this.emit(
            'deadline-exceeded',
            notification.detail ?? `${notification.method ?? 'a request'} passed its soft deadline`,
        );
    }

    /**
     * `java` could not be started at all. Not a restart: the next spawn finds
     * the same missing executable, and spending the restart budget on it only
     * delays the fallback by a hard deadline per attempt.
     */
    private onSpawnError(generation: number, error: Error): void {
        if (generation !== this.generation) {
            return;
        }
        this.clearTimer();
        const job = this.inFlight;
        this.inFlight = undefined;
        this.handle = undefined;
        const reason = `could not start ${this.options.javaExecutable ?? 'java'}: ${error.message}`;
        job?.reject(new AdapterUnavailableError(this.compilerPath, reason));
        this.giveUp(reason);
    }

    private onExit(generation: number, code: number | null, signal: NodeJS.Signals | null): void {
        const detail = signal ? `killed by ${signal}` : `exited with code ${code}`;
        if (generation !== this.generation) {
            return; // a process we have already replaced, reporting its own death
        }
        if (this.ending) {
            return; // we asked for this
        }
        this.clearTimer();
        const job = this.inFlight;
        this.inFlight = undefined;
        // Disposes the connection; its pending request would otherwise never settle.
        this.handle?.kill();
        this.handle = undefined;
        if (job) {
            job.reject(new AdapterExitError(job.method, detail));
        }
        // Code 0 is counted too: an adapter nobody asked to stop should not
        // have stopped, and a clean exit at the wrong moment is still a
        // process that has to be replaced.
        this.restart('exit', detail);
    }

    /**
     * An unbalanced trace means a rule method threw on the way out.
     *
     * javassist's `insertAfter` is not `asFinally`, so an escaping exception
     * skips the rule's `exit` entry. The reference parser recovers rather than
     * throwing and has never produced one, but a student's parser can - and
     * whatever threw left the compiler's own state mid-flight, with `Tab`
     * parked inside a scope it never closed. So the *result in hand is kept*
     * (it is the evidence, and the join tolerates the gaps), and the class
     * loader is dropped before the next parse, which is the one that would
     * otherwise inherit the mess.
     */
    private noteTraceHealth(result: AnalyzeResult): void {
        // A parser that panicked unwound through its rules too, but by design:
        // the handout keeps `Tab` and `Code` per `Parser` instance and its
        // statics are constants, so the next parse starts clean. Recycling
        // here would reload and re-instrument the compiler on every keystroke
        // of every student before the error-recovery exercise.
        if (result.panicked) {
            return;
        }
        const tree = buildTraceTree(result.trace);
        if (tree.balanced) {
            return;
        }
        const damage = [
            tree.unclosed.length ? `${tree.unclosed.length} unclosed` : '',
            tree.unmatched.length ? `${tree.unmatched.length} unmatched exits` : '',
            tree.dangling.length ? `${tree.dangling.length} dangling links` : '',
        ].filter(Boolean).join(', ');
        this.recycleBeforeNext = `${result.path} produced an unbalanced trace (${damage})`;
    }

    /** Anything the adapter answered that this client cannot read. */
    private readabilityOf(job: Job, value: unknown): AdapterDesyncError | undefined {
        if (job.kind === 'analyze') {
            const result = value as AnalyzeResult | null;
            if (!result || !Array.isArray(result.trace) || !Array.isArray(result.errors)) {
                return new AdapterDesyncError(job.method, 'the analysis had no trace or no error list');
            }
            return undefined;
        }
        if (job.kind === 'probe' || job.kind === 'handshake') {
            const probe = value as ProbeResult | null;
            if (!probe?.adapter || typeof probe.adapter.protocol !== 'number') {
                return new AdapterDesyncError(job.method, 'the probe named no protocol version');
            }
        }
        return undefined;
    }

    private pumpNext(): void {
        const reason = this.recycleBeforeNext;
        if (reason && this.queue.length > 0) {
            this.recycleBeforeNext = undefined;
            this.emit('recycled', `dropping the class loader: ${reason}`);
            this.queue.unshift({
                kind: 'recycle',
                method: 'mj/recycle',
                run: (handle) => handle.recycle(),
                resolve: () => { /* nobody asked; this is hygiene */ },
                reject: () => {
                    // A recycle that fails is not worth failing a caller's
                    // request over - the next real answer will show whether
                    // the process is still usable.
                },
            });
        }
        this.pump();
    }

    private restart(cause: RestartCause, detail: string): void {
        this.kill();

        const now = Date.now();
        this.failureTimes = this.failureTimes.filter((at) => now - at < this.options.restartWindowMs);
        this.failureTimes.push(now);
        if (this.failureTimes.length > this.options.maxRestarts) {
            this.giveUp(
                `${this.failureTimes.length} failures within ${this.options.restartWindowMs} ms,` +
                ` the last one ${cause}: ${detail}`,
            );
            return;
        }

        this.emit('restarted', `${cause}: ${detail}`);
        // The next request starts a fresh process. Nothing is started eagerly:
        // a compiler nobody is asking about does not need a JVM.
        this.pump();
    }

    private kill(): void {
        this.clearTimer();
        this.ending = true;
        this.handle?.kill();
        this.handle = undefined;
    }

    private giveUp(reason: string): void {
        this.givenUp = reason;
        this.emit('unavailable', reason);
        this.drain(() => new AdapterUnavailableError(this.compilerPath, reason));
    }

    private drain(reason: (job: Job) => Error): void {
        const waiting = this.queue.splice(0);
        for (const job of waiting) {
            job.reject(reason(job));
        }
    }

    private clearTimer(): void {
        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = undefined;
        }
    }

    private emit(kind: SupervisorEvent['kind'], detail: string): void {
        this.options.onEvent?.({ compilerPath: this.compilerPath, kind, detail });
    }
}

function describePid(handle: AdapterHandle): string {
    const pid = (handle as { pid?: number }).pid;
    return pid === undefined ? 'unknown' : String(pid);
}
