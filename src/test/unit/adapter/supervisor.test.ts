import * as assert from 'assert';

import { StartAdapterOptions } from '../../../adapter/connection';
import {
    AnalyzeParams,
    AnalyzeResult,
    DEADLINE_EXCEEDED,
    PROTOCOL_VERSION,
    ProbeResult,
    ScanParams,
    ScanResult,
    StatusNotification,
    TraceEntry,
} from '../../../adapter/protocol';
import {
    AdapterDesyncError,
    AdapterExitError,
    AdapterHandle,
    AdapterSupervisor,
    AdapterSupersededError,
    AdapterTimeoutError,
    AdapterUnavailableError,
    StartAdapter,
    SupervisorEvent,
} from '../../../adapter/supervisor';

/** The supervisor against a stand-in adapter, so failures (hangs, deaths, bad answers) can be provoked on demand. */

type AnalyzeBehaviour = 'ok' | 'hang' | 'reject' | 'malformed' | 'unbalanced' | 'panicked' | 'exit';

interface Behaviour {
    /** What the adapter claims to speak. A mismatch is fatal, not transient. */
    protocol?: number;
    analyze?: AnalyzeBehaviour;
    /** How long a probe (the handshake included) takes to answer, like a cold JVM on a slow machine. */
    probeDelayMs?: number;
    /** Answers every probe, the handshake included, with an error. */
    probeRejects?: boolean;
}

function probeResult(protocol = PROTOCOL_VERSION): ProbeResult {
    return {
        adapter: { version: '0.0.0-fake', protocol },
        java: { version: '17', vendor: 'fake' },
        compiler: { path: '/fake', kind: 'jar', present: true },
        classes: {},
        infrastructure: {},
        libraries: {},
        tracing: { parserLoads: null, traceNonEmpty: null },
        warnings: [],
    };
}

function traceEntry(name: string, operation: 'enter' | 'exit'): TraceEntry {
    return { in: null, name, type: 'custom', operation, laToken: null, token: null };
}

function analyzeResult(path: string, trace: TraceEntry[]): AnalyzeResult {
    return {
        path,
        errors: [],
        errorCount: 0,
        tokens: [],
        trace,
        symtab: { predeclared: [], program: null },
        messageWarnings: [],
        timings: { parseMs: 0, totalMs: 0 },
    };
}

/** A trace whose enter and exit pair up: nothing to recycle over. */
const BALANCED = [traceEntry('Program$1', 'enter'), traceEntry('Program$1', 'exit')];
/** An `enter` with no `exit` - what a rule method that threw leaves behind. */
const UNCLOSED = [traceEntry('Program$1', 'enter')];

class FakeAdapter implements AdapterHandle {
    hasExited = false;
    readonly pid: number;
    killed = false;
    shutdowns = 0;
    recycles = 0;
    /** Every method this process was asked for, in order. */
    readonly calls: string[] = [];
    readonly analyzed: AnalyzeParams[] = [];
    /** Set while an analysis is in flight, to prove requests never overlap. */
    private busy = false;
    overlapped = false;
    /** Requests still waiting; `kill` rejects them, as disposing a real connection does. */
    private readonly pending = new Set<(error: Error) => void>();

    constructor(
        readonly options: StartAdapterOptions,
        private readonly behaviour: Behaviour,
        pid: number,
    ) {
        this.pid = pid;
    }

    probe(deep = false, deadlineMs?: number): Promise<ProbeResult> {
        this.calls.push(`probe(deep=${deep},deadline=${deadlineMs ?? 'none'})`);
        if (this.behaviour.probeRejects) {
            return Promise.reject(new Error('-32603: the probe threw'));
        }
        const result = probeResult(this.behaviour.protocol);
        const delay = this.behaviour.probeDelayMs;
        return delay ? new Promise((resolve) => setTimeout(() => resolve(result), delay)) : Promise.resolve(result);
    }

