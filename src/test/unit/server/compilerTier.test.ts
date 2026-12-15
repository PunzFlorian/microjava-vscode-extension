import * as assert from 'assert';

import { AnalyzeResult, ProbeResult, PROTOCOL_VERSION, ScanResult } from '../../../adapter/protocol';
import { Cancellable, CompilerTier, Scheduler, TierDocument } from '../../../server/compilerTier';
import { TierState } from '../../../shared/tier';

/**
 * A scheduler the test drives by hand.
 *
 * The debounce is the point of this class, so a real 300 ms timer would make
 * every test either slow or racy.
 */
class ManualScheduler {
    private queued: Array<{ run: () => void; cancelled: boolean }> = [];

    readonly schedule: Scheduler = (run): Cancellable => {
        const entry = { run, cancelled: false };
        this.queued.push(entry);
        return {
            cancel: () => {
                entry.cancelled = true;
            },
        };
    };

    /** Fires everything still queued, in order. */
    fire(): void {
        const queued = this.queued;
        this.queued = [];
        for (const entry of queued) {
            if (!entry.cancelled) {
                entry.run();
            }
        }
    }

    get scheduledCount(): number {
        return this.queued.filter((entry) => !entry.cancelled).length;
    }

    get cancelledCount(): number {
        return this.queued.filter((entry) => entry.cancelled).length;
    }
}

/**
 * A probe of a compiler at the `code` row with everything it needs, unless
 * told otherwise.
 *
 * `overrides` patch the four milestone classes, so a row is written as the one
 * class it is missing. `essentials` false takes the institute's template away,
 * which is the "this is not a MicroJava compiler at all" case and is now
 * separate from any milestone.
 */
function probeResult(overrides: Record<string, boolean> = {}, essentials = true): ProbeResult {
    const infrastructure: Record<string, boolean> = essentials
        ? {
              'ssw.mj.TracingClassLoader': true,
              'ssw.mj.Recorder': true,
              'ssw.mj.Errors': true,
              'ssw.mj.scanner.Token': true,
              'ssw.mj.symtab.Obj': true,
              'ssw.mj.symtab.Scope': true,
              'ssw.mj.symtab.Struct': true,
          }
        : {
              'ssw.mj.TracingClassLoader': false,
              'ssw.mj.Recorder': false,
              'ssw.mj.Errors': false,
              'ssw.mj.scanner.Token': false,
              'ssw.mj.symtab.Obj': false,
              'ssw.mj.symtab.Scope': false,
              'ssw.mj.symtab.Struct': false,
          };
    return {
        adapter: { version: '0.0.0', protocol: PROTOCOL_VERSION },
        java: { version: '17', vendor: 'test' },
        compiler: { path: '/a.jar', kind: 'jar', present: true },
        classes: {
            'ssw.mj.impl.Scanner': true,
            'ssw.mj.impl.Parser': true,
            'ssw.mj.impl.Tab': true,
            'ssw.mj.impl.Code': true,
            ...overrides,
        },
        infrastructure,
        libraries: { javassist: true, gson: true },
        tracing: { parserLoads: null, traceNonEmpty: null },
        warnings: [],
    };
}

function analyzeResult(path: string): AnalyzeResult {
    return {
        path,
        errors: [{ line: 1, col: 1, message: 'x not found', code: 'NOT_FOUND', argument: 'x' }],
        errorCount: 1,
        tokens: [],
        trace: [],
        symtab: { predeclared: [], program: null },
        messageWarnings: [],
        timings: { parseMs: 1, totalMs: 2 },
    };
}

function scanResult(path: string): ScanResult {
    return {
        path,
        tokens: [{ kind: 'program', label: 'program', line: 1, col: 1, val: 'program', numVal: 0 }],
        errors: [],
        errorCount: 0,
        timings: { totalMs: 1 },
    };
}

/** A probe of the course handout once Scanner works: everything else still the stubs. */
function scannerRowProbe(): ProbeResult {
    return {
        ...probeResult(),
        behaviour: {
            scanner: true,
            parser: false,
            recovery: false,
            tab: false,
            code: false,
            details: { parser: 'threw ssw.mj.Errors$PanicMode' },
        },
    };
}

interface Harness {
    tier: CompilerTier;
    clock: ManualScheduler;
    tiers: TierState[];
    ready: string[];
    analyses: Array<{ compilerPath: string; path: string; source: string; wanted: () => boolean }>;
    /** The `wanted` of every scan, in order. */
    scanWanted: Array<() => boolean>;
    probes: string[];
    recycles: string[];
    clearedFailures: string[];
    /**
     * Every call the tier made to the adapter side, in order.
     *
     * A reload is mostly an ordering claim - drop the loader, *then* ask what the
     * classes are - so the order is the thing worth asserting.
     */
    calls: string[];
    /** One entry per "re-pull everything" the tier asked for. */
    invalidations: number[];
    /** Lets the microtask queue drain, so an awaited probe or analysis lands. */
    settle(): Promise<void>;
}

function harness(
    options: {
        probe?: (compilerPath: string) => Promise<ProbeResult>;
        analyze?: (compilerPath: string, request: { path: string; source: string }) => Promise<AnalyzeResult>;
        recycle?: (compilerPath: string) => Promise<void>;
        scan?: (compilerPath: string) => Promise<ScanResult>;
    } = {},
): Harness {
    const clock = new ManualScheduler();
    const tiers: TierState[] = [];
    const ready: string[] = [];
    const analyses: Harness['analyses'] = [];
    const scanWanted: Harness['scanWanted'] = [];
    const probes: string[] = [];
    const recycles: string[] = [];
    const clearedFailures: string[] = [];
    const calls: string[] = [];
    const invalidations: number[] = [];

    const tier = new CompilerTier({
        probe: (compilerPath) => {
            probes.push(compilerPath);
            calls.push(`probe ${compilerPath}`);
            return (options.probe ?? (() => Promise.resolve(probeResult())))(compilerPath);
        },
        analyze: (compilerPath, request, wanted) => {
            analyses.push({ compilerPath, ...request, wanted });
            calls.push(`analyze ${compilerPath}`);
            return (options.analyze ?? ((_p, r) => Promise.resolve(analyzeResult(r.path))))(compilerPath, request);
        },
        scan: (compilerPath, request, wanted) => {
            scanWanted.push(wanted);
            calls.push(`scan ${compilerPath}`);
            return (options.scan ?? (() => Promise.resolve(scanResult(request.path))))(compilerPath);
        },
        recycle: (compilerPath) => {
            recycles.push(compilerPath);
            calls.push(`recycle ${compilerPath}`);
            return (options.recycle ?? (() => Promise.resolve()))(compilerPath);
        },
        clearFailures: (compilerPath) => {
            clearedFailures.push(compilerPath);
            calls.push(`clearFailures ${compilerPath}`);
        },
        onReady: (uri) => ready.push(uri),
        onInvalidated: () => invalidations.push(invalidations.length),
        onTier: (state) => tiers.push(state),
        scheduler: clock.schedule,
    });

    return {
        tier,
        clock,
        tiers,
        invalidations,
        ready,
        analyses,
        scanWanted,
        probes,
        recycles,
        clearedFailures,
        calls,
        settle: async () => {
            // One turn per `await` on the longest path there is, which is a reload:
            // recycle, then the probe inside `checkCompiler`, then what each of them
            // triggers. Turns are free; a reload that has not landed yet is not.
            for (let turn = 0; turn < 8; turn++) {
                await Promise.resolve();
            }
        },
    };
}

