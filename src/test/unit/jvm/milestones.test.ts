import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { capabilitiesOf, milestoneLabel, milestoneOf, MILESTONES, supports } from '../../../adapter/capabilities';
import { AdapterConnection } from '../../../adapter/connection';
import { joinEntries, missingEssentials, ProbeResult } from '../../../adapter/protocol';
import { Milestone } from '../../../shared/tier';
import { symtabOf } from '../support/analyzeResult';
import { REPO_ROOT } from '../support/files';
import { ADAPTER_JAR, COMPILER_JAR, javaIsPresent } from '../support/jvm';

const ROW_DIRS = path.join(REPO_ROOT, 'mjlsp', 'milestones');

/**
 * Probes real class directories (`npm run build:milestones`, rows cut from MicroJava.jar) and checks
 * each reports the row it is. Also pins that with the reference jar behind it every row analyses
 * identically, which is why the model reads class presence. Skips when the gitignored inputs are absent.
 */
const canRun =
    fs.existsSync(ADAPTER_JAR) &&
    fs.existsSync(COMPILER_JAR) &&
    MILESTONES.every((row) => fs.existsSync(path.join(ROW_DIRS, row))) &&
    javaIsPresent();

/** The smallest program the reference grammar accepts, which declares a name. */
const FIXTURE = 'program P { void main ( ) { } }';

interface Measured {
    probe: ProbeResult;
    /** Null when the analysis threw, with the reason in `failure`. */
    traceEntries: number | null;
    symbols: number | null;
    failure?: string;
}

/** Probes and analyses one classpath in its own JVM (one JVM per compiler). */
async function measure(entries: readonly string[]): Promise<Measured> {
    const adapter = AdapterConnection.start({
        adapterJar: ADAPTER_JAR,
        compilerPath: joinEntries([...entries]),
        onLog: () => {},
        onStderr: () => {},
    });
    try {
        const probe = await adapter.probe();
        try {
            const analysis = await adapter.analyze({ path: '/tmp/P.mj', source: FIXTURE });
            return {
                probe,
                traceEntries: analysis.trace.length,
                symbols: symtabOf(analysis).program?.members?.length ?? 0,
            };
        } catch (error) {
            return {
                probe,
                traceEntries: null,
                symbols: null,
                failure: error instanceof Error ? error.message : String(error),
            };
        }
    } finally {
        await adapter.shutdown().catch(() => {});
    }
}

function rowDir(row: Milestone): string {
    return path.join(ROW_DIRS, row);
}

