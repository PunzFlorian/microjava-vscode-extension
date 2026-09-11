import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

import { AnalyzeResult, CrashFrame } from '../../../adapter/protocol';
import { CRASH_CODE, crashDiagnostic } from '../../../server/crashDiagnostic';
import { toDiagnostics } from '../../../server/diagnostics';

// out/test/unit/server/crashDiagnostic.test.js -> the repository root.
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');

/**
 * These run on a **recorded** crash - `goldens/Crashes.json`, the answer the
 * adapter really gave when a really-instrumented parser really threw - so they
 * need neither a JVM nor either jar, and they are still not testing a shape
 * somebody imagined. That distinction matters more here than anywhere else in
 * the suite: which rules the trace leaves unclosed is the whole basis for
 * naming the rule the parser died in, and a hand-written trace would have been
 * invented in exactly the place the test is supposed to be checking.
 *
 * Re-record with `npm run record:goldens`, which needs `MicroJava.jar` and
 * `mjlsp/stub-compiler.jar`. The non-compiler frames' line numbers are zeroed
 * in the recording, so editing the adapter does not rewrite this golden - see
 * `recordGoldens.ts`.
 *
 * `test-fixtures/Crashes.mj` is what produced it:
 *
 * ```
 * 1 program Crashes
 * ...
 * 6     i = 1;
 * 7     crash i;
 * ```
 *
 * The stub throws one rule deep on seeing `crash`, so `Statement` is entered
 * at 7:5 and never left.
 */
function crashGolden(): AnalyzeResult {
  const file = path.join(REPO_ROOT, 'goldens', 'Crashes.json');
  return JSON.parse(fs.readFileSync(file, 'utf8')) as AnalyzeResult;
}

function cleanGolden(): AnalyzeResult {
  const file = path.join(REPO_ROOT, 'goldens', 'Valid.json');
  return JSON.parse(fs.readFileSync(file, 'utf8')) as AnalyzeResult;
}

/**
 * A diagnostic's message as text.
 *
 * LSP 3.18 widened `Diagnostic.message` to `string | MarkupContent`; this file
 * only ever produces the string form, and asserting that once here keeps every
 * expectation below reading as plain text.
 */
function messageOf(diagnostic: { message: string | { value: string } }): string {
  assert.strictEqual(typeof diagnostic.message, 'string', 'the crash message is plain text');
  return diagnostic.message as string;
}

/** Every frame resolves, so the linking itself is what is under test. */
const resolveEverything = { sourceUriOf: (frame: CrashFrame) => `file:///src/${frame.fileName}` };