    async analyze(params: AnalyzeParams): Promise<AnalyzeResult> {
        this.calls.push('analyze');
        this.analyzed.push(params);
        if (this.busy) {
            this.overlapped = true;
        }
        this.busy = true;
        try {
            switch (this.behaviour.analyze ?? 'ok') {
                case 'hang':
                    // Never answers: a parser in a loop, which is the case the hard
                    // deadline exists for. Only the kill settles it.
                    return await this.pendingRequest();
                case 'reject':
                    throw new Error('-32803: something out of the compiler');
                case 'malformed':
                    return await Promise.resolve({ path: params.path } as unknown as AnalyzeResult);
                case 'unbalanced':
                    return await Promise.resolve(analyzeResult(params.path, UNCLOSED));
                case 'panicked':
                    return await Promise.resolve({ ...analyzeResult(params.path, UNCLOSED), panicked: true });
                case 'exit': {
                    const answer = this.pendingRequest();
                    this.die();
                    return await answer;
                }
                default:
                    return await Promise.resolve(analyzeResult(params.path, BALANCED));
            }
        } finally {
            this.busy = false;
        }
    }

    scan(params: ScanParams): Promise<ScanResult> {
        this.calls.push(`scan(deadline=${params.deadlineMs ?? 'none'})`);
        return Promise.resolve({ path: params.path, tokens: [], errors: [], errorCount: 0, timings: { totalMs: 0 } });
    }

    recycle(): Promise<void> {
        this.calls.push('recycle');
        this.recycles++;
        return Promise.resolve();
    }

    shutdown(): Promise<void> {
        this.shutdowns++;
        this.hasExited = true;
        return Promise.resolve();
    }

    kill(): void {
        this.killed = true;
        this.hasExited = true;
        // vscode-jsonrpc rejects pending requests on dispose, a microtask after the supervisor moved on.
        for (const reject of this.pending) {
            reject(new Error('Pending response rejected since connection got disposed'));
        }
        this.pending.clear();
        // A real child reports its own death a tick after the signal, by which
        // time the supervisor has already started the replacement. Firing it here
        // is what makes this fake able to catch a late exit being mistaken for a
        // fresh crash; while `kill` was silent, it could not.
        setTimeout(() => this.options.onExit?.(null, 'SIGKILL'), 0);
    }

    private pendingRequest(): Promise<AnalyzeResult> {
        return new Promise<AnalyzeResult>((_, reject) => this.pending.add(reject));
    }

    /** Dies the way a crashing JVM does: an exit nobody asked for. */
    die(code = 1): void {
        this.hasExited = true;
        this.options.onExit?.(code, null);
    }

    status(notification: StatusNotification): void {
        this.options.onStatus?.(notification);
    }
}

/**
 * The processes one supervisor started, in order.
 *
 * `behaviours[n]` describes the n-th process; the last entry repeats, so a
 * one-element list means "every process behaves like this".
 */
class FakeFleet {
    readonly started: FakeAdapter[] = [];

    constructor(private readonly behaviours: Behaviour[] = [{}]) {}

    readonly start: StartAdapter = (options: StartAdapterOptions) => {
        const behaviour = this.behaviours[Math.min(this.started.length, this.behaviours.length - 1)];
        const adapter = new FakeAdapter(options, behaviour, 1000 + this.started.length);
        this.started.push(adapter);
        return adapter;
    };

    /** The processes started for one compiler path. */
    forCompiler(compilerPath: string): FakeAdapter[] {
        return this.started.filter((adapter) => adapter.options.compilerPath === compilerPath);
    }
}

function supervisor(
    fleet: FakeFleet,
    overrides: Partial<{
        requestTimeoutMs: number;
        probeTimeoutMs: number;
        softDeadlineMs: number;
        maxRestarts: number;
        restartWindowMs: number;
        onEvent: (event: SupervisorEvent) => void;
    }> = {},
): AdapterSupervisor {
    return new AdapterSupervisor({
        adapterJar: '/fake/mjlsp.jar',
        requestTimeoutMs: 60,
        probeTimeoutMs: 60,
        softDeadlineMs: 20,
        startAdapter: fleet.start,
        ...overrides,
    });
}

const SOURCE = { path: 'Test.mj', source: 'program Test { void main ( ) { } }' };

