import * as assert from 'assert';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';

import { AdapterConnection } from '../../../adapter/connection';
import { AnalyzeResult } from '../../../adapter/protocol';
import { buildTraceTree } from '../../../adapter/trace';
import { AdapterSupervisor } from '../../../adapter/supervisor';
import { crashDiagnostic } from '../../../server/crashDiagnostic';
import { classDirectoriesOf, findJavaSource } from '../../../server/javaSource';

// out/test/unit/jvm/crash.test.js -> the repository root.
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const ADAPTER_JAR = path.join(REPO_ROOT, 'mjlsp', 'mjlsp.jar');
const STUB_JAR = path.join(REPO_ROOT, 'mjlsp', 'stub-compiler.jar');

/**
 * M6's claim, measured against a parser that really throws.
 *
 * `crashDiagnostic.test.ts` runs on a recorded crash and is the fast, jar-less
 * half; it can only ever be as true as the recording. This half is what keeps
 * the recording honest, and it is the only place three things are actually
 * demonstrated rather than believed:
 *
 * - **The stack survives javassist.** The parser is instrumented at load time,
 *   and if that disturbed the line-number table the top frame would name the
 *   wrong line - or no line - and nothing downstream could tell.
 * - **The trace survives the throw.** `insertAfter` is not `asFinally`, so the
 *   rule that threw never records its exit. Everywhere else in this codebase
 *   an unbalanced trace is damage; here it is the only evidence of which rule
 *   the parser died in, and it has to be *readable* after the fact.
 * - **A crash is an answer, not a failure.** It arrives as a resolved
 *   `mj/analyze`, because a `-32803` would throw away the trace, the tokens
 *   and the errors the dying parse had already reported.
 *
 * The stub is gitignored and cut from `MicroJava.jar`, so this suite skips
 * rather than fails on a fresh clone - the same contract as `hang.test.ts`.
 */
function javaIsPresent(): boolean {
  const probe = cp.spawnSync('java', ['-version'], { stdio: 'ignore' });
  return !probe.error && probe.status === 0;
}

const canRun = fs.existsSync(ADAPTER_JAR) && fs.existsSync(STUB_JAR) && javaIsPresent();

/** The stub throws one rule deep on seeing `crash`. Line 3, column 15. */
const CRASHES = 'program Boom {\n  void main() {\n    crash;\n  }\n}';
/** The same compiler, on a program it parses to the end. */
const TERMINATES = 'program Fine { void main() { } }';

