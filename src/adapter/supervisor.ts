/**
 * Keeps one `mjlsp` process per compiler alive, serialises requests to it, and
 * kills it on a hard deadline. See docs/ARCHITECTURE.md "Adapter process model".
 */
import {
    AnalyzeParams,
    AnalyzeResult,
    DEADLINE_EXCEEDED,
    isProtocolCompatible,
    LogNotification,
    PROTOCOL_VERSION,
    ProbeResult,
    ScanParams,
    ScanResult,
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
    scan(params: ScanParams): Promise<ScanResult>;
    recycle(): Promise<void>;
    shutdown(timeoutMs?: number): Promise<void>;
    kill(): void;
}

export type StartAdapter = (options: StartAdapterOptions) => AdapterHandle;

/** Why a process was ended and replaced. */
type RestartCause =
    /** It blew the hard deadline and was killed. */
    | 'timeout'
    /** It exited on its own, crash or otherwise. */
    | 'exit'
    /** It answered something this client cannot read. */
    | 'desync';

export interface SupervisorEvent {
    compilerPath: string;
    kind: 'started' | 'stopped' | 'restarted' | 'recycled' | 'deadline-exceeded' | 'unavailable' | 'log' | 'stderr';
    detail: string;
}

interface SupervisorOptions {
    /** Path to `mjlsp.jar`. */
    adapterJar: string;
    javaExecutable?: string;
    /** Hard deadline: the process is killed after this. */
    requestTimeoutMs?: number;
    /**
     * The hard deadline for the handshake and the probe instead. They run right after a cold
     * JVM start, which on a slow lab machine (classes over NFS) can take longer than an analysis.
     */
    probeTimeoutMs?: number;
    /** Advisory deadline the adapter reports on; must be shorter so "still compiling" arrives before the kill. */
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
    probeTimeoutMs: 20_000,
    softDeadlineMs: 2000,
    maxRestarts: 3,
    restartWindowMs: 60_000,
};

type HostOptions = SupervisorOptions & typeof DEFAULTS & { startAdapter: StartAdapter };

/** The request outlived the hard deadline and its process was killed. */
export class AdapterTimeoutError extends Error {
    constructor(
        readonly method: string,
        readonly timeoutMs: number,
        readonly compilerPath: string,
    ) {
        super(
            `${method} did not answer within ${timeoutMs} ms and the adapter for ${compilerPath}` +
                ' was killed. A parse that never returns cannot be cancelled from inside the JVM.',
        );
        this.name = 'AdapterTimeoutError';
    }
}

/** The adapter answered something this client cannot read. */
export class AdapterDesyncError extends Error {
    constructor(
        readonly method: string,
        detail: string,
    ) {
        super(`${method} answered something unreadable: ${detail}`);
        this.name = 'AdapterDesyncError';
    }
}

/** This compiler is not usable (restart budget spent, or protocol mismatch) and retrying will not help. */
export class AdapterUnavailableError extends Error {
    constructor(
        readonly compilerPath: string,
        readonly reason: string,
    ) {
        super(`the adapter for ${compilerPath} is unavailable: ${reason}`);
        this.name = 'AdapterUnavailableError';
    }
}

/** The caller stopped wanting this request before it reached the adapter; it never ran. */
export class AdapterSupersededError extends Error {
    constructor(readonly method: string) {
        super(`${method} was superseded before it ran`);
        this.name = 'AdapterSupersededError';
    }
}

/** The process died while this request was in flight. */
export class AdapterExitError extends Error {
    constructor(
        readonly method: string,
        detail: string,
    ) {
        super(`the adapter exited while answering ${method}: ${detail}`);
        this.name = 'AdapterExitError';
    }
}

type JobKind = 'handshake' | 'probe' | 'analyze' | 'scan' | 'recycle';

interface Job {
    kind: JobKind;
    method: string;
    run(handle: AdapterHandle): Promise<unknown>;
    /** Asked when the job reaches the front; `false` skips it without running. */
    wanted?(): boolean;
    resolve(value: unknown): void;
    reject(error: Error): void;
}

export class AdapterSupervisor {
    private readonly hosts = new Map<string, CompilerHost>();
    private readonly options: HostOptions;

