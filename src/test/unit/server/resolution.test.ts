import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

import { AnalyzeResult } from '../../../adapter/protocol';
import { definitionAt, referencesAt } from '../../../server/resolution';

// out/test/unit/server/resolution.test.js -> the repository root.
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const URI = 'file:///test.mj';

function golden(fixture: string): AnalyzeResult {
  return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'goldens', `${fixture}.json`), 'utf8')) as AnalyzeResult;
}

/** LSP counts from 0; every position in the fixture comments is 1-based. */
function at(line: number, col: number) {
  return { line: line - 1, character: col - 1 };
}

suite('goto-definition and references', () => {

  test('a use jumps to the declaration it binds to, not the one it shadows', () => {
    // `arr` at 24:9 is the local `Inner[] arr` declared at 22:17, not the
    // global `int[] arr` at 10:11. The jump landing on line 10 is the exact
    // failure this whole path was measured to avoid.
    const location = definitionAt(golden('test'), URI, at(24, 9));
    assert.ok(location);
    assert.strictEqual(location.uri, URI);
    assert.deepStrictEqual(location.range, {
      start: { line: 21, character: 16 },
      end: { line: 21, character: 19 }
    });
  });

  test('the range covers the name and stops there', () => {
    // A three-character name starting at column 17 is 0-based [16, 19). One
    // off in either direction and the editor highlights a neighbouring token
    // on arrival, which reads as having jumped somewhere wrong.
    const location = definitionAt(golden('test'), URI, at(24, 9));
    assert.ok(location);
    assert.strictEqual(location.range.end.character - location.range.start.character, 'arr'.length);
    assert.strictEqual(location.range.start.line, location.range.end.line);
  });

  test('a field jumps to the field, through the type of the ident before it', () => {
    // `.i` at 26:16 is `Inner.i`, declared at 4:13.
    const location = definitionAt(golden('test'), URI, at(26, 16));
    assert.ok(location);
    assert.deepStrictEqual(location.range.start, { line: 3, character: 12 });
  });

  test('a caret on the declaration itself resolves to the declaration', () => {
    // References is asked from the declaration at least as often as from a
    // use, so both ends have to reach the same symbol.
    const location = definitionAt(golden('test'), URI, at(22, 17));
    assert.ok(location);
    assert.deepStrictEqual(location.range.start, { line: 21, character: 16 });
  });

  test('a caret on nothing, on a predeclared name, or on an undeclared one gives no jump', () => {
    const test = golden('test');
    assert.strictEqual(definitionAt(test, URI, at(23, 1)), null, 'a line with no identifier');
    assert.strictEqual(definitionAt(test, URI, at(24, 12)), null, 'the column just past a name');
    // `int` at 20:9 is predeclared: it exists, and it exists nowhere in the file.
    assert.strictEqual(definitionAt(test, URI, at(20, 9)), null, 'a predeclared type name');
    // The compiler rejects this name too, so inventing a target would be worse.
    assert.strictEqual(definitionAt(golden('SemanticError'), URI, at(6, 9)), null, 'an undeclared name');
  });

  test('references finds every use, from a use or from the declaration', () => {
    const test = golden('test');
    const expected = [
      { line: 23, character: 8 },
      { line: 24, character: 8 },
      { line: 25, character: 8 },
      { line: 32, character: 14 }
    ];
    for (const caret of [at(24, 9), at(22, 17)]) {
      const found = referencesAt(test, URI, caret, false);
      assert.deepStrictEqual(found.map((l) => l.range.start), expected);
    }
  });

  test('includeDeclaration puts the declaration first, and off leaves it out', () => {
    const test = golden('test');
    const withDecl = referencesAt(test, URI, at(24, 9), true);
    const without = referencesAt(test, URI, at(24, 9), false);
    assert.strictEqual(withDecl.length, without.length + 1);
    assert.deepStrictEqual(withDecl[0].range.start, { line: 21, character: 16 });
  });

  test('references from a shadowed global finds none, rather than the local ones', () => {
    // The global `int[] arr` at 10:11 is used nowhere. Reporting the local's
    // four uses here would be the shadowing bug wearing a different hat, and
    // renaming off the back of it would rewrite the wrong declaration's uses.
    assert.deepStrictEqual(referencesAt(golden('test'), URI, at(10, 11), false), []);
  });

  test('a caret on nothing yields no references rather than every use', () => {
    assert.deepStrictEqual(referencesAt(golden('test'), URI, at(23, 1), true), []);
  });
});
