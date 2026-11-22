import * as assert from 'assert';
import { SymbolNode, SymbolPosition } from '../../../server/symbols';
import { analyze } from '../support/analyzeHelper';
import { fixture } from '../support/files';

/** `kind name: detail` per node, so a whole outline can be asserted at once. */
function outline(nodes: SymbolNode[], depth = 0): string[] {
    return nodes.flatMap((node) => [
        `${'  '.repeat(depth)}${node.kind} ${node.name}${node.detail ? `: ${node.detail}` : ''}`,
        ...outline(node.children, depth + 1),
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
            'method main: void',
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
            end: { line: 1, character: 12 },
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
            outline(result.documentSymbols).some((line) => line.includes('Node')),
            `no outline for a broken file: ${JSON.stringify(outline(result.documentSymbols))}`,
        );
    });

    test('outlines the course file test.mj', () => {
        const source = fixture('test.mj');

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
            'method main: void',
        ]);
    });
});

/**
 * What VS Code validates per symbol, and throws on the whole request for.
 *
 * `new DocumentSymbol(...)` rejects a `selectionRange` that is not inside its
 * `range`, and the client converts a batch - so one bad node does not lose one
 * entry, it loses the outline. That is how this reached a real editor as
 * `Request textDocument/documentSymbol failed`.
 */
function containmentViolations(nodes: SymbolNode[], path = ''): string[] {
    return nodes.flatMap((node) => {
        const inside =
            notBefore(node.selectionRange.start, node.range.start) &&
            notBefore(node.range.end, node.selectionRange.end);
        return [
            ...(inside ? [] : [`${path}${node.name}: ${JSON.stringify(node)}`]),
            ...containmentViolations(node.children, `${path}${node.name}/`),
        ];
    });
}

function notBefore(left: SymbolPosition, right: SymbolPosition): boolean {
    return left.line > right.line || (left.line === right.line && left.character >= right.character);
}

function names(nodes: SymbolNode[]): string[] {
    return nodes.flatMap((node) => [node.name, ...names(node.children)]);
}

/**
 * The outline while a file is being typed, which is most of the time it is read.
 *
 * Two defects lived here and both only appear on input no fixture had, so both
 * are pinned by construction rather than by example: one throwing accessor and
 * one token the parser invented. See `identOf` in `symbols.ts`.
 */
suite('document symbols, while the file is unfinished', () => {
    test('a declaration the parser had to recover inside keeps its name out of the outline', () => {
        // The reduced case a mutation sweep found: `final` typed as `finaconst1`
        // leaves the parser wanting an IDENT it can only invent, and an invented
        // token carries the text `<missing IDENT>`, 15 characters wide, at a
        // position it does not occupy - so its `selectionRange` escaped the
        // declaration and the request failed.
        const result = analyze('program Test\n\n    finaconst1 = 3;\n{\n    void main ( ) { }\n}\n');

        assert.deepStrictEqual(containmentViolations(result.documentSymbols), []);
        assert.ok(
            !names(result.documentSymbols).some((name) => name.includes('<missing')),
            outline(result.documentSymbols).join(', '),
        );
        assert.ok(
            !result.variables.some((name) => name.includes('<missing')),
            `and completion does not offer it either: ${result.variables.join(', ')}`,
        );
    });

    test('a class whose name has not been typed yet does not fail the request', () => {
        // `ctx.IDENT()` on a single-IDENT rule is `getToken`, which throws rather
        // than answering undefined - so `if (ctx.IDENT())` guarded nothing and the
        // throw escaped the visitor.
        assert.deepStrictEqual(outline(analyze('program P { class').documentSymbols), []);
        assert.deepStrictEqual(outline(analyze('program P { class Node').documentSymbols), []);
        assert.deepStrictEqual(outline(analyze('program P { final int').documentSymbols), []);
        // And a name that *has* been typed is still reported, half-written rule or
        // not - dropping the outline until the file parses is the other failure.
        assert.deepStrictEqual(outline(analyze('program P { void main (').documentSymbols), ['method main: void']);
    });

    test('every prefix of the course file has an outline VS Code would accept', function () {
        // About 1 s alone; the 2 s default times out on a loaded machine.
        this.timeout(10000);
        // Typing the file one character at a time, as a student does.
        const source = fixture('test.mj');
        const failures: string[] = [];

        for (let length = 1; length <= source.length; length++) {
            const prefix = source.slice(0, length);
            try {
                const symbols = analyze(prefix).documentSymbols;
                failures.push(...containmentViolations(symbols).map((violation) => `at ${length}: ${violation}`));
                failures.push(
                    ...names(symbols)
                        .filter((name) => name.includes('<missing'))
                        .map((name) => `at ${length}: invented name ${name}`),
                );
            } catch (error) {
                failures.push(`at ${length}: threw ${error instanceof Error ? error.message : String(error)}`);
            }
        }

        assert.deepStrictEqual(failures.slice(0, 5), [], `${failures.length} prefixes are not answerable`);
    });
});