suite('adapter supervisor, process keying', () => {
    test('one process per compiler, however many requests it answers', async () => {
        const fleet = new FakeFleet();
        const fleetSupervisor = supervisor(fleet);

        await fleetSupervisor.analyze('/a/MicroJava.jar', SOURCE);
        await fleetSupervisor.analyze('/a/MicroJava.jar', SOURCE);
        await fleetSupervisor.probe('/a/MicroJava.jar');

        assert.strictEqual(fleet.started.length, 1, 'three requests, one JVM');
        assert.strictEqual(fleetSupervisor.runningCount, 1);
        await fleetSupervisor.dispose();
    });

    test('two compilers get two processes, never one shared one', async () => {
        // Not an optimisation to skip: ClassPool.getDefault() is a static
        // singleton, so a second Parser in the same JVM silently inherits the
        // first one's instrumented bytecode. Reference-diff depends on this.
        const fleet = new FakeFleet();
        const fleetSupervisor = supervisor(fleet);

        await fleetSupervisor.analyze('/a/MicroJava.jar', SOURCE);
        await fleetSupervisor.analyze('/b/student/classes', SOURCE);

        assert.strictEqual(fleet.started.length, 2);
        assert.deepStrictEqual(
            fleet.started.map((adapter) => adapter.options.compilerPath),
            ['/a/MicroJava.jar', '/b/student/classes'],
        );
        assert.strictEqual(fleetSupervisor.runningCount, 2);
        await fleetSupervisor.dispose();
    });

    test('nothing is started until something is asked', () => {
        const fleet = new FakeFleet();
        const fleetSupervisor = supervisor(fleet);

        assert.strictEqual(fleet.started.length, 0, 'a configured compiler is not a reason for a JVM');
        assert.strictEqual(fleetSupervisor.runningCount, 0);
    });

    test('dispose shuts every process down', async () => {
        const fleet = new FakeFleet();
        const fleetSupervisor = supervisor(fleet);
        await fleetSupervisor.analyze('/a.jar', SOURCE);
        await fleetSupervisor.analyze('/b.jar', SOURCE);

        await fleetSupervisor.dispose();

        assert.deepStrictEqual(
            fleet.started.map((adapter) => adapter.shutdowns),
            [1, 1],
        );
        assert.strictEqual(fleetSupervisor.runningCount, 0);
    });
});

