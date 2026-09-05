import * as assert from 'assert';

import { AnalyzeResult, ProbeResult, PROTOCOL_VERSION } from '../../../adapter/protocol';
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
    return { cancel: () => { entry.cancelled = true; } };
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
    return this.queued.filter(entry => !entry.cancelled).length;
  }

  get cancelledCount(): number {
    return this.queued.filter(entry => entry.cancelled).length;
  }
}

function probeResult(overrides: Record<string, boolean> = {}, essentials = true): ProbeResult {
  const classes: Record<string, boolean> = essentials
    ? {
      'ssw.mj.TracingClassLoader': true,
      'ssw.mj.Recorder': true,
      'ssw.mj.Errors': true,
      'ssw.mj.impl.Parser': true,
      'ssw.mj.impl.Scanner': true
    }
    : {};
  return {
    adapter: { version: '0.0.0', protocol: PROTOCOL_VERSION },
    java: { version: '17', vendor: 'test' },
    compiler: { path: '/a.jar', kind: 'jar', present: true },
    classes: { ...classes, ...overrides },
    libraries: { javassist: true, gson: true },
    tracing: { parserLoads: null, traceNonEmpty: null },
    warnings: []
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
    timings: { parseMs: 1, totalMs: 2 }
  };
}

interface Harness {
  tier: CompilerTier;
  clock: ManualScheduler;
  tiers: TierState[];
  ready: string[];
  analyses: Array<{ compilerPath: string; path: string; source: string }>;
  probes: string[];
  /** Lets the microtask queue drain, so an awaited probe or analysis lands. */
  settle(): Promise<void>;
}

function harness(options: {
  probe?: (compilerPath: string) => Promise<ProbeResult>;
  analyze?: (compilerPath: string, request: { path: string; source: string }) => Promise<AnalyzeResult>;
} = {}): Harness {
  const clock = new ManualScheduler();
  const tiers: TierState[] = [];
  const ready: string[] = [];
  const analyses: Harness['analyses'] = [];
  const probes: string[] = [];

  const tier = new CompilerTier({
    probe: (compilerPath) => {
      probes.push(compilerPath);
      return (options.probe ?? (() => Promise.resolve(probeResult())))(compilerPath);
    },
    analyze: (compilerPath, request) => {
      analyses.push({ compilerPath, ...request });
      return (options.analyze ?? ((_p, r) => Promise.resolve(analyzeResult(r.path))))(compilerPath, request);
    },
    onReady: (uri) => ready.push(uri),
    onTier: (state) => tiers.push(state),
    scheduler: clock.schedule
  });

  return {
    tier,
    clock,
    tiers,
    ready,
    analyses,
    probes,
    settle: async () => {
      // Two turns: the probe resolves on one, whatever it triggers on the next.
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    }
  };
}

function document(overrides: Partial<TierDocument> = {}): TierDocument {
  return {
    uri: 'file:///w/Test.mj',
    version: 1,
    path: '/w/Test.mj',
    source: 'program Test { void main ( ) { } }',
    ...overrides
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

  test('a compiler missing the classes the design reflects over is named and refused', async () => {
    const test = harness({ probe: () => Promise.resolve(probeResult({}, false)) });
    test.tier.setCompiler('/broken.jar');
    await test.settle();

    assert.strictEqual(test.tier.tier, 'antlr');
    assert.match(test.tier.tierState.detail, /missing ssw\.mj\.TracingClassLoader/);
    assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'antlr');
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
    const test = harness({ probe: (path) => path === '/broken.jar'
      ? Promise.resolve(probeResult({}, false))
      : Promise.resolve(probeResult()) });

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

    assert.deepStrictEqual(test.analyses.map(entry => entry.source), ['abc']);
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
      analyze: () => new Promise<AnalyzeResult>(resolve => { release = resolve; })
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

    assert.strictEqual(test.tier.requestDiagnostics(document()).kind, 'pending',
      'the cached answer is gone');
    test.tier.requestDiagnostics(document({ uri: 'file:///w/Other.mj' }));
    test.tier.forget('file:///w/Other.mj');
    test.clock.fire();
    await test.settle();
    assert.strictEqual(
      test.analyses.filter(entry => entry.path === '/w/Test.mj').length, 2,
      'a forgotten document does not keep a timer running'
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
      probe: (path) => path === '/slow.jar'
        ? new Promise<ProbeResult>(resolve => { release = resolve; })
        : Promise.resolve(probeResult())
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
