import * as assert from 'assert';

import { joinAnalysis } from '../../../adapter/join';
import { SymbolInfo } from '../../../adapter/protocol';
import { resolveAnalysis, useAt, usesOf, UseBinding } from '../../../adapter/useResolution';
import { symtabOf } from '../support/analyzeResult';
import { golden } from '../support/files';

// Recorded `mj/analyze` responses: no JVM or compiler jar needed. Re-record with `npm run record:goldens`.

/** The fixtures the reference compiler accepted with no errors at all. */
const CLEAN = ['prims', 'test', 'Valid', 'Singleton'];
const ERRORED = ['SyntaxError', 'SemanticError', 'UnresolvedField'];
const DAMAGED = ['Garbage', 'HalfWritten', 'Panic'];
const ALL = [...CLEAN, ...ERRORED, ...DAMAGED];

function member(container: SymbolInfo | null, name: string): SymbolInfo {
    const found = container?.members?.find((m) => m.name === name);
    assert.ok(found, `expected a member named ${name}`);
    return found;
}

function at(uses: UseBinding[], line: number, col: number): UseBinding {
    const found = useAt(uses, line, col);
    assert.ok(found, `expected a use at ${line}:${col}`);
    return found;
}

suite('use resolution', () => {
    test('every use resolves, on every fixture the compiler accepted', () => {
        // The headline measurement. A file with zero errors is one the compiler
        // resolved completely, so anything this cannot resolve is this being
        // wrong - there is no third explanation.
        for (const fixture of CLEAN) {
            const result = golden(fixture);
            assert.strictEqual(result.errorCount, 0, `${fixture} was supposed to be clean`);
            const unresolved = resolveAnalysis(result).filter((use) => use.via === 'unresolved');
            assert.deepStrictEqual(
                unresolved.map((u) => `${u.name}@${u.line}:${u.col}`),
                [],
                `${fixture} had uses this could not resolve`,
            );
        }
    });

    test('declarations and uses account for every identifier token', () => {
        // What makes a references list complete rather than best-effort. If a
        // future grammar change adds a rule that consumes an identifier, USE_RULES
        // misses it silently and rename starts dropping occurrences - this is the
        // test that catches that, not the resolution test above.
        for (const fixture of CLEAN) {
            const result = golden(fixture);
            const idents = result.tokens.filter((token) => token.kind === 'ident');
            const join = joinAnalysis(result);
            const covered = new Set<string>();
            for (const site of [...join.bindings, ...join.unresolved]) {
                covered.add(`${site.line}:${site.col}`);
            }
            for (const use of resolveAnalysis(result)) {
                covered.add(`${use.line}:${use.col}`);
            }
            const missed = idents.filter((token) => !covered.has(`${token.line}:${token.col}`));
            assert.deepStrictEqual(
                missed.map((t) => `${t.val}@${t.line}:${t.col}`),
                [],
                `${fixture} has identifier tokens that are neither a declaration nor a use`,
            );
        }
    });

    test('a shadowed name binds to the innermost declaration', () => {
        // `test.mj` declares a global `int[] arr` at :10 and a local `Inner[] arr`
        // at :22 inside `Math`. A plain name lookup finds the global first.
        const result = golden('test');
        const uses = resolveAnalysis(result);
        const program = symtabOf(result).program;
        const local = member(member(program, 'Math'), 'arr');
        const global = member(program, 'arr');
        assert.strictEqual(local.type, 'Inner[]');
        assert.strictEqual(global.type, 'int[]');

        for (const line of [24, 25, 26]) {
            const use = at(uses, line, 9);
            assert.strictEqual(use.symbol, local, `arr@${line} bound to the wrong declaration`);
            assert.strictEqual(use.via, 'scope-chain');
        }
        assert.strictEqual(at(uses, 33, 15).symbol, local);
    });

    test('a field resolves through the type of the ident before it', () => {
        // The half of the shadowing case that cannot be faked. `arr[7].i` finds a
        // field `i` only because `arr` resolved to `Inner[]`; the global `int[]`
        // has no members at all, so a wrong base breaks here rather than passing.
        const result = golden('test');
        const uses = resolveAnalysis(result);
        const innerI = member(member(symtabOf(result).program, 'Inner'), 'i');

        for (const [line, col] of [
            [26, 16],
            [29, 12],
            [33, 22],
        ]) {
            const use = at(uses, line, col);
            assert.strictEqual(use.kind, 'field');
            assert.strictEqual(use.via, 'field');
            assert.strictEqual(use.symbol, innerI, `.i@${line}:${col} resolved to the wrong field`);
        }
    });

    test('the scope chain is never deeper than method then program', () => {
        // MicroJava has no block-level scope - a method's locals sit between its
        // signature and its block. The chain being short is why a plain lookup per
        // container is enough; if this ever fails the language grew a scope and
        // the resolver needs to know about it.
        for (const fixture of ALL) {
            for (const use of resolveAnalysis(golden(fixture))) {
                assert.ok(
                    use.chain.length <= 2,
                    `${fixture}: ${use.name}@${use.line}:${use.col} searched ${use.chain.length} containers`,
                );
            }
        }
    });

    test('an unresolvable use is one the compiler also rejected', () => {
        // Agreement rather than assertion: `SemanticError.mj` uses a name that was
        // never declared, and the compiler says so too. Resolving it would mean
        // inventing a declaration.
        const result = golden('SemanticError');
        const unresolved = resolveAnalysis(result).filter((use) => use.via === 'unresolved');
        assert.deepStrictEqual(
            unresolved.map((u) => `${u.name}@${u.line}:${u.col}`),
            ['undefinedVar@6:9'],
        );
        // Matched on the message's `argument`, not on its position: the compiler
        // reports NOT_FOUND at column 21 - the `;` - because `Errors.error` is
        // called with the parser's current position, which has already moved past
        // the name. The use itself is at column 9. Same trap the diagnostics path
        // carries; the argument is the reliable link between the two.
        assert.ok(
            result.errors.some((error) => error.code === 'NOT_FOUND' && error.argument === 'undefinedVar'),
            'the compiler was supposed to reject this name too',
        );
    });

    test('a predeclared name resolves to no symbol, rather than to a wrong one', () => {
        // `int`, `char`, `len`, `ord` have no declaration site, so there is
        // nowhere to jump. Reporting `predeclared` with a null symbol is what lets
        // the editor say so instead of looking broken or jumping somewhere else.
        const uses = resolveAnalysis(golden('test'));
        const predeclared = uses.filter((use) => use.via === 'predeclared');
        assert.ok(predeclared.length > 0, 'test.mj uses int and char');
        for (const use of predeclared) {
            assert.strictEqual(use.symbol, null, `${use.name}@${use.line} was given a declaration it has not got`);
        }
    });

    test('a type name resolves to the class it names', () => {
        const result = golden('test');
        const uses = resolveAnalysis(result);
        const inner = member(symtabOf(result).program, 'Inner');
        // `Inner in;` at :21 is a Type; `new Inner` at :24 is a Factor.
        assert.strictEqual(at(uses, 21, 9).symbol, inner);
        assert.strictEqual(at(uses, 24, 19).symbol, inner);
        assert.strictEqual(at(uses, 24, 19).via, 'program-type');
    });

    test('a caret inside a name finds it, and one past the end does not', () => {
        // A goto-definition request arrives as a caret, not as a name. `col` is
        // 1-based and inclusive, so `arr` at column 9 occupies 9, 10 and 11.
        const uses = resolveAnalysis(golden('test'));
        assert.ok(useAt(uses, 24, 9), 'the first column of a name is inside it');
        assert.ok(useAt(uses, 24, 11), 'the last column of a name is inside it');
        assert.strictEqual(useAt(uses, 24, 12), null, 'the column after a name is outside it');
        assert.strictEqual(useAt(uses, 23, 9), null, 'a line with no use has none');
    });

    test('every use of one declaration comes back, not just the first', () => {
        // The inverse direction, and what `references` and rename are built on.
        // The local `arr` is used at 24, 25, 26 and 33 and nowhere else - the
        // global of the same name is used nowhere at all.
        const result = golden('test');
        const uses = resolveAnalysis(result);
        const program = symtabOf(result).program;
        const local = member(member(program, 'Math'), 'arr');

        assert.deepStrictEqual(
            usesOf(uses, local).map((use) => `${use.line}:${use.col}`),
            ['24:9', '25:9', '26:9', '33:15'],
        );
        assert.deepStrictEqual(usesOf(uses, member(program, 'arr')), []);
    });

    test('a damaged file yields no use it cannot stand behind', () => {
        // The resolver inherits the parser's recovery confusion, and that is the
        // right behaviour: on `Garbage.mj` it reports nothing for three names
        // rather than something confidently wrong. What it must never do is throw
        // or invent a position.
        for (const fixture of [...ERRORED, ...DAMAGED]) {
            for (const use of resolveAnalysis(golden(fixture))) {
                assert.ok(use.line >= 1 && use.col >= 1, `${fixture}: ${use.name} has an impossible position`);
                assert.ok(use.name.length > 0, `${fixture}: a use with no name`);
                if (use.via === 'unresolved') {
                    assert.strictEqual(use.symbol, null);
                } else {
                    assert.ok(use.symbol !== null || use.via === 'predeclared');
                }
            }
        }
    });
});