suite('adapter supervisor, the queue', () => {
    test('a version handshake precedes the first request on a process', async () => {
        const fleet = new FakeFleet();
        const fleetSupervisor = supervisor(fleet);

        await fleetSupervisor.analyze('/a.jar', SOURCE);

        const [adapter] = fleet.started;
        assert.strictEqual(
            adapter.calls[0],
            'probe(deep=false,deadline=none)',
            'the protocol version is checked before anything is believed',
        );
        assert.strictEqual(adapter.calls[1], 'analyze');
        await fleetSupervisor.dispose();
    });

    test('requests are serialised, never overlapped', async () => {
        // The adapter has one worker thread for the same reason: one class loader,
        // one injected recorder, and a trace that can only be attributed to the
        // parse that produced it.
        const fleet = new FakeFleet();
        const fleetSupervisor = supervisor(fleet);

        await Promise.all([
            fleetSupervisor.analyze('/a.jar', { path: 'one.mj', source: 'a' }),
            fleetSupervisor.analyze('/a.jar', { path: 'two.mj', source: 'b' }),
            fleetSupervisor.analyze('/a.jar', { path: 'three.mj', source: 'c' }),
        ]);

        const [adapter] = fleet.started;
        assert.strictEqual(adapter.overlapped, false, 'two analyses must never be in flight at once');
        assert.deepStrictEqual(
            adapter.analyzed.map((params) => params.path),
            ['one.mj', 'two.mj', 'three.mj'],
            'the queue is FIFO - callers get the order they asked in',
        );
        await fleetSupervisor.dispose();
    });

    test('a queued analysis its caller no longer wants is skipped, not run (#34)', async () => {
        // Behind a hanging parse, each superseded version would be one more timeout against the restart budget.
        const fleet = new FakeFleet([{ analyze: 'hang' }, {}]);
        const fleetSupervisor = supervisor(fleet, { requestTimeoutMs: 40 });

        const hung = fleetSupervisor.analyze('/a.jar', { path: 'v1.mj', source: 'a' });
        const superseded = fleetSupervisor.analyze('/a.jar', { path: 'v2.mj', source: 'b' }, () => false);
        const latest = fleetSupervisor.analyze('/a.jar', { path: 'v3.mj', source: 'c' }, () => true);

        await assert.rejects(hung, AdapterTimeoutError);
        await assert.rejects(superseded, AdapterSupersededError);
        assert.strictEqual((await latest).path, 'v3.mj');
        assert.deepStrictEqual(
            fleet.started.flatMap((adapter) => adapter.analyzed.map((params) => params.path)),
            ['v1.mj', 'v3.mj'],
        );
        assert.strictEqual(fleet.started.length, 2, 'one timeout, one restart');
        await fleetSupervisor.dispose();
    });

    test('a queued scan its caller no longer wants is skipped, not run (#54)', async () => {
        // The token view asks once per keystroke: behind a hang, each stale scan would be one more timeout.
        const fleet = new FakeFleet([{ analyze: 'hang' }, {}]);
        const fleetSupervisor = supervisor(fleet, { requestTimeoutMs: 40 });

        const hung = fleetSupervisor.analyze('/a.jar', SOURCE);
        const superseded = fleetSupervisor.scan('/a.jar', { path: 'v1.mj', source: 'a' }, () => false);
        const latest = fleetSupervisor.scan('/a.jar', { path: 'v2.mj', source: 'b' }, () => true);

        await assert.rejects(hung, AdapterTimeoutError);
        await assert.rejects(superseded, AdapterSupersededError);
        assert.strictEqual((await latest).path, 'v2.mj');
        assert.strictEqual(
            fleet.started.flatMap((adapter) => adapter.calls).filter((call) => call.startsWith('scan')).length,
            1,
        );
        assert.strictEqual(fleet.started.length, 2, 'one timeout, one restart');
        await fleetSupervisor.dispose();
    });

    test('the soft deadline is handed to the adapter, below the hard one', async () => {
        const fleet = new FakeFleet();
        const fleetSupervisor = supervisor(fleet, { softDeadlineMs: 25, requestTimeoutMs: 500 });

        await fleetSupervisor.analyze('/a.jar', SOURCE);

        assert.strictEqual(
            fleet.started[0].analyzed[0].deadlineMs,
            25,
            'the adapter can only report on a deadline it was told about',
        );
        await fleetSupervisor.dispose();
    });

    test('a scan queues on the same process, with the soft deadline', async () => {
        const fleet = new FakeFleet();
        const fleetSupervisor = supervisor(fleet, { softDeadlineMs: 25, requestTimeoutMs: 500 });

        await fleetSupervisor.analyze('/a.jar', SOURCE);
        const scanned = await fleetSupervisor.scan('/a.jar', SOURCE);

        assert.deepStrictEqual(scanned.tokens, []);
        assert.strictEqual(fleet.started.length, 1, "the token view shares the compiler's process");
        assert.deepStrictEqual(fleet.started[0].calls.slice(1), ['analyze', 'scan(deadline=25)']);
        await fleetSupervisor.dispose();
    });

    test('a soft deadline below the hard one is required', () => {
        const fleet = new FakeFleet();
        // Otherwise the adapter's report always loses the race against the kill,
        // and the report is the only reason to send a deadline at all.
        assert.throws(() => supervisor(fleet, { softDeadlineMs: 500, requestTimeoutMs: 500 }), /must be below/);
    });
});