suite('a compiler that throws', () => {

  let adapter: AdapterConnection | undefined;

  suiteSetup(function () {
    if (!canRun) {
      this.skip();
      return;
    }
    this.timeout(20000);
    adapter = AdapterConnection.start({ adapterJar: ADAPTER_JAR, compilerPath: STUB_JAR });
  });

  suiteTeardown(async function () {
    this.timeout(10000);
    await adapter?.shutdown();
  });

  async function crashed(): Promise<AnalyzeResult> {
    const result = await adapter!.analyze({ path: '/Boom.mj', source: CRASHES });
    assert.ok(result.crash, 'the stub did not throw; it is built to throw on `crash`');
    return result;
  }

  test('answers the request rather than rejecting it', async function () {
    this.timeout(20000);
    const result = await crashed();
    assert.strictEqual(result.crash?.exception, 'java.lang.NullPointerException');
  });

  /**
   * The measurement M6 rests on. A `-32803` carries a stack and nothing else;
   * if the line were wrong or absent, the student would be sent to the wrong
   * line of their own Java with no way to notice.
   */
  test('reports the real line of the compiler class that threw', async function () {
    this.timeout(20000);
    const result = await crashed();
    const top = result.crash!.frames[0];

    assert.strictEqual(top.className, 'ssw.mj.impl.Parser');
    assert.strictEqual(top.methodName, 'Statement');
    assert.strictEqual(top.fileName, 'Parser.java');
    assert.ok(typeof top.line === 'number' && top.line > 0, `no line number: ${top.line}`);
    assert.strictEqual(top.compiler, true);
  });

  test('marks the adapter\'s own frames as not the compiler\'s', async function () {
    this.timeout(20000);
    const result = await crashed();
    const adapterFrames = result.crash!.frames.filter(
      (frame) => frame.className.startsWith('mjlsp.')
    );
    assert.ok(adapterFrames.length > 0, 'the adapter is on the stack; it called the parser');
    assert.ok(
      adapterFrames.every((frame) => !frame.compiler),
      'an adapter frame was claimed as compiler code'
    );
  });

  /**
   * Not incidental: the whole reason a crash is a result. Nothing here
   * survives a rejected request.
   */
  test('still reports the token stream, which an independent scan produced', async function () {
    this.timeout(20000);
    const result = await crashed();
    assert.ok(result.tokens.length > 0, 'the tokens came from a scanner pass of their own');
  });

  test('still reports a trace, unbalanced where the exception unwound', async function () {
    this.timeout(20000);
    const result = await crashed();
    const tree = buildTraceTree(result.trace);

    assert.ok(result.trace.length > 0, 'the trace was readable after the throw');
    assert.strictEqual(tree.balanced, false, 'a rule that threw cannot have recorded its exit');
    assert.ok(tree.unclosed.length > 0);
  });

  /**
   * End to end, on the real thing: the sentence the student reads.
   */
  test('becomes a diagnostic naming the rule and the line of the .mj file', async function () {
    this.timeout(20000);
    const diagnostic = crashDiagnostic(await crashed());
    assert.ok(diagnostic);
    const headline = String(diagnostic.message).split('\n')[0];

    assert.match(
      headline,
      /^NullPointerException at Parser\.java:\d+ while parsing Statement \(Boom\.mj:3\)$/,
      headline
    );
    // `crash` is the third line's first token, at column 5.
    assert.deepStrictEqual(diagnostic.range.start, { line: 2, character: 4 });
  });

  /**
   * The jump, against a real filesystem rather than an injected one.
   *
   * `javaSource.test.ts` pins the candidate *order* with the disk stubbed out;
   * what it cannot show is that the class name and file name a real crash
   * carries actually compose into the path a real Maven checkout has. So this
   * lays out one - `target/classes` beside `src/main/java` - and resolves the
   * frame the stub really threw from.
   */
  test('resolves the crashing frame to a real .java file beside the classes', async function () {
    this.timeout(20000);
    const result = await crashed();

    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'mj-crash-'));
    try {
      const classes = path.join(project, 'target', 'classes');
      const sources = path.join(project, 'src', 'main', 'java', 'ssw', 'mj', 'impl');
      fs.mkdirSync(classes, { recursive: true });
      fs.mkdirSync(sources, { recursive: true });
      const parserSource = path.join(sources, 'Parser.java');
      fs.writeFileSync(parserSource, 'package ssw.mj.impl;\n');

      // The classpath the student would actually have: their own classes, the
      // reference jar behind them. Only the first can hold sources.
      const classpath = [classes, STUB_JAR].join(path.delimiter);
      const directories = classDirectoriesOf(classpath, (entry) => fs.statSync(entry).isDirectory());
      assert.deepStrictEqual(directories, [classes], 'the jar was searched for sources');

      const diagnostic = crashDiagnostic(result, {
        sourceUriOf: (frame) => {
          const found = findJavaSource(frame, directories, {
            exists: fs.existsSync,
            join: path.join,
            dirname: path.dirname
          });
          return found ? pathToFileURL(found).toString() : null;
        }
      });

      const linked = diagnostic?.relatedInformation ?? [];
      assert.ok(linked.length > 0, 'the crashing frame did not resolve to a file');
      assert.strictEqual(linked[0].location.uri, pathToFileURL(parserSource).toString());
      // The frame's own line, zero-based, is where the student lands.
      assert.strictEqual(linked[0].location.range.start.line, result.crash!.frames[0].line! - 1);
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  });

  /**
   * A compiler that crashed on one program is not a broken compiler: the next
   * keystroke may well fix it, and a process replaced on every throw would cost
   * a JVM start per keystroke for exactly the student debugging a crash.
   */
  test('is still usable for the next program', async function () {
    this.timeout(20000);
    await crashed();
    const after = await adapter!.analyze({ path: '/Fine.mj', source: TERMINATES });

    assert.strictEqual(after.crash, undefined);
    assert.deepStrictEqual(after.errors.map((error) => error.code), ['MAIN_NOT_FOUND']);
  });

  /**
   * stdout is the protocol's transport, and a student's compiler runs in the
   * same JVM. A leftover `System.out.println` in their parser - the most
   * ordinary debugging there is - must land on stderr, not inside a frame.
   */
  test('a parser that prints to stdout does not corrupt the channel', async function () {
    this.timeout(20000);
    let stderr = '';
    const shouting = AdapterConnection.start({
      adapterJar: ADAPTER_JAR,
      compilerPath: STUB_JAR,
      onStderr: (chunk) => { stderr += chunk; }
    });
    try {
      const result = await shouting.analyze({ path: '/Shout.mj', source: 'program Shout { void main() { shout; } }' });
      assert.deepStrictEqual(result.errors.map((error) => error.code), ['MAIN_NOT_FOUND']);
      const after = await shouting.analyze({ path: '/Fine.mj', source: TERMINATES });
      assert.strictEqual(after.crash, undefined, 'and the next request is still framed');
      assert.match(stderr, /debug: saw shout/, 'the output went to stderr');
    } finally {
      await shouting.shutdown().catch(() => { });
    }
  });

  /**
   * Through the supervisor, which is the path the editor actually takes. It
   * recycles the class loader after an unbalanced trace - a crash leaves one by
   * construction - and that must not turn into a failure the tier sees.
   */
  suite('through the supervisor', () => {

    test('resolves, and the compiler keeps answering afterwards', async function () {
      this.timeout(40000);
      const supervisor = new AdapterSupervisor({ adapterJar: ADAPTER_JAR });
      try {
        const result = await supervisor.analyze(STUB_JAR, { path: '/Boom.mj', source: CRASHES });
        assert.ok(result.crash, 'the crash came back as a result');

        const after = await supervisor.analyze(STUB_JAR, { path: '/Fine.mj', source: TERMINATES });
        assert.strictEqual(after.crash, undefined);
      } finally {
        await supervisor.dispose();
      }
    });
  });
});
