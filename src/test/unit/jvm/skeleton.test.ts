import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

import { capabilitiesOf } from '../../../adapter/capabilities';
import { AdapterConnection } from '../../../adapter/connection';
import { AnalyzeResult, joinEntries, missingEssentials, ProbeResult } from '../../../adapter/protocol';
import { Milestone } from '../../../shared/tier';
import { REPO_ROOT } from '../support/files';
import { ADAPTER_JAR, javaIsPresent } from '../support/jvm';

const SKELETON_OUT = path.join(REPO_ROOT, 'mjlsp', 'skeleton', 'out');

/**
 * The adapter against the real course handout (`week0`) and each graded submission laid over it,
 * on the handout's own lib jars with no MicroJava.jar. Built by `npm run build:skeleton`; skips without inputs.
 */

/** Whether each state's parser accepts a known-good program (the stub `Program()` throws PanicMode at 1:1). */
const PARSES: Record<string, boolean> = {
    week0: false,
    'P-1': false,
    'P-2': true,
    'P-3': true,
    'P-4': true,
    'P-5': true,
    'P-6': true,
};

/** The row and recovery flag each state has earned. */
const ROW: Record<string, Milestone> = {
    week0: 'nothing',
    'P-1': 'scanner',
    'P-2': 'parser',
    'P-3': 'parser',
    'P-4': 'tab',
    'P-5': 'code',
    'P-6': 'code',
};
const RECOVERS: Record<string, boolean> = {
    week0: false,
    'P-1': false,
    'P-2': false,
    'P-3': true,
    'P-4': true,
    'P-5': true,
    'P-6': true,
};

const STATES = Object.keys(PARSES).filter((state) => fs.existsSync(path.join(SKELETON_OUT, state)));

const LIBS = fs.existsSync(path.join(SKELETON_OUT, 'lib'))
    ? fs
          .readdirSync(path.join(SKELETON_OUT, 'lib'))
          .filter((name) => name.endsWith('.jar'))
          .map((name) => path.join(SKELETON_OUT, 'lib', name))
    : [];

const canRun = fs.existsSync(ADAPTER_JAR) && STATES.includes('week0') && LIBS.length > 0 && javaIsPresent();

const GOOD = 'program P { void main ( ) { } }';
/** One syntax error, at 1:33: a second name where `;` belongs. */
const BAD = 'program P { void main ( ) { int x x; } }';

/** Runs `use` against one state's adapter, and shuts the JVM down again. */
async function withState<T>(state: string, use: (adapter: AdapterConnection) => Promise<T>): Promise<T> {
    const adapter = AdapterConnection.start({
        adapterJar: ADAPTER_JAR,
        compilerPath: joinEntries([path.join(SKELETON_OUT, state), ...LIBS]),
        onLog: () => {},
        onStderr: () => {},
    });
    try {
        return await use(adapter);
    } finally {
        await adapter.shutdown().catch(() => {});
    }
}

function deepProbe(state: string): Promise<ProbeResult> {
    return withState(state, (adapter) => adapter.probe(true));
}

function analyze(state: string, source: string): Promise<AnalyzeResult> {
    return withState(state, (adapter) => adapter.analyze({ path: '/tmp/P.mj', source }));
}

suite('the course skeleton, week by week', () => {
    const probes = new Map<string, ProbeResult>();

    suiteSetup(async function () {
        if (!canRun) {
            this.skip();
        }
        this.timeout(15000 * STATES.length);
        for (const state of STATES) {
            probes.set(state, await deepProbe(state));
        }
    });

    test('every state holds all four impl classes and needs nothing beyond the handout', () => {
        // The premise of every other test here. If a future handout stops
        // shipping stubs, presence gating means something again.
        for (const [state, probe] of probes) {
            assert.strictEqual(probe.compiler.kind, 'directory', state);
            for (const cls of ['Scanner', 'Parser', 'Tab', 'Code']) {
                assert.strictEqual(probe.classes[`ssw.mj.impl.${cls}`], true, `${state} has ${cls}`);
            }
            assert.deepStrictEqual(missingEssentials(probe), [], `${state} runs on the handout's own lib/`);
        }
    });

    test('behaviour puts each state at the exercise it has finished', () => {
        // Was "presence reads every state as the full compiler" - the finding
        // that put 0.4.0 on hold. Presence still says `code` everywhere; the row
        // no longer listens to it alone.
        for (const [state, probe] of probes) {
            const capabilities = capabilitiesOf(probe);
            assert.strictEqual(capabilities.row, ROW[state], `${state} row`);
            assert.strictEqual(capabilities.recovers, RECOVERS[state], `${state} recovery`);
            assert.deepStrictEqual(capabilities.backfilled, [], `${state}: the stubs shadow the jar`);
        }
    });

    test('the stubs above the row are named as unfinished', () => {
        const week0 = probes.get('week0');
        assert.ok(week0);
        assert.deepStrictEqual(capabilitiesOf(week0).unfinished, [
            'ssw.mj.impl.Scanner',
            'ssw.mj.impl.Parser',
            'ssw.mj.impl.Tab',
            'ssw.mj.impl.Code',
        ]);
        assert.match(week0.behaviour?.details.scanner ?? '', /none token|eof/);
        assert.match(week0.behaviour?.details.parser ?? '', /PanicMode/);
    });

    test('the deep probe already tells a stub parser from a written one', () => {
        // The behavioural signal `milestones.test.ts` showed cannot exist with the
        // reference jar behind the student, and which does exist on the real
        // skeleton. Nothing consumes `traceNonEmpty` yet.
        for (const [state, probe] of probes) {
            assert.strictEqual(probe.tracing.parserLoads, true, `${state} parser loads`);
            assert.strictEqual(probe.tracing.traceNonEmpty, PARSES[state], `${state} parses`);
        }
    });
});

