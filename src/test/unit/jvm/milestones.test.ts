import * as assert from 'assert';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { capabilitiesOf, milestoneLabel, milestoneOf, supports } from '../../../adapter/capabilities';
import { AdapterConnection } from '../../../adapter/connection';
import { joinEntries, missingEssentials, ProbeResult } from '../../../adapter/protocol';
import { Milestone } from '../../../shared/tier';
import { symtabOf } from '../support/analyzeResult';

// out/test/unit/jvm/milestones.test.js -> the repository root.
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const ADAPTER_JAR = path.join(REPO_ROOT, 'mjlsp', 'mjlsp.jar');
const COMPILER_JAR = path.join(REPO_ROOT, 'MicroJava.jar');
const MILESTONES = path.join(REPO_ROOT, 'mjlsp', 'milestones');

/**
 * The capability model against real class directories rather than a hand-built
 * probe result.
 *
 * `capabilities.test.ts` pins the policy and needs no JVM. This file pins the
 * thing that policy is only worth anything if it is true of: that a probe over
 * a directory shaped like a student's `target/classes` reports the row that
 * directory actually is. `npm run build:milestones` cuts the five rows out of
 * `MicroJava.jar` by deleting `ssw/mj/impl` classes from a full extraction, so
 * they are a real student implementation with the later milestones removed.
 *
 * Both the jar and the fixtures are gitignored, so this suite skips rather
 * than fails on a fresh clone - the same contract as `hang.test.ts`.
 *
 * It also pins the measurement that decided the model, because the model is
 * wrong if that measurement stops being true: with the reference jar behind
 * the student's entry, **every row analyses identically**, including an empty
 * directory. If a future handout changes `TracingClassLoader` so that stops
 * happening, a behavioural signal becomes possible and this file is where that
 * shows up.
 */
function javaIsPresent(): boolean {
  const probe = cp.spawnSync('java', ['-version'], { stdio: 'ignore' });
  return !probe.error && probe.status === 0;
}

const ROWS: readonly Milestone[] = ['nothing', 'scanner', 'parser', 'tab', 'code'];

const canRun = fs.existsSync(ADAPTER_JAR)
  && fs.existsSync(COMPILER_JAR)
  && ROWS.every(row => fs.existsSync(path.join(MILESTONES, row)))
  && javaIsPresent();

/** The smallest program the reference grammar accepts, which declares a name. */
const FIXTURE = 'program P { void main ( ) { } }';

interface Measured {
  probe: ProbeResult;
  /** Null when the analysis threw, with the reason in `failure`. */
  traceEntries: number | null;
  symbols: number | null;
  failure?: string;
}

/**
 * Probes and analyses one classpath, and shuts the JVM down again.
 *
 * One process per case rather than one for the suite: the row *is* the
 * classpath, and the supervisor's rule that one JVM serves exactly one
 * compiler is not something to work around in a test.
 */
async function measure(entries: readonly string[]): Promise<Measured> {
  const adapter = AdapterConnection.start({
    adapterJar: ADAPTER_JAR,
    compilerPath: joinEntries([...entries]),
    onLog: () => { },
    onStderr: () => { }
  });
  try {
    const probe = await adapter.probe();
    try {
      const analysis = await adapter.analyze({ path: '/tmp/P.mj', source: FIXTURE });
      return {
        probe,
        traceEntries: analysis.trace.length,
        symbols: symtabOf(analysis).program?.members?.length ?? 0
      };
    } catch (error) {
      return {
        probe,
        traceEntries: null,
        symbols: null,
        failure: error instanceof Error ? error.message : String(error)
      };
    }
  } finally {
    await adapter.shutdown().catch(() => { });
  }
}

function rowDir(row: Milestone): string {
  return path.join(MILESTONES, row);
}