function document(overrides: Partial<TierDocument> = {}): TierDocument {
    return {
        uri: 'file:///w/Test.mj',
        version: 1,
        path: '/w/Test.mj',
        source: 'program Test { void main ( ) { } }',
        ...overrides,
    };
}

suite('compiler tier, who answers', () => {
    test('with no compiler, the ANTLR tier answers and says so', () => {
        const test = harness();
        test.tier.setCompiler(null, ['/w/MicroJava.jar', '/ext/MicroJava.jar']);

        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'antlr');
        assert.strictEqual(test.tier.tier, 'antlr');
        assert.match(test.tier.tierState.detail, /looked in \/w\/MicroJava.jar, \/ext\/MicroJava.jar/);
        assert.strictEqual(test.clock.scheduledCount, 0, 'and nothing is scheduled');
    });

    test('a configured compiler is trusted while it is being checked', async () => {
        // The alternative is showing ANTLR errors for the moment it takes to probe
        // and then replacing them, which tells the student their valid program is
        // broken - exactly what the hard rule exists to prevent.
        const test = harness();
        test.tier.setCompiler('/a.jar');

        assert.strictEqual(test.tier.tier, 'compiler');
        assert.match(test.tier.tierState.detail, /^checking /);
        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'pending');

        await test.settle();
        assert.strictEqual(test.tier.tierState.detail, '/a.jar');
        assert.deepStrictEqual(test.probes, ['/a.jar']);
    });

    test('nothing is analysed while the probe is out, and the answer is pulled once it lands (#55)', async () => {
        // A probe slower than the debounce must not let an analysis run on a compiler whose row is unknown.
        let answer: (result: ProbeResult) => void = () => undefined;
        const test = harness({ probe: () => new Promise((resolve) => (answer = resolve)) });
        test.tier.setCompiler('/a.jar');

        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'pending');
        test.clock.fire();
        await test.settle();
        assert.deepStrictEqual(test.analyses, [], 'no analysis before the row is known');
        assert.deepStrictEqual(test.invalidations, []);

        answer(probeResult());
        await test.settle();
        assert.strictEqual(test.invalidations.length, 1, 'the pull answered `pending` must be repeated');

        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'pending');
        test.clock.fire();
        await test.settle();
        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'fresh');
    });

    test('a compiler that the slow probe rules out never published an analysis (#55)', async () => {
        let answer: (result: ProbeResult) => void = () => undefined;
        const test = harness({ probe: () => new Promise((resolve) => (answer = resolve)) });
        test.tier.setCompiler('/a.jar');

        test.tier.requestDiagnostics(document());
        test.clock.fire();
        await test.settle();
        answer(probeResult(AT_SCANNER));
        await test.settle();

        assert.deepStrictEqual(test.analyses, []);
        assert.deepStrictEqual(test.ready, [], 'no compiler diagnostics reached the client');
        assert.strictEqual(test.tier.tier, 'antlr');
        assert.strictEqual(test.invalidations.length, 1);
    });

    test('a compiler missing the classes the design reflects over is named and refused', async () => {
        const test = harness({ probe: () => Promise.resolve(probeResult({}, false)) });
        test.tier.setCompiler('/broken.jar');
        await test.settle();

        assert.strictEqual(test.tier.tier, 'antlr');
        assert.match(test.tier.tierState.detail, /missing ssw\.mj\.TracingClassLoader/);
        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'antlr');
    });

    test('ruling a compiler out asks the client to pull again', async () => {
        // The path-change refresh fires before the probe answers (tier still returns `pending`),
        // so without a second refresh the file shows no diagnostics until the student types.
        const test = harness({ probe: () => Promise.resolve(probeResult({}, false)) });
        test.tier.setCompiler('/broken.jar');
        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'pending');
        assert.deepStrictEqual(test.invalidations, [], 'nothing to re-pull while still checking');

        await test.settle();

        assert.strictEqual(test.tier.tier, 'antlr');
        assert.strictEqual(test.invalidations.length, 1, 'the verdict has to reach the client');
    });

    test('a compiler that cannot be inspected at all is refused, not retried forever', async () => {
        const test = harness({ probe: () => Promise.reject(new Error('no java on PATH')) });
        test.tier.setCompiler('/a.jar');
        await test.settle();

        assert.strictEqual(test.tier.tier, 'antlr');
        assert.match(test.tier.tierState.detail, /could not be inspected: no java on PATH/);
        test.tier.requestDiagnostics(document());
        assert.strictEqual(test.clock.scheduledCount, 0, 'a ruled-out compiler is not scheduled against');
    });

    test('pointing the setting somewhere else gives the new compiler a fresh chance', async () => {
        const test = harness({
            probe: (path) =>
                path === '/broken.jar' ? Promise.resolve(probeResult({}, false)) : Promise.resolve(probeResult()),
        });

        test.tier.setCompiler('/broken.jar');
        await test.settle();
        assert.strictEqual(test.tier.tier, 'antlr');

        test.tier.setCompiler('/good.jar');
        await test.settle();
        assert.strictEqual(test.tier.tier, 'compiler');
        assert.strictEqual(test.tier.tierState.detail, '/good.jar');
    });

    test('setting the same compiler again changes nothing', async () => {
        const test = harness();
        test.tier.setCompiler('/a.jar');
        await test.settle();
        const before = test.tiers.length;

        test.tier.setCompiler('/a.jar');
        await test.settle();

        assert.strictEqual(test.tiers.length, before, 'no re-probe, no notification');
        assert.deepStrictEqual(test.probes, ['/a.jar']);
    });
});