suite('the course skeleton, analysed', () => {
    suiteSetup(function () {
        if (!canRun) {
            this.skip();
        }
    });

    test('the stub parser panics, which is an answer and not a crash', async function () {
        // `Errors.PanicMode` is how the handout's parser stops on an error until
        // the recovery exercise. Reported as a crash it put a stack trace beside
        // every syntax error of every student in the first three weeks.
        this.timeout(20000);
        const result = await analyze('week0', GOOD);

        assert.strictEqual(result.crash, undefined);
        assert.strictEqual(result.panicked, true);
        assert.deepStrictEqual(
            result.errors.map((error) => error.code),
            ['TOKEN_EXPECTED'],
        );
    });

    test('a scanner that stops advancing is cut off at its first repeat', async function () {
        // The stub returns `none` at 1:1 forever; collecting to the 200,000 cap
        // cost 14.4 MB and up to 600 ms per keystroke.
        this.timeout(20000);
        const result = await analyze('week0', GOOD);

        assert.deepStrictEqual(
            result.tokens.map((token) => [token.kind, token.line, token.col]),
            [['none', 1, 1]],
        );
    });

    test('mj/scan: the stub says it stalled, the first exercise scans to eof with its lexical errors', async function () {
        // The token view's two cases on the real handout: week0 (row `nothing`)
        // and P-1, the Scanner exercise, whose row is `scanner` - no parser yet.
        if (!STATES.includes('P-1')) {
            this.skip();
        }
        this.timeout(40000);
        const stub = await withState('week0', (adapter) => adapter.scan({ path: '/tmp/P.mj', source: GOOD }));
        const scanned = await withState('P-1', (adapter) =>
            adapter.scan({ path: '/tmp/P.mj', source: 'program P # { }' }),
        );

        assert.strictEqual(stub.stopped, 'stalled');
        assert.strictEqual(stub.crash, undefined);
        assert.strictEqual(scanned.stopped, undefined, 'reached eof');
        assert.strictEqual(scanned.tokens.at(-1)?.kind, 'eof');
        assert.deepStrictEqual(
            scanned.errors.map((error) => [error.code, error.line, error.col]),
            [['INVALID_CHAR', 1, 11]],
        );
    });

    test('a parser without recovery panics on a syntax error, one with recovery does not', async function () {
        // P-2 is the parser exercise, P-3 the error-recovery one.
        if (!STATES.includes('P-2') || !STATES.includes('P-3')) {
            this.skip();
        }
        this.timeout(40000);
        const panicking = await analyze('P-2', BAD);
        const recovering = await analyze('P-3', BAD);

        for (const result of [panicking, recovering]) {
            assert.strictEqual(result.crash, undefined);
            assert.deepStrictEqual(
                result.errors.map((error) => [error.line, error.col]),
                [[1, 33]],
            );
        }
        assert.strictEqual(panicking.panicked, true, 'P-2 stops at the error');
        assert.strictEqual(recovering.panicked, undefined, 'P-3 recovers and parses on');
    });

    test('the instrumented classes are not written where the adapter was started', async function () {
        // The handout's TracingClassLoader writes them to the JVM's working directory (the workspace, if inherited).
        this.timeout(20000);
        const stray = path.join(process.cwd(), 'ssw');
        const before = fs.existsSync(stray);
        await analyze('week0', GOOD);

        assert.strictEqual(fs.existsSync(stray), before, 'no ssw/ appears in the cwd');
    });
});