suite('milestone rows, against real class directories', () => {
    suiteSetup(function () {
        if (!canRun) {
            this.skip();
        }
    });

    test('a probe over each fixture reports the row that fixture is', async function () {
        this.timeout(60000);
        for (const row of MILESTONES) {
            const { probe } = await measure([rowDir(row), COMPILER_JAR]);
            assert.strictEqual(probe.compiler.kind, 'directory', `${row} is a class directory`);
            assert.strictEqual(milestoneOf(probe), row, `${row} should probe as ${row}`);
        }
    });

    test('a deep probe passes every behaviour check, and presence still caps the row', async function () {
        // The jar behind a hand-cut row answers for every deleted class, so the
        // behaviour checks see the reference compiler throughout. That is why
        // behaviour only ever lowers the row: on the real handout a stub shadows
        // the jar and fails its check; here nothing does.
        this.timeout(60000);
        for (const row of MILESTONES) {
            const adapter = AdapterConnection.start({
                adapterJar: ADAPTER_JAR,
                compilerPath: joinEntries([rowDir(row), COMPILER_JAR]),
                onLog: () => {},
                onStderr: () => {},
            });
            try {
                const probe = await adapter.probe(true);
                assert.deepStrictEqual(
                    [
                        probe.behaviour?.scanner,
                        probe.behaviour?.parser,
                        probe.behaviour?.recovery,
                        probe.behaviour?.tab,
                        probe.behaviour?.code,
                    ],
                    [true, true, true, true, true],
                    `${row}: ${JSON.stringify(probe.behaviour?.details)}`,
                );
                assert.strictEqual(milestoneOf(probe), row, `${row} is still capped by presence`);
            } finally {
                await adapter.shutdown().catch(() => {});
            }
        }
    });

    test('a Tab-less directory reports + Parser and no more', async function () {
        this.timeout(30000);
        const { probe } = await measure([rowDir('parser'), COMPILER_JAR]);
        const capabilities = capabilitiesOf(probe);

        assert.strictEqual(milestoneLabel(capabilities.row), '+ Parser');
        assert.strictEqual(supports(capabilities.row, 'diagnostics'), true);
        assert.strictEqual(supports(capabilities.row, 'resolution'), false);
        assert.deepStrictEqual(capabilities.backfilled, ['ssw.mj.impl.Tab', 'ssw.mj.impl.Code']);
        assert.deepStrictEqual(capabilities.missingInfrastructure, []);
    });

    test('the template and the libraries are found behind a student who has neither', async function () {
        // Why `infrastructure` spans the whole classpath: a directory of loose
        // `ssw.mj.impl` classes is not expected to carry the institute's template
        // or its dependencies, and scoping them to the primary entry would have
        // ruled out every student.
        this.timeout(30000);
        const { probe } = await measure([rowDir('code'), COMPILER_JAR]);

        assert.deepStrictEqual(missingEssentials(probe), []);
        assert.strictEqual(probe.libraries.javassist, true);
        assert.strictEqual(probe.libraries.gson, true);
        assert.deepStrictEqual(probe.warnings, [], 'a complete classpath warns about nothing');
    });

    test('the probe reports its keys in a stable order', async function () {
        // `Map.of` iteration order is salted per JVM, so check stable order across two processes.
        this.timeout(40000);
        const first = await measure([rowDir('code'), COMPILER_JAR]);
        const second = await measure([rowDir('code'), COMPILER_JAR]);

        assert.deepStrictEqual(Object.keys(first.probe.libraries), ['javassist', 'gson']);
        assert.deepStrictEqual(
            Object.keys(second.probe.libraries),
            Object.keys(first.probe.libraries),
            'two runs must agree',
        );
        assert.deepStrictEqual(
            Object.keys(second.probe.classes),
            Object.keys(first.probe.classes),
            'and so must the milestone classes',
        );
        assert.deepStrictEqual(Object.keys(second.probe.infrastructure), Object.keys(first.probe.infrastructure));
    });

    test('an absent milestone class is reported without a warning', async function () {
        // A student who has not written Tab has nothing wrong with their setup.
        this.timeout(30000);
        const { probe } = await measure([rowDir('parser'), COMPILER_JAR]);

        assert.strictEqual(probe.classes['ssw.mj.impl.Tab'], false);
        assert.deepStrictEqual(probe.warnings, []);
    });

    test('the student alone, with no reference jar, is compiler-found-infrastructure-missing', async function () {
        // Measured: `NoClassDefFoundError: javassist/NotFoundException`. The whole
        // point of the state - the student built all four classes and none of them
        // can run, so the advice is a classpath rather than more coursework.
        this.timeout(30000);
        const measured = await measure([rowDir('code')]);
        const capabilities = capabilitiesOf(measured.probe);

        assert.strictEqual(capabilities.row, 'code', 'they built everything');
        assert.deepStrictEqual(capabilities.missingInfrastructure, ['javassist', 'gson']);
        assert.ok(measured.failure, 'the analysis cannot run without the tracing infrastructure');
    });

    test('a deep probe without the libraries answers, naming them, rather than failing', async function () {
        // Found by the acceptance run: the tracing loader itself needs javassist,
        // so the deep checks died with NoClassDefFoundError and took the whole
        // probe - and the "infrastructure missing" message - with them.
        this.timeout(30000);
        const adapter = AdapterConnection.start({
            adapterJar: ADAPTER_JAR,
            compilerPath: joinEntries([rowDir('code')]),
            onLog: () => {},
            onStderr: () => {},
        });
        try {
            const probe = await adapter.probe(true);
            assert.deepStrictEqual(missingEssentials(probe), ['javassist', 'gson']);
            assert.strictEqual(probe.tracing.parserLoads, false);
            assert.strictEqual(probe.behaviour?.parser, false);
            assert.match(probe.behaviour?.details.parser ?? '', /javassist/);
        } finally {
            await adapter.shutdown().catch(() => {});
        }
    });

    test('behaviour cannot tell the rows apart, which is why presence decides', async function () {
        // The measurement that killed the behavioural signal, kept because the
        // model rests on it. With the reference jar behind them, every row -
        // *including an empty directory* - parses the fixture into the same trace
        // and the same symbol table, because `TracingClassLoader` loads from the
        // whole classpath and backfills `ssw.mj.impl` from the jar.
        this.timeout(60000);
        const measurements = [];
        for (const row of MILESTONES) {
            measurements.push(await measure([rowDir(row), COMPILER_JAR]));
        }

        const first = measurements[0];
        assert.ok(
            first.traceEntries !== null && first.traceEntries > 0,
            'even the empty directory analyses, which is the finding',
        );
        for (const [index, measured] of measurements.entries()) {
            assert.strictEqual(measured.failure, undefined, `${MILESTONES[index]} analysed`);
            assert.strictEqual(measured.traceEntries, first.traceEntries, `${MILESTONES[index]} trace`);
            assert.strictEqual(measured.symbols, first.symbols, `${MILESTONES[index]} symbols`);
        }
    });
});