suite('compiler tier, the debounce', () => {
    test('an analysis waits for the typing to stop, and only the last version runs', async () => {
        const test = harness();
        test.tier.setCompiler('/a.jar');
        await test.settle();

        test.tier.requestDiagnostics(document({ version: 1, source: 'a' }));
        test.tier.requestDiagnostics(document({ version: 2, source: 'ab' }));
        test.tier.requestDiagnostics(document({ version: 3, source: 'abc' }));
        assert.strictEqual(test.analyses.length, 0, 'nothing runs until the timer fires');
        assert.strictEqual(test.clock.cancelledCount, 2, 'each keystroke cancels the last timer');

        test.clock.fire();
        await test.settle();

        assert.deepStrictEqual(
            test.analyses.map((entry) => entry.source),
            ['abc'],
        );
        assert.deepStrictEqual(test.ready, ['file:///w/Test.mj']);
    });

    test('the same version is only analysed once, however often it is pulled', async () => {
        const test = harness();
        test.tier.setCompiler('/a.jar');
        await test.settle();

        test.tier.requestDiagnostics(document());
        test.clock.fire();
        await test.settle();

        const answer = test.tier.requestDiagnostics(document());
        assert.strictEqual(answer.kind, 'fresh');
        test.tier.requestDiagnostics(document());
        assert.strictEqual(test.analyses.length, 1);
        assert.strictEqual(test.clock.scheduledCount, 0);
    });

    test('a fresh answer carries a version-stamped resultId', async () => {
        const test = harness();
        test.tier.setCompiler('/a.jar');
        await test.settle();

        test.tier.requestDiagnostics(document({ version: 7 }));
        test.clock.fire();
        await test.settle();

        const answer = test.tier.requestDiagnostics(document({ version: 7 }));
        assert.strictEqual(answer.kind, 'fresh');
        if (answer.kind === 'fresh') {
            assert.strictEqual(answer.resultId, 'compiler:7');
            assert.strictEqual(answer.result.errors[0].code, 'NOT_FOUND');
        }
    });

    test('an edit makes the previous answer stale rather than reusable', async () => {
        const test = harness();
        test.tier.setCompiler('/a.jar');
        await test.settle();
        test.tier.requestDiagnostics(document({ version: 1 }));
        test.clock.fire();
        await test.settle();

        assert.strictEqual(test.tier.requestDiagnostics(document({ version: 2 })).kind, 'pending');
    });

    test('an answer for a version the user has typed past is discarded', async () => {
        // The adapter is not asked to cancel: its queue is FIFO by design and a
        // parse is milliseconds, so the stale result is simply dropped.
        let release: ((result: AnalyzeResult) => void) | undefined;
        const test = harness({
            analyze: () =>
                new Promise<AnalyzeResult>((resolve) => {
                    release = resolve;
                }),
        });
        test.tier.setCompiler('/a.jar');
        await test.settle();

        test.tier.requestDiagnostics(document({ version: 1 }));
        test.clock.fire();
        // The user keeps typing while that analysis is in flight.
        test.tier.requestDiagnostics(document({ version: 2 }));
        release?.(analyzeResult('/w/Test.mj'));
        await test.settle();

        assert.deepStrictEqual(test.ready, [], 'a superseded answer must not be announced');
        assert.strictEqual(test.tier.requestDiagnostics(document({ version: 2 })).kind, 'pending');
    });

    test('a newer version withdraws the analysis still queued for the older one (#34)', async () => {
        const test = harness({
            analyze: () =>
                new Promise<AnalyzeResult>(() => {
                    /* queued behind a hanging parse */
                }),
        });
        test.tier.setCompiler('/a.jar');
        await test.settle();

        test.tier.requestDiagnostics(document({ version: 1 }));
        test.clock.fire();
        assert.strictEqual(test.analyses[0].wanted(), true);
        test.tier.requestDiagnostics(document({ version: 2 }));
        test.clock.fire();

        assert.strictEqual(test.analyses[0].wanted(), false, 'the supervisor skips it instead of running it');
        assert.strictEqual(test.analyses[1].wanted(), true);
    });

    test('the compiler path reaches the analysis, so the right process answers', async () => {
        const test = harness();
        test.tier.setCompiler('/students/classes');
        await test.settle();

        test.tier.requestDiagnostics(document());
        test.clock.fire();
        await test.settle();

        assert.strictEqual(test.analyses[0].compilerPath, '/students/classes');
    });
});

suite('compiler tier, when the compiler misbehaves', () => {
    test('one failed analysis is reported but does not hand the file back to ANTLR', async () => {
        // A timeout can come from the one program being typed, and the next
        // version may well be fine.
        const test = harness({ analyze: () => Promise.reject(new Error('mj/analyze did not answer in 5000 ms')) });
        test.tier.setCompiler('/a.jar');
        await test.settle();

        test.tier.requestDiagnostics(document({ version: 1 }));
        test.clock.fire();
        await test.settle();

        assert.strictEqual(test.tier.tier, 'compiler');
        assert.match(test.tier.tierState.detail, /the last analysis failed: mj\/analyze did not answer/);
        assert.deepStrictEqual(test.ready, ['file:///w/Test.mj'], 'the client is told to pull again either way');
        // And the next version is attempted rather than written off.
        assert.strictEqual(test.tier.requestDiagnostics(document({ version: 2 })).kind, 'pending');
        assert.strictEqual(test.clock.scheduledCount, 1);
    });

    test('a supervisor that has given up hands the file back to ANTLR', async () => {
        // Only this one is fatal: the supervisor has already stopped replacing the
        // process, so there is nothing left to wait for.
        const unavailable = new Error('the adapter for /a.jar is unavailable: 4 failures within 60000 ms');
        unavailable.name = 'AdapterUnavailableError';
        const test = harness({ analyze: () => Promise.reject(unavailable) });
        test.tier.setCompiler('/a.jar');
        await test.settle();

        test.tier.requestDiagnostics(document());
        test.clock.fire();
        await test.settle();

        assert.strictEqual(test.tier.tier, 'antlr');
        assert.match(test.tier.tierState.detail, /is unavailable/);
        assert.strictEqual(test.tier.requestDiagnostics(document({ version: 2 })).kind, 'antlr');
    });

    test('a failed version is not re-analysed when the client pulls it again', async () => {
        // The failure triggers a refresh; re-pulling the same version must not
        // schedule the same failing analysis again, or it loops forever.
        const test = harness({ analyze: () => Promise.reject(new Error('boom')) });
        test.tier.setCompiler('/a.jar');
        await test.settle();

        test.tier.requestDiagnostics(document({ version: 1 }));
        test.clock.fire();
        await test.settle();

        assert.strictEqual(test.tier.requestDiagnostics(document({ version: 1 })).kind, 'pending');
        assert.strictEqual(test.clock.scheduledCount, 0);
        assert.strictEqual(test.analyses.length, 1);
    });

    test('a timed-out version is retried, so a hanging parser reaches the restart budget', async () => {
        const timeout = new Error('mj/analyze did not answer in 5000 ms');
        timeout.name = 'AdapterTimeoutError';
        const test = harness({ analyze: () => Promise.reject(timeout) });
        test.tier.setCompiler('/a.jar');
        await test.settle();

        test.tier.requestDiagnostics(document({ version: 1 }));
        test.clock.fire();
        await test.settle();

        test.tier.requestDiagnostics(document({ version: 1 }));
        assert.strictEqual(test.clock.scheduledCount, 1);
    });

    test('an analysis of the previous compiler neither answers nor rules out the next one', async () => {
        const unavailable = new Error('the adapter for /a.jar is unavailable');
        unavailable.name = 'AdapterUnavailableError';
        let failA!: (error: Error) => void;
        const test = harness({
            analyze: (compilerPath, request) =>
                compilerPath === '/a.jar'
                    ? new Promise((_resolve, reject) => {
                          failA = reject;
                      })
                    : Promise.resolve(analyzeResult(request.path)),
        });
        test.tier.setCompiler('/a.jar');
        await test.settle();
        test.tier.requestDiagnostics(document());
        test.clock.fire();
        await test.settle();

        test.tier.setCompiler('/b.jar');
        await test.settle();
        test.tier.requestDiagnostics(document());
        failA(unavailable);
        await test.settle();

        assert.strictEqual(test.tier.tier, 'compiler', '/b.jar must not be ruled out by /a.jar giving up');
    });
});

