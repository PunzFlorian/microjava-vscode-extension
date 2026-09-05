import * as assert from 'assert';
import { errorCount, parseCompilerOutput } from '../../../client/runOutput';

suite('parseCompilerOutput', () => {

  test('reads position and message from a real failing compile', () => {
    // Verbatim output of `java -jar MicroJava.jar Bad.mj`.
    const output = parseCompilerOutput([
      '-----------------------------------',
      'Parsing file Bad.mj',
      '-- line 6 col 21: undefinedVar not found',
      '',
      '1 errors.',
      ''
    ].join('\n'));

    assert.deepStrictEqual(output.errors, [
      { line: 6, col: 21, message: 'undefinedVar not found' }
    ]);
    assert.strictEqual(output.reportedCount, 1);
    assert.strictEqual(errorCount(output), 1);
  });

  test('reports no errors for a successful compile', () => {
    const output = parseCompilerOutput([
      '-----------------------------------',
      'Parsing file Cmt.mj',
      'No errors.',
      ''
    ].join('\n'));

    assert.deepStrictEqual(output.errors, []);
    assert.strictEqual(output.reportedCount, undefined);
    assert.strictEqual(errorCount(output), 0);
  });

  test('collects several errors', () => {
    const output = parseCompilerOutput([
      '-- line 3 col 5: incompatible types',
      '-- line 9 col 1: main method not found',
      '2 errors.'
    ].join('\n'));

    assert.strictEqual(output.errors.length, 2);
    assert.strictEqual(output.errors[1].message, 'main method not found');
    assert.strictEqual(errorCount(output), 2);
  });

  test('trusts the summary count over the lines it could match', () => {
    // The count has to win: an error the line pattern misses must not turn a
    // failed compile into a successful one.
    const output = parseCompilerOutput('3 errors.');

    assert.deepStrictEqual(output.errors, []);
    assert.strictEqual(errorCount(output), 3);
  });

  test('accepts the singular summary line', () => {
    assert.strictEqual(errorCount(parseCompilerOutput('1 error.')), 1);
  });

  test('handles CRLF output', () => {
    const output = parseCompilerOutput('-- line 2 col 4: x not found\r\n1 errors.\r\n');

    assert.deepStrictEqual(output.errors, [{ line: 2, col: 4, message: 'x not found' }]);
    assert.strictEqual(errorCount(output), 1);
  });

  test('ignores text that only looks like an error line', () => {
    const output = parseCompilerOutput('note: -- line 1 col 1: not a report');

    assert.deepStrictEqual(output.errors, []);
    assert.strictEqual(errorCount(output), 0);
  });
});