suite('adapter supervisor, the hard kill', () => {
    test('a request that never answers is killed, and says why', async () => {
        const fleet = new FakeFleet([{ analyze: 'hang' }, {}]);
        const fleetSupervisor = supervisor(fleet, { requestTimeoutMs: 40 });

        await assert.rejects(
            () => fleetSupervisor.analyze('/a.jar', SOURCE),
            (error: Error) => error instanceof AdapterTimeoutError && /cannot be cancelled/.test(error.message),
        );

        assert.strictEqual(fleet.started[0].killed, true, 'a hung JVM can only be ended from outside');
        await fleetSupervisor.dispose();
    });

    test('a probe after a slow cold start gets its own, longer deadline; an analysis does not (#33)', async () => {
        // The handshake and the probe each take 60 ms: past the analysis deadline, inside the probe one.
        const fleet = new FakeFleet([{ probeDelayMs: 60, analyze: 'hang' }, {}]);
        const fleetSupervisor = supervisor(fleet, { requestTimeoutMs: 40, probeTimeoutMs: 500 });

        const probe = await fleetSupervisor.probe('/a.jar', true);
        assert.ok(probe.adapter);
        assert.strictEqual(fleet.started.length, 1, 'not killed');
        await assert.rejects(() => fleetSupervisor.analyze('/a.jar', SOURCE), AdapterTimeoutError);
        await fleetSupervisor.dispose();
    });

    test('the next request gets a fresh process, and the timed-out one is not retried', async () => {
        const fleet = new FakeFleet([{ analyze: 'hang' }, {}]);
        const fleetSupervisor = supervisor(fleet, { requestTimeoutMs: 40 });

        await assert.rejects(() => fleetSupervisor.analyze('/a.jar', { path: 'hangs.mj', source: 'x' }));
        const result = await fleetSupervisor.analyze('/a.jar', { path: 'fine.mj', source: 'y' });

        assert.strictEqual(result.path, 'fine.mj');
        assert.strictEqual(fleet.started.length, 2, 'the killed process is replaced, not reused');
        assert.deepStrictEqual(
            fleet.started[1].analyzed.map((params) => params.path),
            ['fine.mj'],
            'retrying the source that hung the parser would just hang again',
        );
        await fleetSupervisor.dispose();
    });

    /**
  /**
   * A killed JVM's exit arrives after its replacement started; it must not count as a second crash
   * (which would burn restart budget and leak the replacement).
   */
    test('the killed process reporting its own death costs neither a restart nor a process', async () => {
        const fleet = new FakeFleet([{ analyze: 'hang' }, {}]);
        const events: SupervisorEvent[] = [];
        const fleetSupervisor = supervisor(fleet, { requestTimeoutMs: 40, onEvent: (event) => events.push(event) });

        await assert.rejects(() => fleetSupervisor.analyze('/a.jar', { path: 'hangs.mj', source: 'x' }));
        await fleetSupervisor.analyze('/a.jar', { path: 'fine.mj', source: 'y' });
        // Long enough for the killed process's exit to arrive and be ignored.
        await new Promise((resolve) => setTimeout(resolve, 20));

        assert.deepStrictEqual(
            events.filter((event) => event.kind === 'restarted').map((event) => event.detail.split(':')[0]),
            ['timeout'],
            'the SIGKILL we sent came back as a crash of its own',
        );
        assert.strictEqual(fleet.started.length, 2, 'a third process was started for the exit we caused');
        assert.strictEqual(
            fleet.started[1].killed,
            false,
            'the replacement was dropped along with the process it replaced',
        );
        await fleetSupervisor.dispose();
    });

    test('the adapter own deadline report is surfaced, and does not kill twice', async () => {
        const fleet = new FakeFleet();
        const events: SupervisorEvent[] = [];
        const fleetSupervisor = supervisor(fleet, { onEvent: (event) => events.push(event) });

        await fleetSupervisor.analyze('/a.jar', SOURCE);
        fleet.started[0].status({
            state: DEADLINE_EXCEEDED,
            detail: 'mj/analyze has been running for 2100 ms',
            method: 'mj/analyze',
        });

        const reports = events.filter((event) => event.kind === 'deadline-exceeded');
        assert.strictEqual(reports.length, 1, JSON.stringify(events));
        assert.match(reports[0].detail, /2100 ms/);
        assert.strictEqual(
            fleet.started[0].killed,
            false,
            'the report is advisory - the hard timer is the only thing that kills',
        );
        await fleetSupervisor.dispose();
    });
});