suite('compiler tier, milestones', () => {
    test('the row the compiler is at reaches the client with the tier', async () => {
        const test = harness();
        test.tier.setCompiler('/a.jar');
        await test.settle();

        assert.strictEqual(test.tier.row, 'code');
        assert.strictEqual(test.tier.tierState.milestone, 'code');
    });

    test('the row is null while unprobed, not the bottom row', async () => {
        // Optimistic-while-checking is the scoped hard rule, and it applies to the
        // row as well: naming `nothing` for the ~300 ms before the probe answers
        // would tell a student their compiler is empty and then take it back.
        const test = harness();
        test.tier.setCompiler('/a.jar');
        assert.strictEqual(test.tier.row, null);
        assert.strictEqual(test.tier.tierState.milestone, null);

        await test.settle();
        assert.strictEqual(test.tier.row, 'code');
    });

    test('a Tab-less compiler stays on the compiler tier and says what is standing in', async () => {
        const test = harness({
            probe: () =>
                Promise.resolve(
                    probeResult({
                        'ssw.mj.impl.Tab': false,
                        'ssw.mj.impl.Code': false,
                    }),
                ),
        });
        test.tier.setCompiler('/mine/target/classes');
        await test.settle();

        // Diagnostics are still theirs - their scanner and parser produced them -
        // so the tier does not degrade. What changes is that the reference jar
        // answering for Tab is named rather than left invisible.
        assert.strictEqual(test.tier.tier, 'compiler');
        assert.strictEqual(test.tier.row, 'parser');
        assert.deepStrictEqual(test.tier.tierState.backfilled, ['ssw.mj.impl.Tab', 'ssw.mj.impl.Code']);
    });

    test('nothing is reported as standing in for a complete compiler', async () => {
        const test = harness();
        test.tier.setCompiler('/a.jar');
        await test.settle();

        assert.strictEqual(test.tier.tierState.backfilled, undefined);
    });

    test('a row below Parser hands the syntax back to the grammar, and names the row', async () => {
        // `Pipeline.analyze` constructs a parser and parses; there is nothing to
        // run without one. Not a defect - the row is real and named - but the
        // ANTLR tier answers for syntax. The scanner still answers for lexical errors.
        const test = harness({
            probe: () =>
                Promise.resolve(
                    probeResult({
                        'ssw.mj.impl.Parser': false,
                        'ssw.mj.impl.Tab': false,
                        'ssw.mj.impl.Code': false,
                    }),
                ),
        });
        test.tier.setCompiler('/mine/target/classes');
        await test.settle();

        assert.strictEqual(test.tier.tier, 'antlr');
        assert.strictEqual(test.tier.row, 'scanner');
        assert.match(test.tier.tierState.detail, /is at Scanner/);
        assert.match(test.tier.tierState.detail, /needs ssw\.mj\.impl\.Parser/);
        assert.match(test.tier.tierState.detail, /Lexical errors come from your Scanner\.$/);
        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'pending', 'a scan, not an analysis');
        test.clock.fire();
        await test.settle();
        assert.strictEqual(test.analyses.length, 0);
    });

    test('below Parser on the course handout, the stub that stops it is named, not asked for', async () => {
        // All four classes present - the handout's stubs - and the behaviour
        // checks failing from the parser up. "Needs ssw.mj.impl.Parser" would
        // send the student looking for a file they already have.
        const test = harness({
            probe: () =>
                Promise.resolve({
                    ...probeResult(),
                    behaviour: {
                        scanner: true,
                        parser: false,
                        recovery: false,
                        tab: false,
                        code: false,
                        details: { parser: 'threw ssw.mj.Errors$PanicMode' },
                    },
                }),
        });
        test.tier.setCompiler('/mine/target/classes');
        await test.settle();

        assert.strictEqual(test.tier.tier, 'antlr');
        assert.strictEqual(test.tier.row, 'scanner');
        assert.match(test.tier.tierState.detail, /your Parser does not parse yet/);
        assert.doesNotMatch(test.tier.tierState.detail, /needs ssw\.mj\.impl\.Parser/);
        assert.deepStrictEqual(test.tier.tierState.unfinished, [
            'ssw.mj.impl.Parser',
            'ssw.mj.impl.Tab',
            'ssw.mj.impl.Code',
        ]);
        assert.strictEqual(test.tier.tierState.recovers, undefined, 'meaningless below the parser row');
    });

    test('a parser without error recovery is said so, beside its row', async () => {
        const test = harness({
            probe: () =>
                Promise.resolve({
                    ...probeResult(),
                    behaviour: {
                        scanner: true,
                        parser: true,
                        recovery: false,
                        tab: false,
                        code: false,
                        details: { recovery: 'threw ssw.mj.Errors$PanicMode' },
                    },
                }),
        });
        test.tier.setCompiler('/mine/target/classes');
        await test.settle();

        assert.strictEqual(test.tier.tier, 'compiler');
        assert.strictEqual(test.tier.row, 'parser');
        assert.strictEqual(test.tier.tierState.recovers, false);
        assert.deepStrictEqual(test.tier.tierState.unfinished, ['ssw.mj.impl.Tab', 'ssw.mj.impl.Code']);
        assert.strictEqual(test.tier.tierState.backfilled, undefined, 'a stub shadows the jar');
    });

    test('a compiler found but unrunnable is not reported as an empty one', async () => {
        // "Compiler found, infrastructure missing". The student has built all four
        // classes and none of them can run, because javassist and gson are not on
        // the classpath - measured as `NoClassDefFoundError:
        // javassist/NotFoundException`, once per debounce. The row has to survive
        // into the message or the advice becomes "write more code".
        const probe = probeResult();
        probe.libraries = { javassist: false, gson: false };
        const test = harness({ probe: () => Promise.resolve(probe) });
        test.tier.setCompiler('/mine/target/classes');
        await test.settle();

        assert.strictEqual(test.tier.tier, 'antlr');
        assert.strictEqual(test.tier.row, 'code', 'they built all four classes');
        assert.match(test.tier.tierState.detail, /found a compiler at/);
        assert.match(test.tier.tierState.detail, /javassist, gson/);
        assert.match(test.tier.tierState.detail, /not something you write/);
    });

    test('the row is dropped when the compiler changes, before the new probe answers', async () => {
        const test = harness({
            probe: (path) =>
                Promise.resolve(
                    path === '/tabless'
                        ? probeResult({ 'ssw.mj.impl.Tab': false, 'ssw.mj.impl.Code': false })
                        : probeResult(),
                ),
        });

        test.tier.setCompiler('/a.jar');
        await test.settle();
        assert.strictEqual(test.tier.row, 'code');

        test.tier.setCompiler('/tabless');
        assert.strictEqual(test.tier.row, null, 'the old row must not outlive its compiler');
        await test.settle();
        assert.strictEqual(test.tier.row, 'parser');
    });

    test('a row change is published even when the tier and the reason are unchanged', async () => {
        // A student who writes Tab and rebuilds has the same compiler at the same
        // path answering on the same tier. Deduplicating on tier and detail alone
        // would leave the status bar naming the milestone they just left.
        let hasTab = false;
        const test = harness({
            probe: () =>
                Promise.resolve(
                    probeResult({
                        'ssw.mj.impl.Tab': hasTab,
                        'ssw.mj.impl.Code': false,
                    }),
                ),
        });

        test.tier.setCompiler('/mine/target/classes');
        await test.settle();
        const before = test.tiers.length;
        assert.strictEqual(test.tier.row, 'parser');

        hasTab = true;
        test.tier.setCompiler(null);
        test.tier.setCompiler('/mine/target/classes');
        await test.settle();

        assert.strictEqual(test.tier.row, 'tab');
        assert.ok(test.tiers.length > before, 'the new row has to reach the client');
        assert.strictEqual(test.tiers[test.tiers.length - 1].milestone, 'tab');
    });
});

