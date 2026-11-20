import * as assert from 'assert';
import { CompletionItem } from 'vscode-languageserver';

import { Symtab } from '../../../adapter/protocol';
import { buildCompletions, fallbackCompletions, KEYWORDS, scopedCompletions } from '../../../server/completions';
import { analyze } from '../support/analyzeHelper';
import { symtabOf } from '../support/analyzeResult';
import { fixtureLines, golden } from '../support/files';

function itemFor(label: string, symbols: Parameters<typeof buildCompletions>[0]) {
    const item = buildCompletions(symbols).find((completion) => completion.label === label);
    assert.ok(item, `no completion offered for ${label}`);
    return item;
}

suite('completions', () => {
    test('a class is inserted bare, not as a call', () => {
        // MicroJava has no constructors: `new Node;` takes no argument list and a
        // class name is otherwise a type. `Node()` never parses.
        const item = itemFor('Node', { classes: ['Node'], methods: [], variables: [] });

        assert.strictEqual(item.insertText, undefined);
        assert.strictEqual(item.insertTextFormat, undefined);
        assert.strictEqual(item.label, 'Node');
    });

    test('a singleton is inserted bare too', () => {
        // The collector puts singletons in the same bucket as classes, so this is
        // the same code path - but a singleton is used as `Cfg.width`, which makes
        // a trailing `()` just as wrong.
        const { classes } = analyze('program P singleton Cfg { int width; } { void main() { } }');
        assert.ok(classes.includes('Cfg'));

        const item = itemFor('Cfg', { classes, methods: [], variables: [] });
        assert.strictEqual(item.insertText, undefined);
    });

    test('a method still completes to a call with the cursor between the parens', () => {
        const item = itemFor('doIt', { classes: [], methods: ['doIt'], variables: [] });

        assert.strictEqual(item.insertText, 'doIt($0)');
        assert.strictEqual(item.insertTextFormat, 2, 'snippet format');
    });

    test('a variable is inserted bare', () => {
        const item = itemFor('count', { classes: [], methods: [], variables: ['count'] });
        assert.strictEqual(item.insertText, undefined);
    });

    test('keywords are offered', () => {
        const labels = buildCompletions({ classes: [], methods: [], variables: [] }).map((c) => c.label);
        KEYWORDS.forEach((keyword) => assert.ok(labels.includes(keyword), `missing keyword ${keyword}`));
    });

    test('nothing offered for a class carries a snippet, on a real course file', () => {
        const source = `program Test
  class Inner { int i; }
  Inner in;
{
  void main()
    Inner local;
  {
    local = new Inner;
  }
}`;
        const { classes, methods, variables } = analyze(source);
        const items = buildCompletions({ classes, methods, variables });

        const classItems = items.filter((item) => item.detail === 'Class');
        assert.ok(classItems.length > 0, 'expected at least one class completion');
        classItems.forEach((item) => {
            assert.strictEqual(item.insertText, undefined, `${item.label} should insert bare`);
        });
    });
});

/** Completion at `|` in `source`, against a recorded symbol table. */
function completeAt(source: string, symtab: Symtab): CompletionItem[] {
    const offset = source.indexOf('|');
    assert.ok(offset >= 0, 'no caret marker');
    const text = source.slice(0, offset) + source.slice(offset + 1);
    const before = text.slice(0, offset).split('\n');
    const caret = { line: before.length - 1, character: before[before.length - 1].length };
    const { documentSymbols, methodScopes } = analyze(text);
    return scopedCompletions({
        symtab,
        outline: documentSymbols,
        methods: methodScopes,
        caret,
        linePrefix: before[before.length - 1],
    });
}

suite("completion without the compiler's table", () => {
    function fallbackAt(source: string): CompletionItem[] {
        const offset = source.indexOf('|');
        const text = source.slice(0, offset) + source.slice(offset + 1);
        const before = text.slice(0, offset).split('\n');
        const { variables, methods, classes, documentSymbols, methodScopes } = analyze(text);
        return fallbackCompletions(
            { variables, methods, classes },
            {
                outline: documentSymbols,
                methods: methodScopes,
                caret: { line: before.length - 1, character: before[before.length - 1].length },
                linePrefix: before[before.length - 1],
            },
        );
    }

    test("after a dot, the fields of the class from the editor's own parse, not every name (#40)", () => {
        const source = 'program P class Node { int val; Node next; } Node head; { void main () { head.| } }';
        assert.deepStrictEqual(labels(fallbackAt(source)).sort(), ['next', 'val']);
        assert.deepStrictEqual(fallbackAt(source.replace('head.|', 'main.|')), [], 'not a class');
    });

    test('elsewhere the flat list, keywords included', () => {
        const items = labels(fallbackAt('program P int x; { void main () { | } }'));
        assert.ok(items.includes('x') && items.includes('while'));
    });
});

/** `test.mj` with `insert` placed after the 1-based `line`. */
function testWith(line: number, insert: string): string {
    const lines = fixtureLines('test');
    lines.splice(line, 0, insert);
    return lines.join('\n');
}

