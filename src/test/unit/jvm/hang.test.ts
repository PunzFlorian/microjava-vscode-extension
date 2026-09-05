import * as assert from 'assert';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

import { AdapterConnection } from '../../../adapter/connection';
import { AnalyzeResult, DEADLINE_EXCEEDED, StatusNotification } from '../../../adapter/protocol';
import {
  AdapterSupervisor,
  AdapterTimeoutError,
  AdapterUnavailableError,
  SupervisorEvent
} from '../../../adapter/supervisor';

// out/test/unit/hang.test.js -> the repository root.
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const ADAPTER_JAR = path.join(REPO_ROOT, 'mjlsp', 'mjlsp.jar');
const STUB_JAR = path.join(REPO_ROOT, 'mjlsp', 'stub-compiler.jar');

/**
 * The claims this file pins were, until it existed, argued rather than
 * measured: that `mj/shutdown` answers during a hung parse, that the
 * supervisor's hard kill lands on a real JVM, and that the process it starts
 * afterwards is usable. The reference parser cannot be made to loop, so all
 * three rested on `SelfTest` asserting the worker thread is a daemon and on
 * `supervisor.test.ts` timing out a stand-in.
 *
 * `mjlsp/stub-compiler.jar` closes that: the reference compiler with its
 * parser replaced by one that spins forever on a program containing the
 * identifier `hang`. It is built by `npm run build:stub` and, like
 * `MicroJava.jar` which it is cut from, is gitignored - so this suite skips
 * rather than fails on a fresh clone.
 *
 * Everything here starts real JVMs and waits for real deadlines, which is why
 * the timeouts are in seconds rather than milliseconds.
 */
function javaIsPresent(): boolean {
  const probe = cp.spawnSync('java', ['-version'], { stdio: 'ignore' });
  return !probe.error && probe.status === 0;
}

const canRun = fs.existsSync(ADAPTER_JAR) && fs.existsSync(STUB_JAR) && javaIsPresent();

/** A program the stub parses and answers. */
const TERMINATES = 'program Fine { void main() { } }';
/** A program the stub never finishes parsing. */
const HANGS = 'program Loop { void hang() { } }';

/** The hard deadline used throughout: long enough for a cold JVM, short enough to wait for. */
const HARD_DEADLINE_MS = 3000;