suite('compiler tier, housekeeping', () => {
    test('a closed document is forgotten, cache and pending timer both', async () => {
        const test = harness();
        test.tier.setCompiler('/a.jar');
        await test.settle();
        test.tier.requestDiagnostics(document());
        test.clock.fire();
        await test.settle();

        test.tier.forget('file:///w/Test.mj');

        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'pending', 'the cached answer is gone');
        test.tier.requestDiagnostics(document({ uri: 'file:///w/Other.mj' }));
        test.tier.forget('file:///w/Other.mj');
        test.clock.fire();
        await test.settle();
        assert.strictEqual(
            test.analyses.filter((entry) => entry.path === '/w/Test.mj').length,
            2,
            'a forgotten document does not keep a timer running',
        );
    });

    test('disposing stops answering and cancels the queued work', async () => {
        const test = harness();
        test.tier.setCompiler('/a.jar');
        await test.settle();
        test.tier.requestDiagnostics(document());

        test.tier.dispose();
        test.clock.fire();
        await test.settle();

        assert.strictEqual(test.analyses.length, 0);
        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'antlr');
    });

    test('a compiler that changes mid-flight does not get the old one`s verdict', async () => {
        let release: ((probe: ProbeResult) => void) | undefined;
        const test = harness({
            probe: (path) =>
                path === '/slow.jar'
                    ? new Promise<ProbeResult>((resolve) => {
                          release = resolve;
                      })
                    : Promise.resolve(probeResult()),
        });

        test.tier.setCompiler('/slow.jar');
        test.tier.setCompiler('/fast.jar');
        await test.settle();
        assert.strictEqual(test.tier.tierState.detail, '/fast.jar');

        // The slow probe finally answers, for a compiler nobody is using now.
        release?.(probeResult({}, false));
        await test.settle();

        assert.strictEqual(test.tier.tier, 'compiler');
        assert.strictEqual(test.tier.tierState.detail, '/fast.jar');
    });
});

/**
 * A probe that answers differently each time it is asked.
 *
 * The whole subject of this suite is a compiler whose *path* does not change
 * while its contents do, so a fixed probe cannot express any of it. The last
 * result repeats once the list runs out.
 */
function changingProbe(results: readonly ProbeResult[]): () => Promise<ProbeResult> {
    let asked = 0;
    return () => {
        const result = results[Math.min(asked, results.length - 1)];
        asked++;
        return Promise.resolve(result);
    };
}

/** A row is written as the classes it is missing, as elsewhere in this file. */
const AT_SCANNER = {
    'ssw.mj.impl.Parser': false,
    'ssw.mj.impl.Tab': false,
    'ssw.mj.impl.Code': false,
};
const AT_PARSER = { 'ssw.mj.impl.Tab': false, 'ssw.mj.impl.Code': false };
const AT_TAB = { 'ssw.mj.impl.Code': false };

