import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { SymbolNode } from '../../../server/symbols';
import { analyze } from '../support/analyzeHelper';

const FIXTURES = path.join(__dirname, '..', '..', '..', '..', 'test-fixtures');

/** `kind name: detail` per node, so a whole outline can be asserted at once. */
function outline(nodes: SymbolNode[], depth = 0): string[] {
  return nodes.flatMap(node => [
    `${'  '.repeat(depth)}${node.kind} ${node.name}${node.detail ? `: ${node.detail}` : ''}`,
    ...outline(node.children, depth + 1)
  ]);
}

suite('document symbols', () => {

  test('nests fields under their class and lists top-level declarations', () => {
    const result = analyze(`program P
  final int MAX = 3;
  int g1, g2;
  class Node { int a; char[] buf; }
  singleton Config { int size; }
{
  int helper(int n) { return n; }
  void main()
    int local;
  { }
}`);

    assert.deepStrictEqual(outline(result.documentSymbols), [
      'constant MAX: int',
      'variable g1: int',
      'variable g2: int',
      'class Node',
      '  field a: int',
      '  field buf: char[]',
      'singleton Config',
      '  field size: int',
      'method helper: int',
      'method main: void'
    ]);
  });

  test('leaves method locals and parameters out of the outline', () => {
    const result = analyze(`program P
{
  void main(int param)
    int local;
  { }
}`);

    // Both are in completion, neither belongs in an outline.
    assert.ok(result.variables.includes('param'));
    assert.ok(result.variables.includes('local'));
    assert.deepStrictEqual(outline(result.documentSymbols), ['method main: void']);
  });

  test('points selectionRange at the identifier, not the declaration', () => {
    const result = analyze(`program P
  class Node { int a; }
{
  void main() { }
}`);

    const [node] = result.documentSymbols;
    assert.strictEqual(node.name, 'Node');

    // `class Node { int a; }` starts at column 2 on line 1 (0-based); the
    // identifier itself starts at column 8 and is four characters long.
    assert.deepStrictEqual(node.range.start, { line: 1, character: 2 });
    assert.deepStrictEqual(node.selectionRange, {
      start: { line: 1, character: 8 },
      end: { line: 1, character: 12 }
    });
  });

  test('produces an outline for a half-written file', () => {
    // No `stop` token exists for an unterminated rule, which is the normal state
    // while typing. The outline still has to come out.
    const result = analyze(`program P
  class Node { int a;
{
  void main() { }`);

    assert.ok(result.errors.length > 0, 'expected this to be a broken file');
    assert.ok(
      outline(result.documentSymbols).some(line => line.includes('Node')),
      `no outline for a broken file: ${JSON.stringify(outline(result.documentSymbols))}`
    );
  });

  test('outlines the course file test.mj', () => {
    const source = fs.readFileSync(path.join(FIXTURES, 'test.mj'), 'utf8');

    assert.deepStrictEqual(outline(analyze(source).documentSymbols), [
      'class Inner',
      '  field i: int',
      '  field a: char[]',
      '  field ch: char',
      'variable ii: int',
      'variable jj: int',
      'variable arr: int[]',
      'variable a: char',
      'variable b: char',
      'variable arr2: char[]',
      'constant const1: int',
      'constant const2: char',
      'method Func: int',
      'method Math: void',
      'method Structs: void',
      'method Call: int',
      'method main: void'
    ]);
  });
});
