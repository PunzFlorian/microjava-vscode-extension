import * as assert from 'assert';

import { joinAnalysis, joinSymbols, JoinResult } from '../../../adapter/join';
import { SymbolInfo, TraceEntry } from '../../../adapter/protocol';
import { buildTraceTree, deepestRuleAt, isRuleNode, spanContains, walkTree } from '../../../adapter/trace';
import { symtabOf } from '../support/analyzeResult';
import { fixtureLines as source, golden } from '../support/files';

// Recorded `mj/analyze` responses: no JVM or compiler jar needed. Re-record with `npm run record:goldens`.

/** The five in-repo fixtures, then three deliberately damaged ones. */
const CLEAN = ['prims', 'test', 'Valid'];
const ERRORED = ['SyntaxError', 'SemanticError'];
const DAMAGED = ['Garbage', 'HalfWritten', 'Panic'];
const ALL = [...CLEAN, ...ERRORED, ...DAMAGED];

/**
 * Declaration counts, cross-checked against the source by hand rather than
 * against the implementation. `prims.mj` declares exactly SumCalc, num, total,
 * printSum, n, numbers, i, main.
 */
const DECLARATIONS: Record<string, number> = {
    prims: 8,
    test: 29,
    Valid: 6,
    SyntaxError: 3,
    SemanticError: 3,
    Garbage: 10,
    HalfWritten: 10,
    Panic: 4,
};

