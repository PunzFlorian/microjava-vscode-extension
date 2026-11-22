import * as assert from 'assert';
import { analyze } from '../support/analyzeHelper';

suite('SymbolCollector', () => {
    test('collects every name in a multi-name local declaration', () => {
        const result = analyze(`program P
{
  void main()
    int a, b, c;
  { a = 1; }
}`);

        assert.deepStrictEqual(result.variables.sort(), ['a', 'b', 'c']);
    });

    test('collects globals, constants, fields and formal parameters', () => {
        const result = analyze(`program P
  final int MAX = 10;
  int g1, g2;
  class Node { int f1, f2; }
{
  void main(int p1, char p2)
    int loc;
  { loc = 0; }
}`);

        assert.deepStrictEqual(result.variables.sort(), ['MAX', 'f1', 'f2', 'g1', 'g2', 'loc', 'p1', 'p2']);
    });

    test('collects class and singleton names', () => {
        const result = analyze(`program P
  class Node { int a; }
  singleton Config { int b; }
{
  void main() { }
}`);

        assert.deepStrictEqual(result.classes.sort(), ['Config', 'Node']);
    });

    test('collects method names', () => {
        const result = analyze(`program P
{
  int helper(int n) { return n; }
  void main() { }
}`);

        assert.deepStrictEqual(result.methods.sort(), ['helper', 'main']);
    });

    test('does not collect the type name as a variable', () => {
        const result = analyze(`program P
  Node n;
  class Node { int a; }
{
  void main() { }
}`);

        assert.ok(!result.variables.includes('Node'), 'type name leaked into variables');
        assert.ok(result.variables.includes('n'));
    });

    test('reports each name once when it occurs in several scopes', () => {
        const result = analyze(`program P
{
  void first()
    int x;
  { x = 1; }
  void main()
    int x;
  { x = 2; }
}`);

        assert.deepStrictEqual(result.variables, ['x']);
    });

    test('collects array declarations', () => {
        const result = analyze(`program P
  int[] data;
{
  void main()
    char[] buf;
  { }
}`);

        assert.deepStrictEqual(result.variables.sort(), ['buf', 'data']);
    });
});
