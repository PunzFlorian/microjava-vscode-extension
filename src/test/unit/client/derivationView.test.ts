import * as assert from 'assert';
import { DerivationNode, derivationView } from '../../../client/derivationView';
import { deepTrace, DEPTH } from '../support/deepTrace';
import { golden } from '../support/files';

function all(nodes: DerivationNode[]): DerivationNode[] {
    return nodes.flatMap((node) => [node, ...all(node.children)]);
}

function child(node: DerivationNode | undefined, label: string): DerivationNode | undefined {
    return node?.children.find((candidate) => candidate.label === label);
}

suite('derivation view', () => {
    test("the student's rules, in source order, with their spans and the tokens they checked", () => {
        const { nodes } = derivationView({ version: 1, analysis: golden('Panic') });
        const program = nodes.find((node) => node.label === 'Program');
        assert.strictEqual(program?.description, '1:1–11:1');
        assert.ok(program?.expanded);
        assert.deepStrictEqual(
            program?.children.slice(0, 3).map((node) => [node.label, node.description]),
            [
                ['program', '1:1'],
                ['identifier', '1:9'],
                ['GlobalVarDecl', '2:3–14'],
            ],
        );
        // Rules are collapsed unless something below them needs looking at.
        assert.strictEqual(child(program, 'GlobalVarDecl')?.expanded, undefined);
        assert.ok(!all(nodes).some((node) => node.id.startsWith('scan$')), 'scans are hidden');
    });

    test('a click selects the whole rule, last token included', () => {
        const { nodes } = derivationView({ version: 1, analysis: golden('Panic') });
        const varDecl = child(
            child(
                nodes.find((node) => node.label === 'Program'),
                'MethodDecl',
            ),
            'VarDecl',
        );
        assert.deepStrictEqual(varDecl?.at, { startLine: 5, startCol: 5, endLine: 5, endCol: 11 });
    });

    test('a recovery shows what it skipped, with the error that started it, opened up to it', () => {
        const { nodes } = derivationView({ version: 1, analysis: golden('Panic') });
        const block = child(
            child(
                nodes.find((node) => node.label === 'Program'),
                'MethodDecl',
            ),
            'Block',
        );
        const recover = child(block, 'recoverStat');
        assert.strictEqual(recover?.description, 'skipped 8:5–34');
        assert.deepStrictEqual(
            recover?.children.map((node) => [node.description, node.icon, node.dimmed]),
            [['INVALID_STAT 8:5', 'error', undefined]],
        );
        assert.ok(recover?.expanded && block?.expanded);
    });

    test('errors errDist kept off the printed list are there, marked and dimmed', () => {
        const { nodes } = derivationView({ version: 1, analysis: golden('Garbage') });
        assert.deepStrictEqual([nodes[0].label, nodes[0].description], ['6 errors printed', '21 more not printed']);
        const errors = all(nodes).filter((node) => node.icon === 'error');
        assert.strictEqual(errors.length, 27);
        assert.strictEqual(errors.filter((node) => node.dimmed).length, 21);
        assert.match(
            errors.find((node) => node.label === 'number or character constant expected')?.description ?? '',
            /^CONST_DECL 2:19$/,
        );
    });

    test('hiding terminals keeps their errors, under the rule that called the check', () => {
        const { nodes } = derivationView({ version: 1, analysis: golden('Garbage') }, false);
        assert.ok(!all(nodes).some((node) => node.icon === 'symbol-constant'));
        assert.strictEqual(all(nodes).filter((node) => node.icon === 'error').length, 27);
        const followOn = all(nodes).find((node) => node.label === 'identifier expected');
        assert.strictEqual(followOn?.parent?.label, 'VarDecl');
        assert.deepStrictEqual(followOn?.at, { startLine: 6, startCol: 10, endLine: 6, endCol: 11 });
    });

    test('a crash names the exception, and the rules that never returned are where it threw', () => {
        const { nodes } = derivationView({ version: 1, analysis: golden('Crashes') });
        assert.strictEqual(nodes[1].label, 'Your compiler threw NullPointerException');
        const program = nodes.find((node) => node.label === 'Program');
        assert.deepStrictEqual(
            [program?.description, child(program, 'Statement')?.description],
            ['never returned', 'never returned'],
        );
        assert.ok(program?.expanded);
    });

    test('the caret selects the innermost rule around it', () => {
        const derivation = derivationView({ version: 1, analysis: golden('Panic') });
        assert.strictEqual(derivation.ruleAt(5, 9)?.label, 'VarDecl');
        assert.strictEqual(derivation.ruleAt(5, 9)?.parent?.label, 'MethodDecl', 'reveal walks up through parents');
        assert.strictEqual(derivation.ruleAt(40, 1), undefined);
    });

    test('a trace thousands of levels deep converts, and the caret still finds the innermost rule', () => {
        const analysis = { trace: deepTrace(), errors: [], tokens: [] };
        for (const showTerminals of [true, false]) {
            const derivation = derivationView({ version: 1, analysis }, showTerminals);
            const designator = derivation.ruleAt(3, 5);
            assert.strictEqual(designator?.id, 'Designator$0');
            assert.deepStrictEqual(
                designator?.children.map((node) => node.label),
                showTerminals ? ['identifier'] : [],
            );
            assert.strictEqual(designator?.parent?.id, `Expr$${DEPTH - 1}`);
        }
    });

    test('without a tree, it says why', () => {
        assert.deepStrictEqual(
            derivationView({ unavailable: 'no compiler configured' }).nodes.map((node) => node.label),
            ['no compiler configured'],
        );
        assert.strictEqual(derivationView({ pending: true }).nodes[0].icon, 'sync~spin');
    });

    test('the spans are only used for the document version they were found in', () => {
        const derivation = derivationView({ version: 3, analysis: golden('Panic') });
        assert.ok(derivation.current(3));
        assert.ok(!derivation.current(4), 'after an edit a click or the caret would select old positions');
    });

    test('without a tree there are no spans to use', () => {
        assert.ok(!derivationView({ pending: true }).current(1));
        assert.ok(!derivationView({ unavailable: 'no compiler configured' }).current(1));
    });
});
