import * as assert from 'assert';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

import { AdapterConnection } from '../../adapter/connection';
import {
  AnalyzeResult,
  isProtocolCompatible,
  LogNotification,
  missingEssentials,
  PROTOCOL_VERSION,
  ProbeResult,
  SymbolInfo
} from '../../adapter/protocol';

// out/test/unit/adapter.test.js -> the repository root.
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const ADAPTER_JAR = path.join(REPO_ROOT, 'mjlsp', 'mjlsp.jar');
const COMPILER_JAR = path.join(REPO_ROOT, 'MicroJava.jar');

/**
 * The rest of the unit suite is pure and needs neither a JVM nor the compiler
 * jar, which is gitignored. This one is the M0 exit criterion - the round trip
 * itself - so it needs both, and skips when they are absent rather than
 * failing a fresh clone.
 */
function javaIsPresent(): boolean {
  const probe = cp.spawnSync('java', ['-version'], { stdio: 'ignore' });
  return !probe.error && probe.status === 0;
}

const canRun = fs.existsSync(ADAPTER_JAR) && fs.existsSync(COMPILER_JAR) && javaIsPresent();

suite('mjlsp adapter', () => {

  let adapter: AdapterConnection | undefined;
  const logs: LogNotification[] = [];
  const stderr: string[] = [];

  suiteSetup(function () {
    if (!canRun) {
      this.skip();
    }
    this.timeout(20000);
    adapter = AdapterConnection.start({
      adapterJar: ADAPTER_JAR,
      compilerPath: COMPILER_JAR,
      onLog: (notification) => logs.push(notification),
      onStderr: (chunk) => stderr.push(chunk)
    });
  });

  suiteTeardown(async function () {
    this.timeout(10000);
    await adapter?.shutdown();
  });

  test('the adapter starts and answers a probe', async function () {
    this.timeout(20000);
    const probe = await adapter!.probe();

    assert.strictEqual(probe.adapter.protocol, PROTOCOL_VERSION);
    assert.ok(isProtocolCompatible(probe), 'the adapter should speak this protocol version');
    assert.ok(probe.java.version.length > 0, 'the probe should report a Java version');
  });

  test('the probe recognises the reference compiler', async function () {
    this.timeout(20000);
    const probe: ProbeResult = await adapter!.probe();

    assert.strictEqual(probe.compiler.kind, 'jar');
    assert.strictEqual(probe.compiler.present, true);
    assert.deepStrictEqual(missingEssentials(probe), []);
    assert.strictEqual(probe.libraries.javassist, true, 'javassist backs the tracing loader');
    assert.strictEqual(probe.libraries.gson, true, 'gson serialises the trace');
    assert.deepStrictEqual(probe.warnings, []);
  });

  test('the probe reports the two tracing checks as not yet measured', async function () {
    this.timeout(20000);
    const probe = await adapter!.probe();

    // Both need a real load and a real parse, which arrives with the pipeline.
    // They are null rather than false so that "unknown" cannot be mistaken for
    // "this compiler cannot trace".
    assert.strictEqual(probe.tracing.parserLoads, null);
    assert.strictEqual(probe.tracing.traceNonEmpty, null);
  });

  test('the adapter sends notifications of its own', async function () {
    this.timeout(20000);
    await adapter!.probe();

    assert.ok(logs.length > 0, 'expected at least one mj/log notification');
    assert.ok(logs.some((entry) => entry.message.includes('mjlsp')), 'the startup log names the adapter');
  });

  test('an unknown method is refused, and the adapter stays up', async function () {
    this.timeout(20000);
    await assert.rejects(
      () => adapter!.request('mj/nonsense'),
      (error: { code?: number }) => error.code === -32601,
      'expected JSON-RPC method-not-found'
    );

    const probe = await adapter!.probe();
    assert.strictEqual(probe.adapter.protocol, PROTOCOL_VERSION);
  });

  test('mj/analyze without a source is refused as bad parameters', async function () {
    this.timeout(20000);
    await assert.rejects(
      () => adapter!.request('mj/analyze', { path: 'x.mj' }),
      (error: { code?: number }) => error.code === -32602,
      'expected JSON-RPC invalid-params, not a crash and not an empty answer'
    );
  });

  test('a deep probe measures both tracing checks', async function () {
    this.timeout(20000);
    const probe = await adapter!.probe(true);

    // The reference compiler must pass both: the parser loads, and parsing a
    // known-good program actually yields trace entries.
    assert.strictEqual(probe.tracing.parserLoads, true, probe.tracing.detail);
    assert.strictEqual(probe.tracing.traceNonEmpty, true, probe.tracing.detail);
    assert.ok((probe.tracing.traceEntries ?? 0) > 0, 'expected a non-empty trace');
  });

  test('nothing is written to stderr in a clean session', function () {
    assert.deepStrictEqual(stderr, [], 'stdout is the transport; stderr means trouble');
  });
});

suite('mjlsp adapter, misconfigured', () => {

  test('a compiler path that does not exist is reported, not thrown', async function () {
    if (!canRun) {
      this.skip();
    }
    this.timeout(20000);

    const adapter = AdapterConnection.start({
      adapterJar: ADAPTER_JAR,
      compilerPath: path.join(REPO_ROOT, 'NoSuchCompiler.jar')
    });
    try {
      const probe = await adapter.probe();
      assert.strictEqual(probe.compiler.kind, 'missing');
      assert.strictEqual(probe.compiler.present, false);
      assert.ok(probe.warnings.length > 0, 'a missing compiler should warn');
      assert.deepStrictEqual(probe.classes, {}, 'nothing can be inspected without a compiler');
    } finally {
      await adapter.shutdown();
    }
  });
});