suite('trace tree', () => {
    test('every `in` names an entry that is present, on every fixture', () => {
        for (const fixture of ALL) {
            const tree = buildTraceTree(golden(fixture).trace);
            // A dangling link means the tree on this side is missing one the parser
            // had, so anything built on it would be silently incomplete.
            assert.deepStrictEqual(tree.dangling, [], `${fixture} has dangling \`in\` links`);
        }
    });

    test('the reference parser closes every rule it opens', () => {
        for (const fixture of ALL) {
            const tree = buildTraceTree(golden(fixture).trace);
            assert.deepStrictEqual(tree.unclosed, [], `${fixture} left rules open`);
            assert.deepStrictEqual(tree.unmatched, [], `${fixture} had exits with no enter`);
            assert.strictEqual(tree.balanced, true, fixture);
        }
    });

    test('an unbalanced trace is reported, not assumed away', () => {
        // javassist's insertAfter is not asFinally, so an exception escaping a rule
        // method skips its exit entry. The reference parser recovers rather than
        // throwing, but a student's parser can throw - and the tree still has to be
        // usable when it does.
        const entries = golden('Valid').trace;
        const victim = entries.find((entry) => entry.operation === 'exit' && entry.name.startsWith('Statement'));
        assert.ok(victim, 'expected a Statement exit to remove');

        const damaged = entries.filter((entry) => entry !== victim);
        const tree = buildTraceTree(damaged);

        assert.deepStrictEqual(tree.unclosed, [victim!.name]);
        assert.strictEqual(tree.balanced, false);
        // The rest of the tree survives: the node is present, just spanless.
        const node = tree.byName.get(victim!.name);
        assert.ok(node, 'the unclosed node must still be in the tree');
        assert.strictEqual(node!.span, null, 'a node that never closed has no span');
        assert.deepStrictEqual(tree.dangling, [], 'its children must not be orphaned');
    });

    test('an entry whose parent is absent is reported as dangling, not dropped', () => {
        const entries = golden('Valid').trace;
        const child = entries.find((entry) => entry.in !== null && entry.in !== undefined);
        assert.ok(child, 'expected a nested entry');

        const orphaned: TraceEntry[] = entries
            .filter((entry) => entry.name !== child!.in)
            .map((entry) => (entry.name === child!.name ? { ...entry, in: 'NoSuchRule$99' } : entry));
        const tree = buildTraceTree(orphaned);

        assert.ok(tree.dangling.includes(child!.name), tree.dangling.join(', '));
        assert.ok(
            tree.roots.some((root) => root.name === child!.name),
            'it becomes a root',
        );
    });

    test('a rule span ends at the last token it consumed, not the next one', () => {
        // The exit entry's laToken is the next *unconsumed* token, so using it as
        // the end overshoots by one - here onto the following line entirely.
        const tree = buildTraceTree(golden('prims').trace);
        const statement = walkTree(tree).find((node) => node.rule === 'Statement' && node.enter?.laToken?.line === 9);
        assert.ok(statement, 'expected the statement on line 9');

        // Line 9 is `        numbers = new int[n];` - col 9 is `numbers`, col 29 the `;`.
        assert.deepStrictEqual(statement!.span, {
            startLine: 9,
            startCol: 9,
            endLine: 9,
            endCol: 29,
        });
        assert.strictEqual(statement!.exit?.laToken?.line, 10, 'the exclusive end is on the next line');
    });

    test('every rule span starts and ends at a real token position', () => {
        for (const fixture of ALL) {
            const lines = source(fixture);
            const tree = buildTraceTree(golden(fixture).trace);

            for (const node of walkTree(tree)) {
                if (!isRuleNode(node) || !node.span) {
                    continue;
                }
                const { startLine, startCol, endLine, endCol } = node.span;
                assert.ok(
                    startLine >= 1 && startLine <= lines.length,
                    `${fixture} ${node.name} starts off the file at ${startLine}`,
                );
                assert.ok(
                    endLine >= 1 && endLine <= lines.length,
                    `${fixture} ${node.name} ends off the file at ${endLine}`,
                );
                assert.ok(startCol >= 1 && endCol >= 1, `${fixture} ${node.name} has a zero column`);
                assert.ok(
                    endLine > startLine || (endLine === startLine && endCol >= startCol),
                    `${fixture} ${node.name} ends before it starts`,
                );
            }
        }
    });

    test('a rule that consumed nothing has no span, rather than a backwards one', () => {
        // `token` is the last token consumed *anywhere*, not by this rule - so a
        // rule that matches nothing reports an end from before its own start.
        // CheckInc runs on every assignment to see whether a `++` follows.
        const tree = buildTraceTree(golden('prims').trace);
        const checkInc = walkTree(tree).filter((node) => node.rule === 'CheckInc');
        assert.ok(checkInc.length > 0, 'prims.mj has an `i++`, so CheckInc must run');

        // On `i++` at line 15 it starts at the `++` (15:14) and inherits the `i`
        // before it (15:13) as its end.
        const empty = checkInc.find((node) => node.matchedNothing);
        assert.ok(empty, 'expected a CheckInc that matched nothing');
        assert.strictEqual(empty!.span, null, 'an inverted span must not be reported as a span');
        assert.strictEqual(empty!.enter?.laToken?.col, 14);
        assert.strictEqual(empty!.exit?.token?.col, 13);

        // And it is not damage: the tree is still balanced.
        assert.strictEqual(tree.balanced, true);
        assert.deepStrictEqual(tree.unclosed, []);
    });

    test('the deepest rule at a position is the innermost one covering it', () => {
        const tree = buildTraceTree(golden('prims').trace);
        // Line 9 col 27 is the `n` inside `new int[n]`.
        const node = deepestRuleAt(tree, 9, 27);
        assert.ok(node, 'expected a rule at 9:27');
        assert.ok(isRuleNode(node!), 'it must be a rule node, not a check or a scan');
        assert.ok(spanContains(node!.span!, 9, 27));
        assert.ok(
            ['Factor', 'Designator', 'Term', 'Expr'].includes(node!.rule),
            `expected an expression rule, got ${node!.rule}`,
        );
    });

    test('a position outside every span resolves to nothing', () => {
        const tree = buildTraceTree(golden('Valid').trace);
        assert.strictEqual(deepestRuleAt(tree, 999, 1), null);
    });
});