suite('a compiler that threw', () => {

  test('an analysis that did not crash produces no crash diagnostic', () => {
    assert.strictEqual(crashDiagnostic(cleanGolden()), null);
  });

  test('names the exception, the Java line, the rule and the MicroJava line', () => {
    const diagnostic = crashDiagnostic(crashGolden());
    assert.ok(diagnostic);
    const [headline] = messageOf(diagnostic).split('\n');
    assert.strictEqual(
      headline,
      'NullPointerException at Parser.java:143 while parsing Statement (Crashes.mj:7)'
    );
  });

  test('carries the exception message on its own line', () => {
    const diagnostic = crashDiagnostic(crashGolden());
    assert.ok(diagnostic);
    assert.ok(messageOf(diagnostic).split('\n')[1]?.startsWith('Cannot read field'));
  });

  /**
   * The whole reason the crash is a result rather than a `-32803`: the trace
   * survived, and it is the only thing that knows which construct the parser
   * was in. 7:5 is the `crash` token, and the width is the token's own.
   */
  test('is placed on the construct the parser died in, not at the top of the file', () => {
    const diagnostic = crashDiagnostic(crashGolden());
    assert.deepStrictEqual(diagnostic?.range, {
      start: { line: 6, character: 4 },
      end: { line: 6, character: 9 }
    });
  });

  test('is marked as a crash rather than as an Errors.Message code', () => {
    assert.strictEqual(crashDiagnostic(crashGolden())?.code, CRASH_CODE);
  });

  test('links every compiler frame whose source was found, innermost first', () => {
    const diagnostic = crashDiagnostic(crashGolden(), resolveEverything);
    assert.deepStrictEqual(
      diagnostic?.relatedInformation?.map((entry) => entry.message),
      [
        'Parser.Statement(Parser.java:143)',
        'Parser.Program(Parser.java:112)',
        'Parser.parse(Parser.java:96)'
      ]
    );
  });

  /**
   * A link into the adapter's own stack would invite the student to debug a
   * file they did not write and cannot change.
   */
  test('never links a frame outside the compiler', () => {
    const diagnostic = crashDiagnostic(crashGolden(), resolveEverything);
    const linked = diagnostic?.relatedInformation ?? [];
    assert.ok(linked.length > 0, 'something was linked');
    assert.ok(
      linked.every((entry) => entry.message.startsWith('Parser.')),
      linked.map((entry) => entry.message).join(', ')
    );
  });

  /**
   * The reference jar's source is not on the student's disk, and a link that
   * lands nowhere is worse than none - so the message still has to carry the
   * Java line as text.
   */
  test('reports without links when no source file can be found', () => {
    const diagnostic = crashDiagnostic(crashGolden(), { sourceUriOf: () => null });
    assert.ok(diagnostic);
    assert.strictEqual(diagnostic.relatedInformation, undefined);
    assert.ok(messageOf(diagnostic).includes('Parser.java:143'));
  });

  test('a caller that cannot resolve sources at all still gets the diagnostic', () => {
    const diagnostic = crashDiagnostic(crashGolden(), {});
    assert.ok(diagnostic);
    assert.strictEqual(diagnostic.relatedInformation, undefined);
  });

  suite('when a piece of the evidence is missing', () => {

    test('a crash with no unclosed rule still names the exception', () => {
      const result = { ...crashGolden(), trace: [] };
      const diagnostic = crashDiagnostic(result);
      assert.ok(diagnostic);
      assert.ok(messageOf(diagnostic).startsWith('NullPointerException at Parser.java:143'));
      assert.ok(!messageOf(diagnostic).includes('while parsing'));
    });

    test('a crash with no rule is placed at the first character rather than nowhere', () => {
      const diagnostic = crashDiagnostic({ ...crashGolden(), trace: [] });
      assert.deepStrictEqual(diagnostic?.range.start, { line: 0, character: 0 });
    });

    test('a crash with no compiler frame drops the Java location rather than faking one', () => {
      const golden = crashGolden();
      const result: AnalyzeResult = {
        ...golden,
        crash: {
          ...golden.crash!,
          frames: golden.crash!.frames.map((frame) => ({ ...frame, compiler: false }))
        }
      };
      const crashed = crashDiagnostic(result);
      assert.ok(crashed);
      const message = messageOf(crashed).split('\n')[0];
      assert.strictEqual(message, 'NullPointerException while parsing Statement (Crashes.mj:7)');
    });

    /**
     * The count is the evidence for a `StackOverflowError`: the exception name
     * says what happened and only the depth says how far it went.
     */
    test('a truncated stack says how many frames it did not show', () => {
      const golden = crashGolden();
      const result: AnalyzeResult = {
        ...golden,
        crash: { ...golden.crash!, omittedFrames: 988 }
      };
      const crashed = crashDiagnostic(result);
      assert.ok(crashed);
      assert.ok(messageOf(crashed).includes('988 further frames not shown.'));
    });

    test('a wrapped exception says what it arrived as', () => {
      const golden = crashGolden();
      const result: AnalyzeResult = {
        ...golden,
        crash: { ...golden.crash!, wrappedBy: 'java.lang.RuntimeException' }
      };
      const crashed = crashDiagnostic(result);
      assert.ok(crashed);
      assert.ok(messageOf(crashed).includes('Thrown as RuntimeException.'));
    });
  });

  /**
   * Rendering an analysis has to render everything it found, and a compiler
   * that threw is the most important thing it can have found - so the crash is
   * not something a caller can forget to ask for.
   */
  suite('through the ordinary diagnostics path', () => {

    test('a crash is included among the diagnostics', () => {
      const diagnostics = toDiagnostics(crashGolden());
      assert.strictEqual(diagnostics.filter((entry) => entry.code === CRASH_CODE).length, 1);
    });

    test('the crash comes first, ahead of what the compiler managed to report', () => {
      const golden = crashGolden();
      // The errors a dying parse reported are real, but reading them first
      // invites the student to debug their MicroJava when the fault is in
      // their Java.
      const withErrors: AnalyzeResult = {
        ...golden,
        errors: [{ line: 6, col: 5, message: 'something else', code: null, argument: null }],
        errorCount: 1
      };
      const diagnostics = toDiagnostics(withErrors);
      assert.strictEqual(diagnostics.length, 2);
      assert.strictEqual(diagnostics[0].code, CRASH_CODE);
    });

    test('an analysis that did not crash is unchanged', () => {
      assert.deepStrictEqual(toDiagnostics(cleanGolden()), []);
    });
  });
});