    constructor(options: SupervisorOptions) {
        this.options = { ...DEFAULTS, startAdapter: AdapterConnection.start, ...options };
        const hardest = Math.min(this.options.requestTimeoutMs, this.options.probeTimeoutMs);
        if (this.options.softDeadlineMs >= hardest) {
            throw new Error(
                `softDeadlineMs (${this.options.softDeadlineMs}) must be below` +
                    ` requestTimeoutMs and probeTimeoutMs (${hardest}), or the adapter's` +
                    ' report always loses the race against the kill',
            );
        }
    }

    /** Describes a compiler, starting its process if it is not up yet. */
    probe(compilerPath: string, deep = false): Promise<ProbeResult> {
        return this.host(compilerPath).probe(deep);
    }

    /** `wanted` lets a caller drop a queued request it no longer needs, so a newer version need not wait behind it. */
    analyze(compilerPath: string, params: AnalyzeParams, wanted?: () => boolean): Promise<AnalyzeResult> {
        return this.host(compilerPath).analyze(params, wanted);
    }

    scan(compilerPath: string, params: ScanParams, wanted?: () => boolean): Promise<ScanResult> {
        return this.host(compilerPath).scan(params, wanted);
    }

    /** Drops the compiler's class loader, so the next analysis picks up a recompile. */
    recycle(compilerPath: string, reason = 'requested'): Promise<void> {
        const host = this.hosts.get(compilerPath);
        // No process, no loader to drop: the next spawn starts with a fresh one anyway.
        if (!host?.isRunning) {
            return Promise.resolve();
        }
        return host.recycle(reason);
    }

    /** Whether a compiler has given up, and why. */
    unavailableReason(compilerPath: string): string | null {
        return this.hosts.get(compilerPath)?.unavailable ?? null;
    }

    /** Forgets a host's failure history so it will be started again. */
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
 * One compiler, one process, one plain FIFO queue.
 * No coalescing here: the language server debounces, and a queue that drops requests is wrong for other clients.
 * A caller may withdraw its own queued request (`wanted`), which is how a superseded version is skipped.
 */
class CompilerHost {
    private handle: AdapterHandle | undefined;
    private readonly queue: Job[] = [];
    private inFlight: Job | undefined;
    private timer: NodeJS.Timeout | undefined;
    /** Set while we are the ones ending the process, so its exit is expected. */
    private ending = false;
    /** Stamps each process; callbacks from a superseded one (e.g. a killed JVM's late `exit`) are ignored. */
    private generation = 0;
    /** Queued ahead of the next request, after a parse that left damage. */
    private recycleBeforeNext: string | undefined;
    private failureTimes: number[] = [];
    private givenUp: string | undefined;

    constructor(
        private readonly compilerPath: string,
        private readonly options: HostOptions,
    ) {}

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

    analyze(params: AnalyzeParams, wanted?: () => boolean): Promise<AnalyzeResult> {
        return this.enqueue<AnalyzeResult>({
            kind: 'analyze',
            method: 'mj/analyze',
            wanted,
            run: (handle) => handle.analyze({ ...params, deadlineMs: this.options.softDeadlineMs }),
        });
    }

