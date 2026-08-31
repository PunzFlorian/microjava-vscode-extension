import * as assert from 'assert';
import { analyze } from './analyzeHelper';

const VALID_PROGRAM = `program P
  final int MAX = 10;
  int g1, g2;
  class Node { int a, b, c; }
{
  void main(int p1)
    int x, y;
  {
    x = 1;
    y = x + p1;
    if (y < MAX) print(y);
    while (y > 0) y--;
    read(x);
  }
}`;

suite('MicroJava grammar', () => {

  test('accepts a program using every global declaration form', () => {
    assert.deepStrictEqual(analyze(VALID_PROGRAM).errors, []);
  });

  test('accepts block comments', () => {
    // Verified against the reference jar: /* */ compiles with no errors.
    const result = analyze(`program P
{
  /* a block comment
     spanning lines */
  void main() { print(1); /* trailing */ }
}`);

    assert.deepStrictEqual(result.errors, []);
  });

  test('rejects line comments', () => {
    // Not a gap in the grammar: this MicroJava variant genuinely has no //
    // comments, and the reference jar reports "invalid global declaration".
    const result = analyze(`program P
// a line comment
{ void main() { } }`);

    assert.strictEqual(result.errors.length, 1);
    assert.strictEqual(result.errors[0].line, 2);
  });

  test('reports lexical errors', () => {
    const result = analyze('program P { void main() { print(#); } }');

    assert.ok(
      result.errors.some(error => /token recognition error/.test(error.message)),
      `expected a lexer error, got ${JSON.stringify(result.errors)}`
    );
  });

  test('reports a missing semicolon', () => {
    const result = analyze(`program P
{
  void main() { print(1) }
}`);

    assert.ok(result.errors.length > 0);
    assert.strictEqual(result.errors[0].line, 3);
  });

  test('accepts singleton declarations with initializers', () => {
    const result = analyze(`program P
  singleton Config { int size; } (42)
{
  void main() { print(1); }
}`);

    assert.deepStrictEqual(result.errors, []);
  });

  test('accepts every assignment operator', () => {
    const result = analyze(`program P
{
  void main()
    int x;
  {
    x = 1; x += 1; x -= 1; x *= 2; x /= 2; x %= 2; x++; x--;
  }
}`);

    assert.deepStrictEqual(result.errors, []);
  });
});
