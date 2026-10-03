import * as assert from 'assert';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

import { milestoneOf } from '../../../adapter/capabilities';
import { AdapterConnection } from '../../../adapter/connection';
import { joinEntries, missingEssentials, ProbeResult } from '../../../adapter/protocol';

// out/test/unit/jvm/skeleton.test.js -> the repository root.
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const ADAPTER_JAR = path.join(REPO_ROOT, 'mjlsp', 'mjlsp.jar');
const SKELETON_OUT = path.join(REPO_ROOT, 'mjlsp', 'skeleton', 'out');

/**
 * The adapter against the course's real handout, week by week.
 *
 * `milestones.test.ts` runs rows cut out of a finished compiler by deleting
 * classes. No student ever has that: the skeleton ships Scanner, Parser, Tab
 * and Code as compilable stubs, so a real `target/classes` holds all four from
 * week one. `npm run build:skeleton` compiles the handout as shipped (`week0`)
 * and with each graded exercise submission laid over it (`P-1`, `P-2`, …).
 *
 * The handout and the submissions are gitignored - the institute's code and
 * one student's work - so this suite skips rather than fails without them,
 * and a state that was not built is left out rather than failed.
 *
 * Every state runs on the skeleton's own javassist and gson, with no
 * `MicroJava.jar` behind it: that is a student's real classpath, and it means
 * nothing the reference compiler does can stand in for a stub.
 */
function javaIsPresent(): boolean {
  const probe = cp.spawnSync('java', ['-version'], { stdio: 'ignore' });
  return !probe.error && probe.status === 0;
}

/**
 * What each state's parser does with a known-good program, measured.
 *
 * Until exercise 2 there is no parser - the stub's `Program()` is empty, so
 * `check(eof)` fails at 1:1 and throws `PanicMode`. P-1 is the scanner
 * exercise and leaves the parser stub untouched.
 */
const PARSES: Record<string, boolean> = {
  'week0': false,
  'P-1': false,
  'P-2': true,
  'P-3': true,
  'P-4': true,
  'P-5': true,
  'P-6': true
};

const STATES = Object.keys(PARSES).filter(state => fs.existsSync(path.join(SKELETON_OUT, state)));

const LIBS = fs.existsSync(path.join(SKELETON_OUT, 'lib'))
  ? fs.readdirSync(path.join(SKELETON_OUT, 'lib'))
    .filter(name => name.endsWith('.jar'))
    .map(name => path.join(SKELETON_OUT, 'lib', name))
  : [];

const canRun = fs.existsSync(ADAPTER_JAR)
  && STATES.includes('week0')
  && LIBS.length > 0
  && javaIsPresent();

/** Deep-probes one state, and shuts the JVM down again. */
async function deepProbe(state: string): Promise<ProbeResult> {
  const adapter = AdapterConnection.start({
    adapterJar: ADAPTER_JAR,
    compilerPath: joinEntries([path.join(SKELETON_OUT, state), ...LIBS]),
    onLog: () => { },
    onStderr: () => { }
  });
  try {
    return await adapter.probe(true);
  } finally {
    await adapter.shutdown().catch(() => { });
  }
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

  test('presence reads every state as the full compiler', () => {
    // The finding that put 0.4.0 on hold. Phase 2b's behavioural rows are
    // meant to turn this test red - change it then, deliberately.
    for (const [state, probe] of probes) {
      assert.strictEqual(milestoneOf(probe), 'code', state);
    }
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
