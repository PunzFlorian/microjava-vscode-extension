import * as assert from 'assert';

import {
    definitionAt,
    hoverAt,
    prepareRenameAt,
    referencesAt,
    renameAt,
    SEMANTIC_TOKENS_LEGEND,
    semanticTokensOf,
} from '../../../server/resolution';
import { golden } from '../support/files';

const URI = 'file:///test.mj';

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
            end: { line: 21, character: 19 },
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
        assert.strictEqual(definitionAt(test, URI, at(24, 13)), null, 'two columns past a name');
        // `int` at 20:9 is predeclared: it exists, and it exists nowhere in the file.
        assert.strictEqual(definitionAt(test, URI, at(20, 9)), null, 'a predeclared type name');
        // The compiler rejects this name too, so inventing a target would be worse.
        assert.strictEqual(definitionAt(golden('SemanticError'), URI, at(6, 9)), null, 'an undeclared name');
    });

    test('a caret right after a name, where double-click and F2 leave it, still finds it (#38)', () => {
        const test = golden('test');
        // `arr` is 24:9-11; 24:12 is the space after it.
        assert.deepStrictEqual(definitionAt(test, URI, at(24, 12))?.range.start, { line: 21, character: 16 });
        assert.strictEqual(referencesAt(test, URI, at(24, 12), false).length, 4);
        assert.ok(hoverAt(test, at(24, 12)));
        assert.deepStrictEqual(prepareRenameAt(test, at(24, 12)), {
            start: { line: 23, character: 8 },
            end: { line: 23, character: 11 },
        });
        // A field too: `.i` is 26:16, 26:17 the space after it.
        assert.deepStrictEqual(definitionAt(test, URI, at(26, 17))?.range.start, { line: 3, character: 12 });
    });

    test('references finds every use, from a use or from the declaration', () => {
        const test = golden('test');
        const expected = [
            { line: 23, character: 8 },
            { line: 24, character: 8 },
            { line: 25, character: 8 },
            { line: 32, character: 14 },
        ];
        for (const caret of [at(24, 9), at(22, 17)]) {
            const found = referencesAt(test, URI, caret, false);
            assert.deepStrictEqual(
                found.map((l) => l.range.start),
                expected,
            );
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

suite('hover', () => {
    function value(hover: ReturnType<typeof hoverAt>): string {
        assert.ok(hover);
        const contents = hover.contents as { kind: string; value: string };
        return contents.value;
    }

    test('a variable reads back as the declaration the student wrote', () => {
        // The local, not the global it shadows - the type is how you can tell.
        assert.strictEqual(value(hoverAt(golden('test'), at(24, 9))), '```microjava\nInner[] arr\n```');
    });

    test('a method reads back with its parameters, and without its locals', () => {
        // `Func` declares one parameter `int i`; `Math` declares seven locals and
        // no parameters. Slicing at `parameterCount` is what keeps the locals out.
        assert.strictEqual(value(hoverAt(golden('test'), at(31, 21))), '```microjava\nint Func(int i)\n```');
        assert.strictEqual(value(hoverAt(golden('test'), at(19, 10))), '```microjava\nvoid Math()\n```');
    });

    test('a constant shows its value, which is the thing worth showing', () => {
        assert.strictEqual(value(hoverAt(golden('test'), at(14, 15))), '```microjava\nfinal int const1 = 3\n```');
    });

    test('a field is qualified by the class that holds it', () => {
        assert.strictEqual(value(hoverAt(golden('test'), at(26, 16))), '```microjava\nint Inner.i\n```');
    });

    test('the highlighted range is the name under the caret, not its declaration', () => {
        // The use is on line 24 and the declaration on line 22. Answering with
        // the declaration's range highlights a different line than the one being
        // hovered, which reads as the tooltip describing the wrong thing.
        const hover = hoverAt(golden('test'), at(24, 9));
        assert.ok(hover);
        assert.deepStrictEqual(hover.range, {
            start: { line: 23, character: 8 },
            end: { line: 23, character: 11 },
        });
    });

    test('nothing, predeclared, and undeclared all hover to nothing', () => {
        const test = golden('test');
        assert.strictEqual(hoverAt(test, at(23, 1)), null, 'a line with no identifier');
        assert.strictEqual(hoverAt(test, at(20, 9)), null, 'a predeclared type name');
        assert.strictEqual(hoverAt(golden('SemanticError'), at(6, 9)), null, 'an undeclared name');
    });
});

suite('rename', () => {
    const URI_KEY = URI;

    function edits(result: ReturnType<typeof renameAt>): { line: number; character: number }[] {
        assert.ok(typeof result !== 'string', `expected an edit, got refusal: ${result}`);
        return (result.changes?.[URI_KEY] ?? []).map((edit) => edit.range.start);
    }

    test('renaming rewrites the declaration and every use of it', () => {
        // The whole point, and the thing the completeness measurement licenses:
        // four uses plus the declaration. Missing one leaves a program that still
        // compiles and means something else.
        const found = edits(renameAt(golden('test'), URI, at(24, 9), 'items'));
        assert.deepStrictEqual(found, [
            { line: 21, character: 16 },
            { line: 23, character: 8 },
            { line: 24, character: 8 },
            { line: 25, character: 8 },
            { line: 32, character: 14 },
        ]);
    });

    test('renaming the shadowed global leaves the local`s uses alone', () => {
        // The global `int[] arr` is used nowhere, so renaming it must rewrite
        // exactly one thing: its own declaration on line 10. Rewriting the
        // local's four uses here would repoint them at a declaration that no
        // longer has that name.
        assert.deepStrictEqual(edits(renameAt(golden('test'), URI, at(10, 11), 'sizes')), [{ line: 9, character: 10 }]);
    });

    test('every edit carries the new name and the old name`s extent', () => {
        const result = renameAt(golden('test'), URI, at(24, 9), 'items');
        assert.ok(typeof result !== 'string');
        for (const edit of result.changes?.[URI] ?? []) {
            assert.strictEqual(edit.newText, 'items');
            assert.strictEqual(edit.range.end.character - edit.range.start.character, 'arr'.length);
        }
    });

    test('a name the scanner would not return as an identifier is refused', () => {
        const test = golden('test');
        for (const bad of ['2fast', 'has space', 'has-dash', '', 'a.b']) {
            const result = renameAt(test, URI, at(24, 9), bad);
            assert.strictEqual(typeof result, 'string', `\`${bad}\` should have been refused`);
        }
        // A valid one, so the test above is not passing by refusing everything.
        assert.notStrictEqual(typeof renameAt(test, URI, at(24, 9), '_items2'), 'string');
    });

    test('a keyword and a predeclared name are both refused', () => {
        const test = golden('test');
        assert.strictEqual(typeof renameAt(test, URI, at(24, 9), 'while'), 'string');
        assert.strictEqual(typeof renameAt(test, URI, at(24, 9), 'class'), 'string');
        assert.strictEqual(typeof renameAt(test, URI, at(24, 9), 'len'), 'string');
        assert.strictEqual(typeof renameAt(test, URI, at(24, 9), 'int'), 'string');
    });

    test('a name already declared in the same container is refused', () => {
        // `Math` already declares `i`. Renaming its `arr` to `i` is a collision
        // the compiler would report as DECL_NAME - produced by the rename, and
        // pointing at the student rather than at what caused it.
        const result = renameAt(golden('test'), URI, at(24, 9), 'i');
        assert.strictEqual(typeof result, 'string');
        assert.ok((result as string).includes('Math'), `the refusal should name the container: ${result}`);
    });

    test('a local renamed to a global it would hide is refused (#32)', () => {
        // `Structs` uses the global `ii` at 42:23. Renaming its local `i` (39:13)
        // to `ii` would make that use, and four more, mean the local instead -
        // a program that still compiles and silently means something else.
        const result = renameAt(golden('test'), URI, at(39, 13), 'ii');
        assert.strictEqual(typeof result, 'string');
        assert.ok((result as string).includes('42:'), `the refusal should point at the captured use: ${result}`);
    });

    test('a global renamed to a local that would hide it is refused (#32)', () => {
        // The reverse: `Math` declares a local `i` and uses the global `ii` at
        // 34:14. Renamed to `i`, that use would mean Math's local.
        const result = renameAt(golden('test'), URI, at(9, 9), 'i');
        assert.strictEqual(typeof result, 'string');
        assert.ok((result as string).includes('34:14') && (result as string).includes('Math'), `${result}`);
    });

    test('a rename that would make an unresolved use resolve is refused (#32)', () => {
        // `undefinedVar` at 6:9 is NOT_FOUND today. Renaming `x` to it would make
        // the error vanish by binding that use to `x` - a different program.
        const result = renameAt(golden('SemanticError'), URI, at(4, 9), 'undefinedVar');
        assert.strictEqual(typeof result, 'string');
        assert.ok((result as string).includes('6:9'), `${result}`);
    });

    test('shadowing that changes no use is still allowed', () => {
        // `jj` is used nowhere, so a local `i` hiding it inside Math changes
        // nothing; neither does `Call`'s local `i` becoming `ii`, since Call
        // never uses the global. Refusing these would be refusing legal code.
        assert.deepStrictEqual(edits(renameAt(golden('test'), URI, at(9, 13), 'i')), [{ line: 8, character: 12 }]);
        assert.notStrictEqual(typeof renameAt(golden('test'), URI, at(59, 13), 'ii'), 'string');
    });

    test('renaming to the same name changes nothing rather than rewriting five spots', () => {
        assert.deepStrictEqual(edits(renameAt(golden('test'), URI, at(24, 9), 'arr')), []);
    });

    test('a predeclared or undeclared name cannot be renamed', () => {
        const test = golden('test');
        assert.strictEqual(typeof renameAt(test, URI, at(20, 9), 'whole'), 'string', 'int is predeclared');
        assert.strictEqual(typeof renameAt(test, URI, at(23, 1), 'whatever'), 'string', 'nothing there');
        assert.strictEqual(
            typeof renameAt(golden('SemanticError'), URI, at(6, 9), 'declared'),
            'string',
            'the compiler could not resolve it either',
        );
    });

    test('prepareRename offers the extent of the name under the caret', () => {
        // Not the declaration's extent: this is the text the rename box edits, so
        // answering with line 22 while the caret is on line 24 puts the box on
        // the wrong occurrence.
        const prepared = prepareRenameAt(golden('test'), at(24, 9));
        assert.ok(typeof prepared !== 'string', `unexpected refusal: ${prepared}`);
        assert.deepStrictEqual(prepared, {
            start: { line: 23, character: 8 },
            end: { line: 23, character: 11 },
        });
    });

    test('prepareRename refuses with a reason rather than silently', () => {
        const test = golden('test');
        for (const caret of [at(23, 1), at(20, 9)]) {
            const prepared = prepareRenameAt(test, caret);
            assert.strictEqual(typeof prepared, 'string');
            assert.ok((prepared as string).length > 0, 'a refusal with no reason is a silent no-op');
        }
    });

    test('a rule this extension does not know blocks the rename, and names the rule', () => {
        // A student's `designator` instead of `Designator`: its idents are claimed
        // by no rule, so renaming `arr` would skip every use of it. Refusing is
        // the only answer that does not leave a program meaning something else.
        const renamed = golden('test');
        renamed.trace = renamed.trace.map((entry) =>
            entry.name.startsWith('Designator$')
                ? { ...entry, name: entry.name.replace('Designator', 'designator') }
                : entry.in?.startsWith('Designator$')
                  ? { ...entry, in: entry.in.replace('Designator', 'designator') }
                  : entry,
        );
        const result = renameAt(renamed, URI, at(22, 17), 'items');
        assert.strictEqual(typeof result, 'string');
        assert.match(result as string, /`designator`/);
        const prepared = prepareRenameAt(renamed, at(22, 17));
        assert.strictEqual(typeof prepared, 'string');
    });

    test('an occurrence the parser never reached blocks the rename', () => {
        const test = golden('test');
        const arr = test.tokens.find((token) => token.kind === 'ident' && token.val === 'arr');
        assert.ok(arr);
        test.tokens = [...test.tokens, { ...arr, line: 999, col: 1 }];
        const result = renameAt(test, URI, at(24, 9), 'items');
        assert.strictEqual(typeof result, 'string');
        assert.match(result as string, /line 999.*never reached/);
    });

    test('an unclaimed occurrence of a different name blocks nothing', () => {
        const test = golden('test');
        const ident = test.tokens.find((token) => token.kind === 'ident');
        assert.ok(ident);
        test.tokens = [...test.tokens, { ...ident, val: 'unrelated', line: 999, col: 1 }];
        assert.notStrictEqual(typeof renameAt(test, URI, at(24, 9), 'items'), 'string');
    });

    test('renaming a singleton field rewrites its `S.f` uses, not the global of the same name', () => {
        // Singleton.mj: `Counter.count` uses resolve through the singleton's own fields;
        // the global `count` on line 9 is a different symbol.
        assert.deepStrictEqual(edits(renameAt(golden('Singleton'), URI, at(2, 27), 'total')), [
            { line: 1, character: 26 },
            { line: 7, character: 12 },
            { line: 7, character: 28 },
            { line: 8, character: 20 },
        ]);
    });

    test('a field rename is refused while a same-named field use is unresolved', () => {
        // UnresolvedField.mj: `m` is undeclared, so `m.next` could be `Node.next`.
        const result = renameAt(golden('UnresolvedField'), URI, at(2, 20), 'link');
        assert.strictEqual(typeof result, 'string');
        assert.ok((result as string).includes('9:7'), `${result}`);
    });
});

suite('semantic tokens', () => {
    /** Decodes the LSP delta encoding into `line:col type+modifiers`, 1-based like the fixture. */
    function decoded(data: number[]): Map<string, string> {
        const out = new Map<string, string>();
        let line = 0;
        let col = 0;
        for (let index = 0; index < data.length; index += 5) {
            const [deltaLine, deltaCol, , type, bits] = data.slice(index, index + 5);
            line += deltaLine;
            col = deltaLine === 0 ? col + deltaCol : deltaCol;
            const modifiers = SEMANTIC_TOKENS_LEGEND.tokenModifiers.filter((_, bit) => bits & (1 << bit));
            out.set(`${line + 1}:${col + 1}`, [SEMANTIC_TOKENS_LEGEND.tokenTypes[type], ...modifiers].join('+'));
        }
        return out;
    }

    test('each identifier is coloured by what the symbol table says it is', () => {
        const tokens = decoded(semanticTokensOf(golden('test')).data);
        const expected: Record<string, string> = {
            '1:9': 'namespace+declaration', // program Test
            '3:11': 'class+declaration', // class Inner
            '4:13': 'property+declaration', // Inner.i
            '10:11': 'variable+declaration+static', // global int[] arr
            '14:15': 'variable+declaration+readonly+static', // final int const1
            '17:9': 'method+declaration', // int Func
            '17:19': 'parameter+declaration', // (int i)
            '17:31': 'parameter', // return i*2
            '21:9': 'class', // Inner in
            '22:17': 'variable+declaration', // local Inner[] arr
            '24:9': 'variable', // arr = ..., the local, not the global
            '26:16': 'property', // arr[7].i
            '31:21': 'method', // Func(2)
            '34:14': 'variable+static', // i += ii
        };
        for (const [at, kind] of Object.entries(expected)) {
            assert.strictEqual(tokens.get(at), kind, `at ${at}`);
        }
        // Predeclared names stay with the grammar.
        assert.strictEqual(tokens.get('20:9'), undefined, '`int` is predeclared');
    });

    test('no symbol table means no tokens, not an error', () => {
        assert.deepStrictEqual(semanticTokensOf({ ...golden('test'), symtab: null }).data, []);
    });
});