suite('compiler tier, a rebuilt compiler', () => {
    test('the loader is dropped before the compiler is asked what it is now', async () => {
        // Order is the whole content of a reload: probing first would decide the
        // row off the build that has just been replaced.
        const test = harness();
        test.tier.setCompiler('/w/target/classes');
        await test.settle();
        test.calls.length = 0;

        test.tier.compilerRebuilt();
        test.clock.fire();
        await test.settle();

        assert.deepStrictEqual(test.calls, [
            'clearFailures /w/target/classes',
            'recycle /w/target/classes',
            'probe /w/target/classes',
        ]);
    });

    test('one build is one reload, however many files it writes', async () => {
        // `javac` writes a class file per class, and a watcher reports each one.
        const test = harness();
        test.tier.setCompiler('/w/target/classes');
        await test.settle();

        test.tier.compilerRebuilt();
        test.tier.compilerRebuilt();
        test.tier.compilerRebuilt();
        assert.strictEqual(test.clock.scheduledCount, 1, 'the earlier windows are cancelled');

        test.clock.fire();
        await test.settle();
        assert.deepStrictEqual(test.recycles, ['/w/target/classes']);
    });

    test('two overlapping reloads: the newer probe decides, not the one that answers last (#41)', async () => {
        // Reload 1 probes a half-written build; a second burst of class files starts reload 2
        // before that probe answers. Reload 1's stale "Scanner row" must not rule out the compiler.
        const answers: Array<(result: ProbeResult) => void> = [];
        let initial = true;
        const test = harness({
            probe: () => {
                if (initial) {
                    initial = false;
                    return Promise.resolve(probeResult(AT_PARSER));
                }
                return new Promise((resolve) => answers.push(resolve));
            },
        });
        test.tier.setCompiler('/w/target/classes');
        await test.settle();

        test.tier.compilerRebuilt();
        test.clock.fire();
        await test.settle();
        test.tier.compilerRebuilt();
        test.clock.fire();
        await test.settle();
        assert.strictEqual(answers.length, 2, 'both reloads are probing');

        answers[1](probeResult(AT_PARSER));
        await test.settle();
        answers[0](probeResult(AT_SCANNER));
        await test.settle();

        assert.strictEqual(test.tier.tier, 'compiler');
        assert.strictEqual(test.tier.row, 'parser');
        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'pending', 'not handed to ANTLR');
        assert.strictEqual(test.tier.tierState.reloading, undefined);
    });

    test('a stale reload does not stop the spinner while a newer one is still recycling (#41)', async () => {
        const recycles: Array<() => void> = [];
        const test = harness({ recycle: () => new Promise<void>((resolve) => recycles.push(resolve)) });
        test.tier.setCompiler('/w/target/classes');
        await test.settle();

        test.tier.compilerRebuilt();
        test.clock.fire();
        await test.settle();
        test.tier.compilerRebuilt();
        test.clock.fire();
        await test.settle();

        recycles[0]();
        await test.settle();
        assert.strictEqual(test.tier.tierState.reloading, true, 'reload 2 is still recycling');
        recycles[1]();
        await test.settle();
        assert.strictEqual(test.tier.tierState.reloading, undefined);
        assert.strictEqual(test.tier.tier, 'compiler');
    });

    test('a rebuild lifts a rule-out that only the setting could lift before', async () => {
        // A Scanner-row student writes a parser and rebuilds; the rule-out must lift without a setting change.
        const test = harness({
            probe: changingProbe([probeResult(AT_SCANNER), probeResult(AT_PARSER)]),
        });
        test.tier.setCompiler('/w/target/classes');
        await test.settle();
        assert.strictEqual(test.tier.tier, 'antlr');
        assert.strictEqual(test.tier.row, 'scanner');

        test.tier.compilerRebuilt();
        test.clock.fire();
        await test.settle();

        assert.strictEqual(test.tier.tier, 'compiler');
        assert.strictEqual(test.tier.row, 'parser');
        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'pending');
    });

    test('the row can change without the path changing, and it is republished', async () => {
        const test = harness({
            probe: changingProbe([probeResult(AT_PARSER), probeResult(AT_TAB)]),
        });
        test.tier.setCompiler('/w/target/classes');
        await test.settle();
        assert.deepStrictEqual(test.tier.tierState.backfilled, ['ssw.mj.impl.Tab', 'ssw.mj.impl.Code']);

        test.tier.compilerRebuilt();
        test.clock.fire();
        await test.settle();

        assert.strictEqual(test.tier.row, 'tab');
        assert.deepStrictEqual(
            test.tier.tierState.backfilled,
            ['ssw.mj.impl.Code'],
            'and the Tab that was being stood in for is the student`s own now',
        );
    });

    test('the previous build`s answers are not handed out again', async () => {
        const test = harness();
        test.tier.setCompiler('/w/target/classes');
        await test.settle();

        test.tier.requestDiagnostics(document());
        test.clock.fire();
        await test.settle();
        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'fresh');

        test.tier.compilerRebuilt();
        test.clock.fire();
        await test.settle();

        // Same document, same version, different compiler behind it.
        assert.strictEqual(
            test.tier.requestDiagnostics(document()).kind,
            'pending',
            'the cached analysis belongs to a compiler that no longer exists',
        );
    });

    test('a reload asks the client to pull again', async () => {
        // With pull diagnostics there is no second chance: the answers were thrown
        // away and nothing else would ask for new ones.
        const test = harness();
        test.tier.setCompiler('/w/target/classes');
        await test.settle();
        const before = test.invalidations.length;

        test.tier.compilerRebuilt();
        test.clock.fire();
        await test.settle();

        assert.strictEqual(test.invalidations.length, before + 1);
    });

    test('nothing is analysed while a reload recycles or probes (#55)', async () => {
        const recycles: Array<() => void> = [];
        const answers: Array<(result: ProbeResult) => void> = [];
        let initial = true;
        const test = harness({
            recycle: () => new Promise<void>((resolve) => recycles.push(resolve)),
            probe: () => {
                if (initial) {
                    initial = false;
                    return Promise.resolve(probeResult());
                }
                return new Promise((resolve) => answers.push(resolve));
            },
        });
        test.tier.setCompiler('/w/target/classes');
        await test.settle();
        test.tier.compilerRebuilt();
        test.clock.fire();
        await test.settle();

        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'pending', 'while recycling');
        test.clock.fire();
        recycles[0]();
        await test.settle();
        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'pending', 'while probing');
        test.clock.fire();
        await test.settle();
        assert.deepStrictEqual(test.analyses, []);

        answers[0](probeResult());
        await test.settle();
        test.tier.requestDiagnostics(document());
        test.clock.fire();
        await test.settle();
        assert.strictEqual(test.analyses.length, 1, 'analysed once the new row is known');
    });

    test('a reload that ends ruled out asks once, not twice', async () => {
        // `ruleOut` invalidates on its own behalf - it has just handed the file to
        // the ANTLR tier - so a reload that ends there must not invalidate again.
        // Two refreshes for one rebuild makes the client pull twice for an answer
        // that did not change between them.
        const test = harness({
            probe: changingProbe([probeResult(AT_PARSER), probeResult(AT_SCANNER)]),
        });
        test.tier.setCompiler('/w/target/classes');
        await test.settle();
        assert.strictEqual(test.tier.tier, 'compiler');
        const before = test.invalidations.length;

        test.tier.compilerRebuilt();
        test.clock.fire();
        await test.settle();

        assert.strictEqual(test.tier.tier, 'antlr', 'the rebuild dropped it below the parser row');
        assert.strictEqual(test.invalidations.length, before + 1);
    });

    test('the status bar says a reload is happening, and then stops saying it', async () => {
        const test = harness();
        test.tier.setCompiler('/w/target/classes');
        await test.settle();
        test.tiers.length = 0;

        test.tier.compilerRebuilt();
        test.clock.fire();

        assert.strictEqual(test.tiers[0].reloading, true, 'the spinner goes up immediately');
        assert.strictEqual(test.tiers[0].tier, 'compiler', 'and the ANTLR tier does not get a turn');

        await test.settle();
        const settled = test.tiers[test.tiers.length - 1];
        assert.strictEqual(settled.reloading, undefined, 'and comes down when the probe answers');
        assert.strictEqual(settled.detail, '/w/target/classes');
    });

    test('a recycle that fails does not stop the reload', async () => {
        // A process that cannot be recycled is replaced, and a replacement reads
        // the classpath from scratch - which is what the recycle was for.
        const test = harness({ recycle: () => Promise.reject(new Error('the process is gone')) });
        test.tier.setCompiler('/w/target/classes');
        await test.settle();
        test.calls.length = 0;

        test.tier.compilerRebuilt();
        test.clock.fire();
        await test.settle();

        assert.deepStrictEqual(test.probes, ['/w/target/classes', '/w/target/classes']);
        assert.strictEqual(test.tier.tier, 'compiler');
        assert.strictEqual(test.tier.tierState.reloading, undefined);
    });

    test('a rebuild of the compiler being replaced is dropped', async () => {
        const test = harness();
        test.tier.setCompiler('/w/target/classes');
        await test.settle();

        test.tier.compilerRebuilt();
        test.tier.setCompiler('/opt/MicroJava.jar');
        test.clock.fire();
        await test.settle();

        assert.deepStrictEqual(test.recycles, [], 'nothing is recycled for a compiler nobody uses');
        assert.strictEqual(test.tier.tierState.detail, '/opt/MicroJava.jar');
        assert.strictEqual(test.tier.tierState.reloading, undefined);
    });

    test('a rebuild with no compiler configured is a no-op', () => {
        // Nothing to recycle, and *finding* a compiler is the path notification`s
        // job - a `.class` file appearing under a folder nobody pointed at is not
        // this event.
        const test = harness();
        test.tier.setCompiler(null, ['/w/MicroJava.jar']);

        test.tier.compilerRebuilt();

        assert.strictEqual(test.clock.scheduledCount, 0);
        assert.deepStrictEqual(test.recycles, []);
        assert.deepStrictEqual(test.probes, []);
    });

    test('a rebuild after dispose is a no-op', async () => {
        const test = harness();
        test.tier.setCompiler('/w/target/classes');
        await test.settle();

        test.tier.dispose();
        test.tier.compilerRebuilt();
        test.clock.fire();
        await test.settle();

        assert.deepStrictEqual(test.recycles, []);
    });
});

suite('compiler tier, the analysis a rename acts on', () => {
    test('names the version it was analysed at, and a newer edit does not move it', async () => {
        // Rename refuses unless this matches the live buffer. An analysis one
        // keystroke old is fine for hover; for a rename it is edits at the wrong
        // offsets.
        const test = harness();
        test.tier.setCompiler('/a.jar');
        await test.settle();
        assert.strictEqual(test.tier.analysedVersion('file:///w/Test.mj'), undefined, 'nothing analysed yet');

        test.tier.requestDiagnostics(document({ version: 1 }));
        test.clock.fire();
        await test.settle();
        assert.strictEqual(test.tier.analysedVersion('file:///w/Test.mj'), 1);

        test.tier.requestDiagnostics(document({ version: 2 }));
        assert.strictEqual(test.tier.analysedVersion('file:///w/Test.mj'), 1, 'still the old one while 2 is pending');
        assert.ok(test.tier.analysisFor('file:///w/Test.mj'), 'which hover may keep using');

        test.clock.fire();
        await test.settle();
        assert.strictEqual(test.tier.analysedVersion('file:///w/Test.mj'), 2);
    });
});