suite('milestone rows, against real class directories', () => {

  suiteSetup(function () {
    if (!canRun) {
      this.skip();
    }
  });

  test('a probe over each fixture reports the row that fixture is', async function () {
    this.timeout(60000);
    for (const row of ROWS) {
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
    for (const row of ROWS) {
      const adapter = AdapterConnection.start({
        adapterJar: ADAPTER_JAR,
        compilerPath: joinEntries([rowDir(row), COMPILER_JAR]),
        onLog: () => { },
        onStderr: () => { }
      });
      try {
        const probe = await adapter.probe(true);
        assert.deepStrictEqual(
          [probe.behaviour?.scanner, probe.behaviour?.parser, probe.behaviour?.recovery, probe.behaviour?.tab, probe.behaviour?.code],
          [true, true, true, true, true],
          `${row}: ${JSON.stringify(probe.behaviour?.details)}`
        );
        assert.strictEqual(milestoneOf(probe), row, `${row} is still capped by presence`);
      } finally {
        await adapter.shutdown().catch(() => { });
      }
    }
  });

  test('a Tab-less directory reports + Parser and no more', async function () {
    // M3's exit criterion, measured rather than modelled.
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
    // `Map.of` randomises its iteration order per JVM run, deliberately, and
    // the probe used one - so `libraries` came back `javassist, gson` on one
    // run and `gson, javassist` on the next, and the sentence shown to a
    // student with an incomplete classpath named them in whichever order that
    // JVM picked. Two probes in two processes, because one process cannot see
    // its own salt.
    this.timeout(40000);
    const first = await measure([rowDir('code'), COMPILER_JAR]);
    const second = await measure([rowDir('code'), COMPILER_JAR]);

    assert.deepStrictEqual(Object.keys(first.probe.libraries), ['javassist', 'gson']);
    assert.deepStrictEqual(
      Object.keys(second.probe.libraries),
      Object.keys(first.probe.libraries),
      'two runs must agree'
    );
    assert.deepStrictEqual(
      Object.keys(second.probe.classes),
      Object.keys(first.probe.classes),
      'and so must the milestone classes'
    );
    assert.deepStrictEqual(
      Object.keys(second.probe.infrastructure),
      Object.keys(first.probe.infrastructure)
    );
  });

  test('an absent milestone class is reported without a warning', async function () {
    // A student who has not written Tab has nothing wrong with their setup,
    // and `Probe` used to say "Missing from the compiler: ssw.mj.impl.Tab".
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
      onLog: () => { },
      onStderr: () => { }
    });
    try {
      const probe = await adapter.probe(true);
      assert.deepStrictEqual(missingEssentials(probe), ['javassist', 'gson']);
      assert.strictEqual(probe.tracing.parserLoads, false);
      assert.strictEqual(probe.behaviour?.parser, false);
      assert.match(probe.behaviour?.details.parser ?? '', /javassist/);
    } finally {
      await adapter.shutdown().catch(() => { });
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
    for (const row of ROWS) {
      measurements.push(await measure([rowDir(row), COMPILER_JAR]));
    }

    const first = measurements[0];
    assert.ok(first.traceEntries !== null && first.traceEntries > 0,
      'even the empty directory analyses, which is the finding');
    for (const [index, measured] of measurements.entries()) {
      assert.strictEqual(measured.failure, undefined, `${ROWS[index]} analysed`);
      assert.strictEqual(measured.traceEntries, first.traceEntries, `${ROWS[index]} trace`);
      assert.strictEqual(measured.symbols, first.symbols, `${ROWS[index]} symbols`);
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
    // M4's exit criterion. The student's path never changes - they write `Tab`
    // and press build - so nothing about the *configuration* is different, and
    // before M4 only a configuration change invalidated anything.
    //
    // The row is what this can measure. What it deliberately does not claim is
    // that the *analysis* changes: with the reference jar behind the student's
    // entry every row analyses identically, which is the measurement pinned in
    // this file's first suite and the reason the model reads class presence.
    this.timeout(60000);
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'mj-rebuild-'));
    const classes = path.join(workspace, 'classes');
    fs.cpSync(rowDir('parser'), classes, { recursive: true });

    const adapter = AdapterConnection.start({
      adapterJar: ADAPTER_JAR,
      compilerPath: joinEntries([classes, COMPILER_JAR]),
      onLog: () => { },
      onStderr: () => { }
    });
    try {
      assert.strictEqual(milestoneOf(await adapter.probe()), 'parser', 'the student starts without Tab');

      // The rebuild: one more class in the same directory, written under a
      // process that has already read the old one.
      fs.copyFileSync(
        path.join(rowDir('tab'), 'ssw', 'mj', 'impl', 'Tab.class'),
        path.join(classes, 'ssw', 'mj', 'impl', 'Tab.class')
      );
      await adapter.recycle();

      assert.strictEqual(
        milestoneOf(await adapter.probe()),
        'tab',
        'and the same process reports the new row without being restarted'
      );
      const analysis = await adapter.analyze({ path: '/tmp/P.mj', source: FIXTURE });
      assert.ok(analysis.trace.length > 0, 'and it still analyses through a dropped loader');
    } finally {
      await adapter.shutdown().catch(() => { });
      fs.rmSync(workspace, { recursive: true, force: true });
    }
  });

  test('a rebuilt parser is the one that answers after a recycle', async function () {
    // The test above only ever *adds* a class, which javassist has never seen.
    // The everyday rebuild changes `Parser.class`, the one class the tracing
    // loader instruments - and javassist's JVM-wide ClassPool keeps a modified
    // class's bytecode in memory, so a new loader alone would define the old
    // parser again. The stub parser reports exactly one error on any program
    // without `hang`; the reference parser reports none on the fixture.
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
      onLog: () => { },
      onStderr: () => { }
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
      await adapter.shutdown().catch(() => { });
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
      onLog: () => { },
      onStderr: () => { }
    });
    try {
      assert.strictEqual(milestoneOf(await adapter.probe()), 'tab');

      fs.rmSync(path.join(classes, 'ssw', 'mj', 'impl', 'Tab.class'));
      await adapter.recycle();

      assert.strictEqual(milestoneOf(await adapter.probe()), 'parser');
    } finally {
      await adapter.shutdown().catch(() => { });
      fs.rmSync(workspace, { recursive: true, force: true });
    }
  });
});