suite('symbol join', () => {
    function joined(fixture: string): JoinResult {
        return joinAnalysis(golden(fixture));
    }

    test('every declaration site resolves to a symbol, on every fixture', () => {
        for (const fixture of ALL) {
            const join = joined(fixture);
            assert.deepStrictEqual(
                join.unresolved.map((site) => `${site.name} at ${site.line}:${site.col}`),
                [],
                `${fixture} had declaration sites with no symbol`,
            );
            assert.strictEqual(join.bindings.length, DECLARATIONS[fixture], `${fixture} declaration count`);
        }
    });

    test('every declaration position is exact against the source text', () => {
        // The join is only worth anything if the position it reports is where the
        // name actually is. Checked against the file, not against the trace it came
        // from, so a self-consistent but wrong answer cannot pass.
        for (const fixture of ALL) {
            const lines = source(fixture);
            for (const binding of joined(fixture).bindings) {
                const line = lines[binding.line - 1] ?? '';
                const found = line.slice(binding.col - 1, binding.col - 1 + binding.name.length);
                assert.strictEqual(
                    found,
                    binding.name,
                    `${fixture}: expected ${binding.name} at ${binding.line}:${binding.col}, found ${JSON.stringify(found)}`,
                );
            }
        }
    });

    test('every symbol the compiler built gets a position', () => {
        // The other direction, and it fails differently: "each site found a symbol"
        // says nothing about symbols no site ever reached.
        for (const fixture of [...CLEAN, ...ERRORED]) {
            const join = joined(fixture);
            assert.deepStrictEqual(
                join.unpositioned.map((symbol) => `${symbol.name}:${symbol.kind}`),
                [],
                `${fixture} had symbols with no declaration site`,
            );
        }
    });

    test('a symbol the parser invented while recovering is left unpositioned, not guessed', () => {
        // Garbage.mj damages a class body badly enough that the recovering parser
        // enters a symbol built from a token carrying no name. There is no honest
        // position for it, and inventing one would put a declaration somewhere the
        // student never typed.
        const join = joined('Garbage');
        assert.deepStrictEqual(
            join.unpositioned.map((symbol) => symbol.name),
            ['none'],
        );
    });

    test('shadowed names resolve to distinct symbols, one per scope', () => {
        // The case that decides the tier split: `i` is declared in five different
        // scopes in test.mj, and an ANTLR-tier goto-def cannot tell them apart.
        const join = joined('test');
        const shadowed = join.bindings.filter((binding) => binding.name === 'i');

        assert.strictEqual(shadowed.length, 5, 'test.mj declares `i` five times');
        assert.strictEqual(
            new Set(shadowed.map((binding) => binding.symbol)).size,
            5,
            'each must bind to its own symbol object',
        );
        assert.deepStrictEqual(
            shadowed.map((binding) => binding.container?.name),
            ['Inner', 'Func', 'Math', 'Structs', 'Call'],
        );
        // And each to its own line.
        assert.strictEqual(new Set(shadowed.map((binding) => binding.line)).size, 5);
    });

    test('declarations bind in the container the trace implies', () => {
        const join = joined('test');
        const byName = (name: string): SymbolInfo | undefined =>
            join.bindings.find((binding) => binding.name === name)?.symbol;

        // A class name belongs to the program; its fields belong to the class.
        const inner = join.bindings.find((binding) => binding.name === 'Inner');
        assert.strictEqual(inner?.container?.kind, 'Prog');
        assert.strictEqual(inner?.symbol.kind, 'Type');

        const field = join.bindings.find((binding) => binding.name === 'ch' && binding.container?.name === 'Inner');
        assert.ok(field, 'the field `ch` must bind inside Inner, not into the program');
        assert.strictEqual(field!.rule, 'VarDecl');

        // A method's parameter belongs to the method, not to the program.
        const parameter = join.bindings.find((binding) => binding.name === 'val' && binding.rule === 'FormPars');
        assert.strictEqual(parameter?.container?.name, 'Call');
        assert.strictEqual(parameter?.symbol.parameter, true);

        assert.ok(byName('const1'), 'a constant is a declaration too');
    });

    test('the program binds to the program object itself', () => {
        const join = joined('test');
        const program = join.bindings.find((binding) => binding.rule === 'Program');

        assert.strictEqual(program?.name, 'Test');
        assert.strictEqual(program?.symbol.kind, 'Prog');
        assert.strictEqual(program?.container, null, 'there is no container above the program');
        assert.deepStrictEqual({ line: program?.line, col: program?.col }, { line: 1, col: 9 });
    });

    test('an ident that is a use is never taken for a declaration', () => {
        // `arr` is declared twice in test.mj and used many times more. Only the two
        // declaration sites may appear, and each in a declaration rule.
        const join = joined('test');
        const uses = join.bindings.filter((binding) => binding.name === 'arr');

        assert.strictEqual(uses.length, 2, 'a global and one method local, and nothing else');
        for (const binding of join.bindings) {
            assert.ok(
                !['Designator', 'Factor', 'Type', 'Statement', 'Expr'].includes(binding.rule),
                `${binding.name} was bound from ${binding.rule}, which is a use`,
            );
        }
    });

    test('a check that consumed nothing does not become a declaration', () => {
        // check(k) is `if (sym == k) scan(); else error(...)`, so on the error path
        // exit.token is the *previous* token. Taking it would put a declaration at
        // a confidently wrong position, which is worse than reporting none.
        const failed = walkTree(buildTraceTree(golden('Garbage').trace)).filter(
            (node) =>
                node.type === 'check' &&
                node.enter?.params?.expected === 'identifier' &&
                node.exit?.token?.kind !== 'ident',
        );
        assert.ok(failed.length > 0, 'Garbage.mj must contain at least one failed ident check');

        const join = joined('Garbage');
        for (const node of failed) {
            const token = node.exit?.token;
            if (!token) {
                continue;
            }
            assert.ok(
                !join.bindings.some((binding) => binding.line === token.line && binding.col === token.col),
                `a failed check at ${token.line}:${token.col} was taken for a declaration`,
            );
        }
    });

    test('the synthetic <clinit> is never a declaration', () => {
        for (const fixture of ALL) {
            const join = joined(fixture);
            assert.ok(
                !join.bindings.some((binding) => binding.name === '<clinit>'),
                `${fixture} bound the synthetic initialiser`,
            );
        }
    });

    test('a resolved symbol can be looked back up to where it was declared', () => {
        // This is the operation goto-definition and hover actually perform.
        const analysis = golden('prims');
        const join = joinAnalysis(analysis);
        const printSum = symtabOf(analysis).program?.members?.find((symbol) => symbol.name === 'printSum');
        assert.ok(printSum, 'expected the printSum method');

        const declaration = join.bySymbol.get(printSum!);
        assert.deepStrictEqual({ line: declaration?.line, col: declaration?.col }, { line: 5, col: 10 });
        assert.strictEqual(source('prims')[4].slice(9, 17), 'printSum');
    });

    test('an analysis whose parse never named a program joins to nothing, and does not throw', () => {
        const empty = { predeclared: ['int', 'char'], program: null };
        const join = joinSymbols(buildTraceTree(golden('Panic').trace), empty);

        assert.deepStrictEqual(join.bindings, []);
        assert.deepStrictEqual(join.unpositioned, []);
        assert.ok(join.unresolved.length > 0, 'the sites are still reported, just unresolved');
    });

    test('an empty trace joins to nothing rather than failing', () => {
        const join = joinSymbols(buildTraceTree([]), symtabOf(golden('Valid')));
        assert.deepStrictEqual(join.bindings, []);
        assert.ok(join.unpositioned.length > 0, 'every symbol is unpositioned when there is no trace');
    });
});