suite('compiler tier, the token view', () => {
    test('at the Scanner row the scanner still answers for tokens', async () => {
        // The whole point of the view: below `parser` there is nothing to analyse
        // with, but the student's scanner is theirs and it works.
        const test = harness({ probe: () => Promise.resolve(scannerRowProbe()) });
        test.tier.setCompiler('/mine/target/classes');
        await test.settle();

        assert.strictEqual(test.tier.tier, 'antlr', 'for syntax');
        const answer = await test.tier.scan(document());
        assert.strictEqual(answer.kind, 'tokens');
        assert.ok(test.calls.includes('scan /mine/target/classes'));
    });

    test("the token view's scan carries its caller's wanted, so a stale one is skipped (#54)", async () => {
        const test = harness({ probe: () => Promise.resolve(scannerRowProbe()) });
        test.tier.setCompiler('/mine/target/classes');
        await test.settle();

        let wanted = true;
        await test.tier.scan(document(), undefined, () => wanted);
        wanted = false;
        assert.strictEqual(test.scanWanted[0](), false);
    });

    test('a newer version withdraws the scan still queued for the older one (#54)', async () => {
        const test = harness({
            probe: () => Promise.resolve(scannerRowProbe()),
            scan: () =>
                new Promise<ScanResult>(() => {
                    /* queued behind a looping scanner */
                }),
        });
        test.tier.setCompiler('/mine/target/classes');
        await test.settle();

        test.tier.requestDiagnostics(document({ version: 1 }));
        test.clock.fire();
        assert.strictEqual(test.scanWanted[0](), true);
        test.tier.requestDiagnostics(document({ version: 2 }));
        test.clock.fire();

        assert.strictEqual(test.scanWanted[0](), false, 'the supervisor skips it instead of running it');
        assert.strictEqual(test.scanWanted[1](), true);
    });

    test("a stub scanner is not asked, and the answer says why in the status bar's words", async () => {
        const test = harness({
            probe: () =>
                Promise.resolve({
                    ...probeResult(),
                    behaviour: {
                        scanner: false,
                        parser: false,
                        recovery: false,
                        tab: false,
                        code: false,
                        details: { scanner: 'scanning a known-good program never reached eof' },
                    },
                }),
        });
        test.tier.setCompiler('/mine/target/classes');
        await test.settle();

        const answer = await test.tier.scan(document());
        assert.deepStrictEqual(answer, { kind: 'unavailable', why: test.tier.tierState.detail });
        assert.match(test.tier.tierState.detail, /Scanner does not produce tokens yet/);
        assert.ok(!test.calls.some((call) => call.startsWith('scan')));
    });

    test('nothing is scanned while the probe is out, or with a broken classpath', async () => {
        const test = harness({ probe: () => Promise.resolve(probeResult({}, false)) });
        test.tier.setCompiler('/a.jar');
        assert.strictEqual((await test.tier.scan(document())).kind, 'unavailable', 'unprobed');

        await test.settle();
        const answer = await test.tier.scan(document());
        assert.strictEqual(answer.kind, 'unavailable');
        assert.match(answer.kind === 'unavailable' ? answer.why : '', /missing/);
        assert.ok(!test.calls.some((call) => call.startsWith('scan')));
    });

    test('a supervisor that gave up during a scan stops further scans, until the compiler changes', async () => {
        const unavailable = new Error('the adapter for /a.jar is unavailable: 4 failures within 60000 ms');
        unavailable.name = 'AdapterUnavailableError';
        let fail = true;
        const test = harness({
            scan: (compilerPath) => (fail ? Promise.reject(unavailable) : Promise.resolve(scanResult(compilerPath))),
        });
        test.tier.setCompiler('/a.jar');
        await test.settle();

        const failed = await test.tier.scan(document());
        assert.match(failed.kind === 'unavailable' ? failed.why : '', /the scan failed: .*unavailable/);
        await test.tier.scan(document());
        assert.strictEqual(test.calls.filter((call) => call.startsWith('scan')).length, 1, 'not asked again');

        fail = false;
        test.tier.setCompiler('/b.jar');
        await test.settle();
        assert.strictEqual((await test.tier.scan(document())).kind, 'tokens');
    });

    test('a scan that fails otherwise is reported and the next one is still tried', async () => {
        let fail = true;
        const test = harness({
            scan: (compilerPath) =>
                fail
                    ? Promise.reject(new Error('mj/scan did not answer in 5000 ms'))
                    : Promise.resolve(scanResult(compilerPath)),
        });
        test.tier.setCompiler('/a.jar');
        await test.settle();

        assert.strictEqual((await test.tier.scan(document())).kind, 'unavailable');
        fail = false;
        assert.strictEqual((await test.tier.scan(document())).kind, 'tokens');
        assert.strictEqual(test.tier.tier, 'compiler', 'a failed scan does not touch the diagnostics tier');
    });
});