suite('adapter supervisor, recycling and restarting', () => {
    test('an unbalanced trace keeps the answer and recycles before the next parse', async () => {
        // javassist's insertAfter is not asFinally, so a rule method that threw
        // skips its exit entry. Whatever threw also left Tab parked inside a scope
        // it never closed, so it is the *next* parse that would inherit the mess.
        const fleet = new FakeFleet([{ analyze: 'unbalanced' }]);
        const events: SupervisorEvent[] = [];
        const fleetSupervisor = supervisor(fleet, { onEvent: (event) => events.push(event) });

        const damaged = await fleetSupervisor.analyze('/a.jar', { path: 'Panic.mj', source: 'x' });
        assert.strictEqual(damaged.path, 'Panic.mj', 'the damaged analysis is still the evidence');
        assert.strictEqual(fleet.started[0].recycles, 0, 'nothing is recycled on the way out');

        await fleetSupervisor.analyze('/a.jar', { path: 'next.mj', source: 'y' });

        const [adapter] = fleet.started;
        assert.deepStrictEqual(
            adapter.calls,
            ['probe(deep=false,deadline=none)', 'analyze', 'recycle', 'analyze'],
            'the loader is dropped between the damaged parse and the next one',
        );
        assert.strictEqual(fleet.started.length, 1, 'an unbalanced trace recycles, it does not restart');
        assert.ok(
            events.some((event) => event.kind === 'recycled' && /unbalanced trace/.test(event.detail)),
            JSON.stringify(events),
        );
        await fleetSupervisor.dispose();
    });

    test('a parser that panicked recycles nothing, though its trace is unbalanced', async () => {
        // `Errors.PanicMode` is the handout's error path before the recovery
        // exercise, so this is every keystroke with a syntax error in it. The
        // handout keeps its state per Parser instance; a recycle would only cost
        // a reload and a re-instrumentation each time.
        const fleet = new FakeFleet([{ analyze: 'panicked' }]);
        const fleetSupervisor = supervisor(fleet);

        await fleetSupervisor.analyze('/a.jar', SOURCE);
        await fleetSupervisor.analyze('/a.jar', SOURCE);

        assert.strictEqual(fleet.started[0].recycles, 0);
        await fleetSupervisor.dispose();
    });

    test('a recycle with no process starts none: the next one gets a fresh loader anyway', async () => {
        const fleet = new FakeFleet();
        const fleetSupervisor = supervisor(fleet);

        await fleetSupervisor.recycle('/a.jar', 'the compiler was rebuilt');

        assert.strictEqual(fleet.started.length, 0);
        await fleetSupervisor.dispose();
    });

    test('a recycle with a live process drops its loader', async () => {
        const fleet = new FakeFleet();
        const fleetSupervisor = supervisor(fleet);
        await fleetSupervisor.analyze('/a.jar', SOURCE);

        await fleetSupervisor.recycle('/a.jar', 'the compiler was rebuilt');

        assert.strictEqual(fleet.started.length, 1);
        assert.strictEqual(fleet.started[0].recycles, 1);
        await fleetSupervisor.dispose();
    });

    test('a balanced trace recycles nothing', async () => {
        const fleet = new FakeFleet();
        const fleetSupervisor = supervisor(fleet);

        await fleetSupervisor.analyze('/a.jar', SOURCE);
        await fleetSupervisor.analyze('/a.jar', SOURCE);

        assert.strictEqual(fleet.started[0].recycles, 0);
        await fleetSupervisor.dispose();
    });

    test('an error out of the compiler is an answer, not a broken process', async () => {
        // The adapter catches Throwable and replies -32803 on purpose, so that a
        // StackOverflowError in a student program does not cost a JVM restart.
        const fleet = new FakeFleet([{ analyze: 'reject' }]);
        const fleetSupervisor = supervisor(fleet);

        await assert.rejects(() => fleetSupervisor.analyze('/a.jar', SOURCE), /-32803/);

        assert.strictEqual(fleet.started.length, 1, 'a refused request must not restart the process');
        assert.strictEqual(fleet.started[0].killed, false);
        await fleetSupervisor.dispose();
    });

    test('a process that dies fails its request and is replaced', async () => {
        const fleet = new FakeFleet([{ analyze: 'exit' }, {}]);
        const fleetSupervisor = supervisor(fleet);

        await assert.rejects(
            () => fleetSupervisor.analyze('/a.jar', SOURCE),
            (error: Error) => error instanceof AdapterExitError && /code 1/.test(error.message),
        );
        const result = await fleetSupervisor.analyze('/a.jar', SOURCE);

        assert.strictEqual(result.path, 'Test.mj');
        assert.strictEqual(fleet.started.length, 2);
        await fleetSupervisor.dispose();
    });

    /**
     * The dead process's pending request is rejected only after its replacement has started. Taken
     * as an answer, that rejection cleared the replacement's deadline and started a second job.
     */
    test("a late rejection from the dead process does not disarm the next request's deadline", async () => {
        const fleet = new FakeFleet([{ analyze: 'exit' }, { analyze: 'hang' }, {}]);
        const fleetSupervisor = supervisor(fleet, { requestTimeoutMs: 40 });

        const dying = fleetSupervisor.analyze('/a.jar', SOURCE);
        const hanging = fleetSupervisor.analyze('/a.jar', SOURCE);

        await assert.rejects(dying, AdapterExitError);
        await assert.rejects(hanging, AdapterTimeoutError);
        assert.strictEqual(fleet.started[1].killed, true, 'the hung replacement was killed on its deadline');
        await fleetSupervisor.dispose();
    });

    test('an answer this client cannot read is a desync, and the process is replaced', async () => {
        const fleet = new FakeFleet([{ analyze: 'malformed' }, {}]);
        const fleetSupervisor = supervisor(fleet);

        await assert.rejects(
            () => fleetSupervisor.analyze('/a.jar', SOURCE),
            (error: Error) => error instanceof AdapterDesyncError && /no trace/.test(error.message),
        );
        assert.strictEqual(fleet.started[0].killed, true);

        const result = await fleetSupervisor.analyze('/a.jar', SOURCE);
        assert.strictEqual(result.path, 'Test.mj');
        await fleetSupervisor.dispose();
    });
});