suite('milestone rows, when the compiler is rebuilt', () => {
    suiteSetup(function () {
        if (!canRun) {
            this.skip();
        }
    });

    test('a rebuild at the same path moves the row, in a live process', async function () {
        // A rebuild that adds `Tab` (no config change) must move the row; analysis is unchanged by design.
        this.timeout(60000);
        const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'mj-rebuild-'));
        const classes = path.join(workspace, 'classes');
        fs.cpSync(rowDir('parser'), classes, { recursive: true });

        const adapter = AdapterConnection.start({
            adapterJar: ADAPTER_JAR,
            compilerPath: joinEntries([classes, COMPILER_JAR]),
            onLog: () => {},
            onStderr: () => {},
        });
        try {
            assert.strictEqual(milestoneOf(await adapter.probe()), 'parser', 'the student starts without Tab');

            // The rebuild: one more class in the same directory, written under a
            // process that has already read the old one.
            fs.copyFileSync(
                path.join(rowDir('tab'), 'ssw', 'mj', 'impl', 'Tab.class'),
                path.join(classes, 'ssw', 'mj', 'impl', 'Tab.class'),
            );
            await adapter.recycle();

            assert.strictEqual(
                milestoneOf(await adapter.probe()),
                'tab',
                'and the same process reports the new row without being restarted',
            );
            const analysis = await adapter.analyze({ path: '/tmp/P.mj', source: FIXTURE });
            assert.ok(analysis.trace.length > 0, 'and it still analyses through a dropped loader');
        } finally {
            await adapter.shutdown().catch(() => {});
            fs.rmSync(workspace, { recursive: true, force: true });
        }
    });

    test('a rebuilt parser is the one that answers after a recycle', async function () {
        // Rebuilding `Parser.class` (the instrumented class) must not reuse the old bytecode from javassist's
        // JVM-wide ClassPool. The stub parser reports one error without `hang`; the reference reports none.
        this.timeout(60000);
        const stubParser = path.join(REPO_ROOT, 'mjlsp', 'stub', 'out', 'ssw', 'mj', 'impl', 'Parser.class');
        if (!fs.existsSync(stubParser)) {
            this.skip();
        }
        const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'mj-rebuild-'));
        const classes = path.join(workspace, 'classes');
        fs.cpSync(rowDir('code'), classes, { recursive: true });

        const adapter = AdapterConnection.start({
            adapterJar: ADAPTER_JAR,
            compilerPath: joinEntries([classes, COMPILER_JAR]),
            onLog: () => {},
            onStderr: () => {},
        });
        try {
            const before = await adapter.analyze({ path: '/tmp/P.mj', source: FIXTURE });
            assert.strictEqual(before.errors.length, 0, 'the reference parser accepts the fixture');

            fs.copyFileSync(stubParser, path.join(classes, 'ssw', 'mj', 'impl', 'Parser.class'));
            await adapter.recycle();

            const after = await adapter.analyze({ path: '/tmp/P.mj', source: FIXTURE });
            assert.strictEqual(after.errors.length, 1, 'and the rebuilt one is what parses afterwards');
            assert.ok(after.trace.length > 0, 'still instrumented');
        } finally {
            await adapter.shutdown().catch(() => {});
            fs.rmSync(workspace, { recursive: true, force: true });
        }
    });

    test('a class removed by a rebuild moves the row back down', async function () {
        // A build that fails after `mvn clean`, or a student deleting the file
        // they were struggling with. Saying so beats answering as though the class
        // were still there, which is what a cached row would do.
        this.timeout(60000);
        const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'mj-rebuild-'));
        const classes = path.join(workspace, 'classes');
        fs.cpSync(rowDir('tab'), classes, { recursive: true });

        const adapter = AdapterConnection.start({
            adapterJar: ADAPTER_JAR,
            compilerPath: joinEntries([classes, COMPILER_JAR]),
            onLog: () => {},
            onStderr: () => {},
        });
        try {
            assert.strictEqual(milestoneOf(await adapter.probe()), 'tab');

            fs.rmSync(path.join(classes, 'ssw', 'mj', 'impl', 'Tab.class'));
            await adapter.recycle();

            assert.strictEqual(milestoneOf(await adapter.probe()), 'parser');
        } finally {
            await adapter.shutdown().catch(() => {});
            fs.rmSync(workspace, { recursive: true, force: true });
        }
    });
});