suite('a parse that really does not terminate', () => {

  suiteSetup(function () {
    if (!canRun) {
      this.skip();
    }
  });

  suite('the stub compiler itself', () => {

    let adapter: AdapterConnection | undefined;

    suiteSetup(function () {
      this.timeout(20000);
      adapter = AdapterConnection.start({ adapterJar: ADAPTER_JAR, compilerPath: STUB_JAR });
    });

    suiteTeardown(async function () {
      this.timeout(10000);
      await adapter?.shutdown();
    });

    /**
     * Without this the hang tests could all pass for the wrong reason - a stub
     * that fails to load looks exactly like one that never answers.
     */
    test('is a working compiler on a program that does not hang', async function () {
      this.timeout(20000);
      const result = await adapter!.analyze({ path: '/Fine.mj', source: TERMINATES });

      assert.ok(result.trace.length > 0, 'the stub parser was not instrumented; the trace is empty');
      assert.deepStrictEqual(
        result.errors.map((error) => error.code),
        ['MAIN_NOT_FOUND'],
        'the stub reports exactly the one error it is written to report'
      );
    });
  });

  suite('mj/shutdown during the hang', () => {

    /**
     * The claim the daemon threads exist for. Not "the process goes away" -
     * `AdapterConnection.shutdown` would achieve that with SIGKILL on its own -
     * but that the adapter *answers* and exits on its own, with the parse still
     * spinning on a thread nothing can abort.
     */
    test('is answered, and the JVM exits cleanly with the parse still spinning', async function () {
      this.timeout(30000);

      const exits: { code: number | null; signal: NodeJS.Signals | null }[] = [];
      const deadlines: StatusNotification[] = [];
      let analyzeAnswered = false;

      const adapter = AdapterConnection.start({
        adapterJar: ADAPTER_JAR,
        compilerPath: STUB_JAR,
        onStatus: (notification) => deadlines.push(notification),
        onExit: (code, signal) => exits.push({ code, signal })
      });

      // Deliberately not awaited: it never answers. It does eventually reject,
      // because shutting down disposes the connection under it - so what is
      // asserted below is that it never *resolved*, not that it never settled.
      const analysis = adapter
        .analyze({ path: '/Loop.mj', source: HANGS, deadlineMs: 300 })
        .then(() => { analyzeAnswered = true; }, () => { /* the connection went away */ });

      // The soft deadline is the signal that the parse is genuinely stuck
      // rather than merely slow to start, so the shutdown below is not racing
      // a JVM that has not reached the loop yet.
      await waitFor(() => deadlines.some((notification) => notification.state === DEADLINE_EXCEEDED), 20000);

      await adapter.shutdown(5000);

      assert.strictEqual(exits.length, 1, 'the adapter process did not exit');
      assert.deepStrictEqual(
        exits[0],
        { code: 0, signal: null },
        'the adapter was killed rather than shutting itself down - the worker threads are no longer daemons'
      );
      await analysis;
      assert.strictEqual(analyzeAnswered, false, 'the hung analysis answered, so the stub did not hang');
    });
  });

  suite('the supervisor against it', () => {

    let supervisor: AdapterSupervisor | undefined;
    let events: SupervisorEvent[] = [];

    setup(() => {
      events = [];
    });

    teardown(async function () {
      this.timeout(15000);
      await supervisor?.dispose();
      supervisor = undefined;
    });

    function start(maxRestarts?: number): AdapterSupervisor {
      supervisor = new AdapterSupervisor({
        adapterJar: ADAPTER_JAR,
        requestTimeoutMs: HARD_DEADLINE_MS,
        softDeadlineMs: 500,
        maxRestarts,
        onEvent: (event) => events.push(event)
      });
      return supervisor;
    }

    test('kills the process the hung request is on and says why', async function () {
      this.timeout(40000);
      const sut = start();

      await assert.rejects(
        sut.analyze(STUB_JAR, { path: '/Loop.mj', source: HANGS }),
        (error: unknown) => {
          assert.ok(error instanceof AdapterTimeoutError, `expected a timeout, got ${String(error)}`);
          assert.strictEqual(error.method, 'mj/analyze');
          assert.strictEqual(error.timeoutMs, HARD_DEADLINE_MS);
          return true;
        }
      );

      assert.ok(
        events.some((event) => event.kind === 'deadline-exceeded'),
        'the kill was not reported'
      );
      assert.ok(
        events.some((event) => event.kind === 'restarted' && event.detail.startsWith('timeout:')),
        `no restart on the timeout: ${describe(events)}`
      );
    });

    /**
     * The half that matters to a student: the editor keeps working after their
     * parser loops once. A queued request is not lost with the process the
     * hang was on - it runs on the replacement.
     */
    test('runs the request queued behind the hang on the replacement process', async function () {
      this.timeout(40000);
      const sut = start();

      const hung = sut.analyze(STUB_JAR, { path: '/Loop.mj', source: HANGS });
      const queued: Promise<AnalyzeResult> = sut.analyze(STUB_JAR, { path: '/Fine.mj', source: TERMINATES });

      await assert.rejects(hung, AdapterTimeoutError);

      const result = await queued;
      assert.deepStrictEqual(result.errors.map((error) => error.code), ['MAIN_NOT_FOUND']);

      const started = events.filter((event) => event.kind === 'started');
      assert.strictEqual(started.length, 2, `expected a second process, saw ${describe(events)}`);
      assert.notStrictEqual(started[0].detail, started[1].detail, 'the replacement reused the killed pid');
    });

    /**
     * A parser that loops on everything would otherwise cost a JVM start per
     * keystroke forever.
     */
    test('gives up on a compiler that hangs more often than it is allowed to restart', async function () {
      this.timeout(60000);
      const sut = start(1);

      await assert.rejects(sut.analyze(STUB_JAR, { path: '/Loop.mj', source: HANGS }), AdapterTimeoutError);
      await assert.rejects(sut.analyze(STUB_JAR, { path: '/Loop.mj', source: HANGS }), AdapterTimeoutError);

      const reason = sut.unavailableReason(STUB_JAR);
      assert.ok(reason, `the host was still available after two hangs: ${describe(events)}`);
      assert.match(reason, /timeout/);

      // And it stays given up: nothing further starts a JVM.
      await assert.rejects(
        sut.analyze(STUB_JAR, { path: '/Fine.mj', source: TERMINATES }),
        AdapterUnavailableError
      );
    });
  });
});

/** Polls a condition, because the thing being waited for arrives on a socket. */
async function waitFor(condition: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error(`waited ${timeoutMs} ms and the condition never held`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function describe(events: SupervisorEvent[]): string {
  return events.map((event) => `${event.kind}(${event.detail})`).join(', ');
}