suite('compiler tier, lexical errors at the Scanner row', () => {
    function lexicalScan(path: string): ScanResult {
        return {
            ...scanResult(path),
            errors: [{ line: 1, col: 9, message: 'invalid symbol #', code: 'INVALID_CHAR', argument: '#' }],
            errorCount: 1,
        };
    }

    test("a pull is answered by a debounced scan, never an analysis, with the scanner's errors", async () => {
        const test = harness({
            probe: () => Promise.resolve(scannerRowProbe()),
            scan: () => Promise.resolve(lexicalScan('/w/Test.mj')),
        });
        test.tier.setCompiler('/mine/target/classes');
        await test.settle();

        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'pending');
        test.tier.requestDiagnostics(document({ version: 2 }));
        test.clock.fire();
        await test.settle();
        assert.strictEqual(test.calls.filter((call) => call.startsWith('scan')).length, 1, 'version 1 was superseded');
        assert.strictEqual(test.analyses.length, 0);
        assert.deepStrictEqual(test.ready, ['file:///w/Test.mj']);

        const answer = test.tier.requestDiagnostics(document({ version: 2 }));
        assert.deepStrictEqual(
            answer.kind === 'lexical' ? answer.result.errors.map((error) => error.code) : answer.kind,
            ['INVALID_CHAR'],
        );
        assert.strictEqual(
            test.tier.requestDiagnostics(document({ version: 3 })).kind,
            'pending',
            'an edit scans again',
        );
    });

    test('a stub scanner is not asked: the grammar keeps the lexical errors too', async () => {
        const test = harness({
            probe: () =>
                Promise.resolve({
                    ...probeResult(),
                    behaviour: {
                        scanner: false,
                        parser: false,
                        recovery: false,
                        tab: false,
                        code: false,
                        details: { scanner: 'scanning a known-good program never reached eof' },
                    },
                }),
        });
        test.tier.setCompiler('/mine/target/classes');
        await test.settle();

        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'antlr');
        assert.doesNotMatch(test.tier.tierState.detail, /Lexical errors/);
    });

    test('a supervisor that gave up hands the lexical errors back to the grammar', async () => {
        const unavailable = new Error('the adapter is unavailable');
        unavailable.name = 'AdapterUnavailableError';
        const test = harness({
            probe: () => Promise.resolve(scannerRowProbe()),
            scan: () => Promise.reject(unavailable),
        });
        test.tier.setCompiler('/mine/target/classes');
        await test.settle();

        test.tier.requestDiagnostics(document());
        test.clock.fire();
        await test.settle();
        assert.deepStrictEqual(test.ready, ['file:///w/Test.mj'], 'the client re-pulls');
        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'antlr');
    });

    test('a timeout is asked again on the next pull; any other failure waits for the next edit', async () => {
        const timeout = new Error('mj/scan did not answer');
        timeout.name = 'AdapterTimeoutError';
        let failure: Error = timeout;
        const test = harness({ probe: () => Promise.resolve(scannerRowProbe()), scan: () => Promise.reject(failure) });
        test.tier.setCompiler('/mine/target/classes');
        await test.settle();

        test.tier.requestDiagnostics(document());
        test.clock.fire();
        await test.settle();
        test.tier.requestDiagnostics(document());
        assert.strictEqual(test.clock.scheduledCount, 1, 'rescheduled after a timeout');

        failure = new Error('the scanner answered nonsense');
        test.clock.fire();
        await test.settle();
        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'pending');
        assert.strictEqual(test.clock.scheduledCount, 0, 'not rescheduled: it would fail the same way');
    });

    test('a rebuilt scanner scans again, though the buffer did not change', async () => {
        const test = harness({ probe: () => Promise.resolve(scannerRowProbe()) });
        test.tier.setCompiler('/mine/target/classes');
        await test.settle();
        test.tier.requestDiagnostics(document());
        test.clock.fire();
        await test.settle();
        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'lexical');

        test.tier.compilerRebuilt();
        test.clock.fire();
        await test.settle();
        assert.strictEqual(
            test.tier.requestDiagnostics(document()).kind,
            'pending',
            "the old scanner's errors are gone",
        );
    });

    test('reaching the Parser row drops the scans: the compiler analyses again', async () => {
        let probe = scannerRowProbe();
        const test = harness({ probe: () => Promise.resolve(probe) });
        test.tier.setCompiler('/mine/target/classes');
        await test.settle();
        test.tier.requestDiagnostics(document());
        test.clock.fire();
        await test.settle();
        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'lexical');

        probe = probeResult();
        test.tier.compilerRebuilt();
        test.clock.fire();
        await test.settle();
        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'pending');
        test.clock.fire();
        await test.settle();
        assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'fresh');
    });
});

suite('compiler tier, the derivation tree', () => {
    test('pending until an analysis lands, then the last one, even after the buffer moved on', async () => {
        const test = harness();
        test.tier.setCompiler('/a.jar');
        await test.settle();

        assert.strictEqual(test.tier.derivation(document().uri).kind, 'pending');
        test.tier.requestDiagnostics(document());
        test.clock.fire();
        await test.settle();
        const fresh = test.tier.derivation(document().uri);
        assert.strictEqual(fresh.kind === 'fresh' ? fresh.version : null, 1);

        // Version 2 is typed but not analysed yet: the view keeps version 1's tree meanwhile.
        test.tier.requestDiagnostics(document({ version: 2 }));
        const kept = test.tier.derivation(document().uri);
        assert.strictEqual(kept.kind === 'fresh' ? kept.version : null, 1);
    });

    test('below the Parser row it says why, and nothing is analysed', async () => {
        const test = harness({ probe: () => Promise.resolve(scannerRowProbe()) });
        test.tier.setCompiler('/mine/target/classes');
        await test.settle();

        const answer = test.tier.derivation(document().uri);
        assert.match(answer.kind === 'unavailable' ? answer.why : '', /once your Parser parses/);
        assert.strictEqual(test.analyses.length, 0);
    });

    test("without a compiler, or with a broken classpath, the status bar's reason is the answer", async () => {
        const none = harness();
        none.tier.setCompiler(null);
        assert.deepStrictEqual(none.tier.derivation(document().uri), {
            kind: 'unavailable',
            why: 'no compiler configured',
        });

        const broken = harness({ probe: () => Promise.resolve(probeResult({}, false)) });
        broken.tier.setCompiler('/a.jar');
        await broken.settle();
        const answer = broken.tier.derivation(document().uri);
        assert.match(answer.kind === 'unavailable' ? answer.why : '', /missing/);
    });
});

suite('compiler tier, the bytecode view', () => {
    test('at the Parser row the derivation tree is there and the bytecode says why it is not', async () => {
        const test = harness({
            probe: () =>
                Promise.resolve({
                    ...probeResult(),
                    behaviour: { scanner: true, parser: true, recovery: true, tab: false, code: false, details: {} },
                }),
        });
        test.tier.setCompiler('/mine/target/classes');
        await test.settle();

        assert.strictEqual(test.tier.derivation(document().uri).kind, 'pending');
        const answer = test.tier.bytecode(document().uri);
        assert.match(answer.kind === 'unavailable' ? answer.why : '', /at \+ Code/);
    });

    test('at the Code row it answers from the last analysis, as the derivation tree does', async () => {
        const test = harness();
        test.tier.setCompiler('/a.jar');
        await test.settle();

        assert.strictEqual(test.tier.bytecode(document().uri).kind, 'pending');
        test.tier.requestDiagnostics(document());
        test.clock.fire();
        await test.settle();
        const fresh = test.tier.bytecode(document().uri);
        assert.strictEqual(fresh.kind === 'fresh' ? fresh.version : null, 1);
    });
});

suite('compiler tier, the analysis completion scopes from', () => {
    test('a crash or a panic does not replace the last whole symbol table, and a new compiler drops it', async () => {
        // Mid-edit is exactly when a student's parser crashes or panics; completion
        // must keep its scopes then, not fall back to the flat list on every keystroke.
        const program = { name: 'Test', kind: 'Prog' as const, type: null, level: 0, members: [] };
        const answers: Partial<AnalyzeResult>[] = [
            { symtab: { predeclared: [], program } },
            {
                symtab: null,
                crash: {
                    exception: 'java.lang.NullPointerException',
                    message: null,
                    frames: [],
                } as unknown as AnalyzeResult['crash'],
            },
            { symtab: { predeclared: [], program: { ...program, members: [] } }, panicked: true },
        ];
        const test = harness({ analyze: (_p, r) => Promise.resolve({ ...analyzeResult(r.path), ...answers.shift() }) });
        test.tier.setCompiler('/a.jar');
        await test.settle();
        const uri = 'file:///w/Test.mj';

        for (const version of [1, 2, 3]) {
            test.tier.requestDiagnostics(document({ version }));
            test.clock.fire();
            await test.settle();
            assert.strictEqual(
                test.tier.goodAnalysisFor(uri)?.symtab?.program,
                program,
                `still version 1's after version ${version}`,
            );
        }
        assert.strictEqual(test.tier.analysedVersion(uri), 3, 'while diagnostics did move on');

        test.tier.setCompiler('/b.jar');
        assert.strictEqual(test.tier.goodAnalysisFor(uri), null);
    });
});