suite('adapter supervisor, giving up', () => {
    test('a java that cannot be started is given up on at once, not after a hard deadline', async () => {
        // What Node does for a missing `java`: no throw, a pid of undefined, and
        // an `error` event on the next tick - and possibly no `exit` ever. Before
        // this was handled it read as a handshake that hangs, which cost a hard
        // deadline per restart before the tier could fall back.
        let started = 0;
        let killed = false;
        const neverStarts: StartAdapter = (options) => {
            started += 1;
            setImmediate(() => options.onSpawnError?.(new Error('spawn /no/java ENOENT')));
            const pending = () => new Promise<never>(() => undefined);
            return {
                hasExited: false,
                probe: pending,
                analyze: pending,
                scan: pending,
                recycle: pending,
                shutdown: async () => undefined,
                kill: () => {
                    killed = true;
                },
            };
        };
        const fleetSupervisor = new AdapterSupervisor({
            adapterJar: '/fake/mjlsp.jar',
            startAdapter: neverStarts,
            javaExecutable: '/no/java',
            requestTimeoutMs: 60_000,
        });

        await assert.rejects(
            () => fleetSupervisor.analyze('/a.jar', SOURCE),
            (error: Error) =>
                error instanceof AdapterUnavailableError && /could not start \/no\/java/.test(error.message),
        );
        assert.strictEqual(started, 1, 'no restart: the next spawn finds the same missing java');
        assert.strictEqual(killed, true, "the dead handle's connection must be disposed");
        await fleetSupervisor.dispose();
    });

    test('a protocol mismatch is fatal for that compiler, not a restart loop', async () => {
        // A version mismatch is a stale mjlsp.jar or a stale extension. Restarting
        // reproduces it exactly, so the host refuses instead of thrashing.
        const fleet = new FakeFleet([{ protocol: PROTOCOL_VERSION + 99 }]);
        const fleetSupervisor = supervisor(fleet);

        await assert.rejects(
            () => fleetSupervisor.analyze('/a.jar', SOURCE),
            (error: Error) => error instanceof AdapterUnavailableError && /protocol/.test(error.message),
        );

        assert.strictEqual(fleet.started.length, 1, 'no restart: the next process would say the same');
        assert.match(fleetSupervisor.unavailableReason('/a.jar') ?? '', /npm run build:java/);

        // And it stays refused, without starting anything.
        await assert.rejects(() => fleetSupervisor.analyze('/a.jar', SOURCE), AdapterUnavailableError);
        assert.strictEqual(fleet.started.length, 1);
        await fleetSupervisor.dispose();
    });

    test('a handshake answered with an error is fatal too, and says so (#36)', async () => {
        const fleet = new FakeFleet([{ probeRejects: true }]);
        const fleetSupervisor = supervisor(fleet);

        await assert.rejects(
            () => fleetSupervisor.analyze('/a.jar', SOURCE),
            (error: Error) =>
                error instanceof AdapterUnavailableError && /refused the version handshake: -32603/.test(error.message),
        );
        assert.deepStrictEqual(
            fleet.started[0].calls,
            ['probe(deep=false,deadline=none)'],
            'nothing runs on an unverified adapter',
        );
        assert.strictEqual(fleet.started[0].killed, true);
        await fleetSupervisor.dispose();
    });

    test('repeated failures inside the window make the compiler unavailable', async () => {
        const fleet = new FakeFleet([{ analyze: 'exit' }]);
        const events: SupervisorEvent[] = [];
        const fleetSupervisor = supervisor(fleet, { maxRestarts: 2, onEvent: (event) => events.push(event) });

        for (let attempt = 0; attempt < 2; attempt++) {
            await assert.rejects(() => fleetSupervisor.analyze('/a.jar', SOURCE), AdapterExitError);
        }
        // The third failure crosses maxRestarts, so the host stops replacing it.
        await assert.rejects(() => fleetSupervisor.analyze('/a.jar', SOURCE), AdapterExitError);

        assert.match(fleetSupervisor.unavailableReason('/a.jar') ?? '', /failures within/);
        assert.ok(
            events.some((event) => event.kind === 'unavailable'),
            JSON.stringify(events),
        );

        const startedBefore = fleet.started.length;
        await assert.rejects(() => fleetSupervisor.analyze('/a.jar', SOURCE), AdapterUnavailableError);
        assert.strictEqual(fleet.started.length, startedBefore, 'a crash loop must stop spawning JVMs');
        await fleetSupervisor.dispose();
    });

    test('clearing the failure history lets a compiler be tried again', async () => {
        const fleet = new FakeFleet([{ analyze: 'exit' }, { analyze: 'exit' }, { analyze: 'exit' }, {}]);
        const fleetSupervisor = supervisor(fleet, { maxRestarts: 1 });

        await assert.rejects(() => fleetSupervisor.analyze('/a.jar', SOURCE), AdapterExitError);
        await assert.rejects(() => fleetSupervisor.analyze('/a.jar', SOURCE), AdapterExitError);
        assert.notStrictEqual(fleetSupervisor.unavailableReason('/a.jar'), null);

        // The student fixed their parser, or pointed the setting elsewhere.
        fleetSupervisor.clearFailures('/a.jar');
        assert.strictEqual(fleetSupervisor.unavailableReason('/a.jar'), null);

        await assert.rejects(() => fleetSupervisor.analyze('/a.jar', SOURCE), AdapterExitError);
        const result = await fleetSupervisor.analyze('/a.jar', SOURCE);
        assert.strictEqual(result.path, 'Test.mj');
        await fleetSupervisor.dispose();
    });

    test('one compiler giving up leaves the other alone', async () => {
        const fleet = new FakeFleet([{ protocol: PROTOCOL_VERSION + 1 }, {}]);
        const fleetSupervisor = supervisor(fleet);

        await assert.rejects(() => fleetSupervisor.analyze('/broken.jar', SOURCE), AdapterUnavailableError);
        const result = await fleetSupervisor.analyze('/good.jar', SOURCE);

        assert.strictEqual(result.path, 'Test.mj');
        assert.strictEqual(fleetSupervisor.unavailableReason('/good.jar'), null);
        await fleetSupervisor.dispose();
    });
});
