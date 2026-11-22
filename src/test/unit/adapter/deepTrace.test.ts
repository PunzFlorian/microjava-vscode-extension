import * as assert from 'assert';

import { joinSymbols } from '../../../adapter/join';
import { SymbolInfo, Symtab } from '../../../adapter/protocol';
import { buildTraceTree, deepestRuleAt, walkTree } from '../../../adapter/trace';
import { resolveUses } from '../../../adapter/useResolution';
import { deepTrace, DEPTH } from '../support/deepTrace';

// A parser that recurses without consuming a token leaves a trace thousands of levels deep;
// the walkers must not overflow the JS stack on it.

const x: SymbolInfo = { name: 'x', kind: 'Var', type: 'int', level: 0, adr: 0 };
const symtab: Symtab = {
    predeclared: [],
    program: { name: 'P', kind: 'Prog', type: null, level: 0, members: [x] },
};

suite('a trace thousands of levels deep', () => {
    const tree = buildTraceTree(deepTrace());

    test('walkTree visits every node, in source order', () => {
        const names = walkTree(tree).map((node) => node.name);
        assert.strictEqual(names.length, DEPTH + 6);
        assert.deepStrictEqual(names.slice(0, 3), ['Program$0', 'check$0', 'Expr$0']);
        assert.deepStrictEqual(names.slice(-4), ['VarDecl$0', 'check$1', 'Designator$0', 'check$2']);
    });

    test('deepestRuleAt finds the innermost rule', () => {
        assert.strictEqual(deepestRuleAt(tree, 3, 5)?.name, 'Designator$0');
        assert.strictEqual(deepestRuleAt(tree, 2, 5)?.name, 'VarDecl$0');
    });

    test('joinSymbols binds the declaration at the bottom', () => {
        const join = joinSymbols(tree, symtab);
        assert.deepStrictEqual(
            join.bindings.map((binding) => [binding.name, binding.line]),
            [
                ['P', 1],
                ['x', 2],
            ],
        );
        assert.strictEqual(join.bySymbol.get(x)?.node.parent?.name, 'VarDecl$0');
    });

    test('resolveUses binds the use at the bottom', () => {
        const uses = resolveUses(tree, symtab);
        assert.deepStrictEqual(
            uses.map((use) => [use.name, use.line, use.via]),
            [['x', 3, 'scope-chain']],
        );
        assert.strictEqual(uses[0].symbol, x);
    });
});
