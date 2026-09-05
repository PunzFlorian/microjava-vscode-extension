import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { analyze } from '../support/analyzeHelper';

/**
 * Real MicroJava programs from the course, used verbatim. The reference compiler
 * accepts both with `No errors.`, so the ANTLR tier must too - the hard rule is
 * that this tier never flags valid code.
 *
 * They cover constructs the hand-written fixtures do not: `new int[n]`, `new
 * Inner` without brackets, chained designators (`arr[7].i`), compound
 * assignops, `++`/`--`, `else if` chains, unary minus, `'\n'` escapes and
 * recursion. If the language spec changes in a later course year, these are what
 * will catch it.
 */

const FIXTURES = path.join(__dirname, '..', '..', '..', '..', 'test-fixtures');

function read(name: string): string {
  return fs.readFileSync(path.join(FIXTURES, name), 'utf8');
}

suite('course files', () => {

  test('prims.mj parses without errors', () => {
    assert.deepStrictEqual(analyze(read('prims.mj')).errors, []);
  });

  test('test.mj parses without errors', () => {
    assert.deepStrictEqual(analyze(read('test.mj')).errors, []);
  });

  test('collects the symbols of test.mj', () => {
    const result = analyze(read('test.mj'));

    assert.deepStrictEqual(result.classes, ['Inner']);
    assert.deepStrictEqual(
      result.methods.sort(),
      ['Call', 'Func', 'Math', 'Structs', 'main']
    );

    // One representative of each declaration form the file uses.
    for (const name of [
      'const1',  // constant
      'ii',      // global
      'arr2',    // global array
      'ch',      // class field
      'val',     // formal parameter
      'in'       // local
    ]) {
      assert.ok(result.variables.includes(name), `${name} missing from variables`);
    }
  });

  test('collects the symbols of prims.mj', () => {
    const result = analyze(read('prims.mj'));

    assert.deepStrictEqual(result.methods.sort(), ['main', 'printSum']);
    assert.deepStrictEqual(
      result.variables.sort(),
      ['i', 'n', 'num', 'numbers', 'total']
    );
  });
});