    scan(params: ScanParams, wanted?: () => boolean): Promise<ScanResult> {
        return this.enqueue<ScanResult>({
            kind: 'scan',
            method: 'mj/scan',
            wanted,
            run: (handle) => handle.scan({ ...params, deadlineMs: this.options.softDeadlineMs }),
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
            // pumpNext, not pump: a recycle owed from the previous parse must go in front of this request.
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
        if (job.wanted?.() === false) {
            // Skipped, not run: with a hanging parser every superseded run would be a timeout against the restart budget.
            job.reject(new AdapterSupersededError(job.method));
            this.pump();
            return;
        }
        this.inFlight = job;

        // Every path that ends a job clears `inFlight` first. A late answer is then ignored,
        // e.g. the rejection of a killed process's pending request, which lands after the
        // replacement started: acting on it would clear the new job's timer and pump a second one.
        const current = () => this.inFlight === job;
        this.timer = setTimeout(() => {
            if (current()) {
                this.onTimeout(job);
            }
        }, this.timeoutOf(job));

        job.run(handle).then(
            (value) => {
                if (current()) {
                    this.onAnswer(job, value);
                }
            },
            (error: unknown) => {
                if (current()) {
                    this.onFailure(job, error);
                }
            },
        );
    }

    /**
     * The process, started if needed. The version handshake is queued in front
     * (not awaited) so starting stays synchronous and the queue keeps its order.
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
            // No restart will conjure a JVM that cannot be spawned.
            const detail = error instanceof Error ? error.message : String(error);
            this.giveUp(`the adapter process could not be started: ${detail}`);
            return undefined;
        }

        this.emit('started', `pid ${describePid(this.handle)}`);
        this.queue.unshift(this.handshakeJob());
        // The class loader is per process, so a recycle owed by the previous one is void.
        this.recycleBeforeNext = undefined;
        return this.handle;
    }

    /** Refuses a different wire format. Fatal, not a restart: a stale jar reproduces it exactly. */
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
            reject: (error) => {
                // A timeout, exit or desync is already a restart; an error answer is the adapter
                // refusing, which a restart reproduces, so it is fatal like a mismatch.
                if (
                    [
                        'AdapterTimeoutError',
                        'AdapterExitError',
                        'AdapterDesyncError',
                        'AdapterUnavailableError',
                    ].includes(error.name)
                ) {
                    return;
                }
                this.giveUp(`it refused the version handshake: ${error.message}`);
                this.kill();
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

        // A `-32803` is an answer, not a broken process: the adapter caught a Throwable and stayed up.
        job.reject(error instanceof Error ? error : new Error(String(error)));
        this.pumpNext();
    }

    /** The hard deadline: kill and replace the process. Not retried - the same source would hang again. */
    private timeoutOf(job: Job): number {
        return job.kind === 'handshake' || job.kind === 'probe'
            ? this.options.probeTimeoutMs
            : this.options.requestTimeoutMs;
    }

    private onTimeout(job: Job): void {
        const timeoutMs = this.timeoutOf(job);
        this.inFlight = undefined;
        this.emit('deadline-exceeded', `${job.method} passed ${timeoutMs} ms; killing`);
        job.reject(new AdapterTimeoutError(job.method, timeoutMs, this.compilerPath));
        this.restart('timeout', `${job.method} did not answer in ${timeoutMs} ms`);
    }

    /** A soft deadline report: passed on only, the hard timer already owns the kill. */
    private onStatus(notification: StatusNotification): void {
        if (notification.state !== DEADLINE_EXCEEDED) {
            return;
        }
        this.emit(
            'deadline-exceeded',
            notification.detail ?? `${notification.method ?? 'a request'} passed its soft deadline`,
        );
    }

    /** `java` could not be started at all. Not a restart: the next spawn would fail the same way. */
    private onSpawnError(generation: number, error: Error): void {
        if (generation !== this.generation) {
            return;
        }
        this.clearTimer();
        const job = this.inFlight;
        this.inFlight = undefined;
        // Disposes the connection and its stream listeners, as in onExit.
        this.handle?.kill();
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
        // Code 0 counts too: nobody asked it to stop.
        this.restart('exit', detail);
    }

    /**
     * An unbalanced trace means a rule threw and may have left compiler state
     * (e.g. `Tab` scopes) mid-flight: keep this result, recycle before the next parse.
     */
    private noteTraceHealth(result: AnalyzeResult): void {
        // PanicMode unwinds by design and leaves no stale state; recycling would reload on every keystroke.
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
        ]
            .filter(Boolean)
            .join(', ');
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
        if (job.kind === 'scan') {
            const result = value as ScanResult | null;
            if (!result || !Array.isArray(result.tokens) || !Array.isArray(result.errors)) {
                return new AdapterDesyncError(job.method, 'the scan had no token or no error list');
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
                resolve: () => {
                    /* nobody asked; this is hygiene */
                },
                reject: () => {
                    // Not worth failing a caller over; the next real answer shows if the process is usable.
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
        // Lazy: the next request starts a fresh process.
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
    return String(handle.pid ?? 'unknown');
}