function labels(items: CompletionItem[]): string[] {
    return items.map((item) => item.label);
}

function item(items: CompletionItem[], label: string): CompletionItem {
    const found = items.find((candidate) => candidate.label === label);
    assert.ok(found, `no completion offered for ${label}`);
    return found;
}

suite('scoped completions', () => {
    const symtab = symtabOf(golden('test'));

    test("a method's locals shadow the globals they hide, and sort first", () => {
        const items = completeAt(testWith(25, '        |'), symtab); // inside Math
        const arr = items.filter((candidate) => candidate.label === 'arr');
        assert.strictEqual(arr.length, 1, 'the global arr is hidden, not offered twice');
        assert.strictEqual(arr[0].detail, 'Inner[]');
        assert.ok(arr[0].sortText! < item(items, 'ii').sortText!, 'locals before globals');
        assert.ok(item(items, 'while').sortText! > item(items, 'ii').sortText!, 'keywords last');
    });

    test("another method's locals are not offered", () => {
        const items = completeAt(testWith(40, '        |'), symtab); // inside Structs
        assert.ok(labels(items).includes('ii'));
        ['j', 'k', 'in'].forEach((local) => assert.ok(!labels(items).includes(local), `${local} belongs to Math`));
    });

    test('in the declarations no method scope applies', () => {
        const items = completeAt(testWith(12, '    |'), symtab);
        assert.ok(!labels(items).includes('in'));
        assert.ok(labels(items).includes('Inner'));
    });

    test('details come from the compiler: signatures and constant values', () => {
        const items = completeAt(testWith(25, '        |'), symtab);
        assert.strictEqual(item(items, 'Func').detail, 'int Func(int i)');
        assert.strictEqual(item(items, 'Func').insertText, 'Func($0)');
        assert.strictEqual(item(items, 'const1').detail, 'final int = 3');
        assert.strictEqual(item(items, 'const2').detail, "final char = 'w'");
        assert.strictEqual(item(items, 'len').insertText, 'len($0)');
    });

    test('a name declared since the last good analysis comes from the buffer', () => {
        // The recorded table predates both: a stale analysis must not hide what was just typed.
        const source = testWith(22, '        int fresh;').replace(
            '{\n    int Func',
            '{\n    void Later () { }\n    int Func',
        );
        const items = completeAt(source.replace('arr[7].i = 17;', 'arr[7].i = 17; |'), symtab);
        assert.strictEqual(item(items, 'fresh').detail, 'int');
        assert.strictEqual(item(items, 'Later').detail, 'void Later(…)');
    });

    test("after a dot only the fields of the designator's class, on a broken line", () => {
        for (const designator of ['arr[7].', 'in.', 'arr[i + Func(2)]. c']) {
            const items = completeAt(testWith(25, `        ${designator}|`), symtab);
            assert.deepStrictEqual(labels(items).sort(), ['a', 'ch', 'i'], designator);
            assert.strictEqual(item(items, 'a').detail, 'char[]');
        }
    });

    test("a variable retyped since the last good analysis offers its new type's fields (#43)", () => {
        // The recorded table still says `Inner in;`.
        const retyped = testWith(2, '    class Other { int z; }').replace('        Inner in;', '        Other in;');
        assert.deepStrictEqual(labels(completeAt(retyped.replace('arr[7].i = 17;', 'in.|'), symtab)), ['z']);
        assert.strictEqual(item(completeAt(retyped.replace('arr[7].i = 17;', '|'), symtab), 'in').detail, 'Other');

        const toInt = fixtureLines('test').join('\n').replace('        Inner in;', '        int in;');
        assert.deepStrictEqual(completeAt(toInt.replace('arr[7].i = 17;', 'in.|'), symtab), []);
    });

    test('after a dot nothing for a non-class', () => {
        for (const designator of ['ii.', 'arr.', 'arr[1][2].', 'nope.']) {
            assert.deepStrictEqual(completeAt(testWith(25, `        ${designator}|`), symtab), [], designator);
        }
    });

    test("a singleton's fields, from the compiler or from the buffer", () => {
        const source = 'program P singleton Cfg { int width; char[] title; } { void main() { Cfg.| } }';
        const compiled: Symtab = {
            predeclared: [],
            program: {
                name: 'P',
                kind: 'Prog',
                type: null,
                level: 0,
                members: [
                    {
                        name: 'Cfg',
                        kind: 'Var',
                        type: 'class',
                        level: 0,
                        adr: 0,
                        members: [{ name: 'width', kind: 'Var', type: 'int', level: 1, adr: 0 }],
                    },
                ],
            },
        };
        assert.deepStrictEqual(labels(completeAt(source, compiled)), ['width'], 'compiler first');

        const empty: Symtab = {
            predeclared: [],
            program: { name: 'P', kind: 'Prog', type: null, level: 0, members: [] },
        };
        assert.deepStrictEqual(
            labels(completeAt(source, empty)).sort(),
            ['title', 'width'],
            'buffer when the table has not seen it',
        );
    });
});
