import * as assert from 'assert';
import { derivationGraph, findNode, layout, Placed } from '../../../client/derivationGraph';
import { DerivationNode, derivationView } from '../../../client/derivationView';
import { deepTrace, DEPTH } from '../support/deepTrace';
import { golden } from '../support/files';

const everything = () => true;
const asModel = (node: DerivationNode) => node.expanded === true;

function byDepth(roots: Placed[]): Placed[][] {
    const rows: Placed[][] = [];
    const walk = (placed: Placed, depth: number) => {
        (rows[depth] ??= []).push(placed);
        placed.children.forEach((child) => walk(child, depth + 1));
    };
    roots.forEach((root) => walk(root, 0));
    return rows;
}

suite('derivation graph', () => {
    test('no two boxes overlap, and a parent sits centred over its children', () => {
        for (const name of ['Panic', 'Garbage', 'Crashes']) {
            const { nodes } = derivationView({ version: 1, analysis: golden(name) });
            const { roots, width } = layout(nodes, everything);
            for (const row of byDepth(roots)) {
                for (let i = 1; i < row.length; i++) {
                    const gap = row[i].x - row[i].width / 2 - (row[i - 1].x + row[i - 1].width / 2);
                    assert.ok(gap > 0, `${name}: ${row[i - 1].node.label} overlaps ${row[i].node.label}`);
                }
                const last = row[row.length - 1];
                assert.ok(last.x + last.width / 2 <= width, `${name}: ${last.node.label} sticks out of the drawing`);
            }
            const walk = (placed: Placed) => {
                if (placed.children.length > 0) {
                    const middle = (placed.children[0].x + placed.children[placed.children.length - 1].x) / 2;
                    // Moved right when a wide parent would hit its left neighbour; never left of its children.
                    assert.ok(placed.x >= middle - 1e-9, `${name}: ${placed.node.label} is left of its children`);
                }
                placed.children.forEach(walk);
            };
            roots.forEach(walk);
        }
    });

    test('a closed node hides its children; the model decides what starts open', () => {
        const { nodes } = derivationView({ version: 1, analysis: golden('Panic') });
        const program = nodes.find((node) => node.label === 'Program')!;
        const { roots } = layout(nodes, asModel);
        // Program and the check for end of file after it; the status line is not drawn.
        assert.deepStrictEqual(
            roots.map((placed) => placed.node.label),
            ['Program', 'end of file'],
        );
        assert.ok(roots[0].open);
        const varDecl = roots[0].children.find((placed) => placed.node.label === 'GlobalVarDecl');
        assert.deepStrictEqual([varDecl?.open, varDecl?.children.length], [false, 0]);
        const closed = layout(nodes, (node) => node !== program && asModel(node));
        assert.deepStrictEqual(closed.roots[0].children, []);
        assert.match(
            derivationGraph(nodes, (node) => node !== program && asModel(node)).svg,
            /data-toggle="[^"]+"[^>]*>\+<\/text>/,
        );
    });

    test('errors are drawn as errors, the unprinted ones dimmed, and the rule under the caret highlighted', () => {
        const { nodes } = derivationView({ version: 1, analysis: golden('Garbage') });
        const { header, svg } = derivationGraph(nodes, everything, nodes.find((node) => node.label === 'Program')!.id);
        assert.match(header, /6 errors printed <span class="description">21 more not printed<\/span>/);
        assert.ok(!svg.includes('errors printed'), 'the summary is in the header, not the drawing');
        assert.strictEqual(svg.match(/class="error[ "]/g)?.length, 27);
        assert.strictEqual(svg.match(/class="error dimmed/g)?.length, 21);
        assert.strictEqual(svg.match(/ selected"/g)?.length, 1);
    });

    test('a crash: the rules that never returned are drawn as errors', () => {
        const { nodes } = derivationView({ version: 1, analysis: golden('Crashes') });
        const { header, svg } = derivationGraph(nodes, asModel);
        assert.match(header, /Your compiler threw NullPointerException/);
        assert.match(svg, /<g class="error" data-id="[^"]*"><title>Program\nnever returned/);
    });

    test('labels are escaped', () => {
        const node: DerivationNode = { id: 'a"b', label: '<script>&', icon: 'symbol-method', children: [] };
        const { svg } = derivationGraph([node], everything);
        assert.ok(svg.includes('data-id="a&quot;b"'));
        assert.ok(svg.includes('>&lt;script&gt;&amp;</text>'));
        assert.ok(!svg.includes('<script>'));
    });

    test('a tree thousands of levels deep lays out, draws and is searched', function () {
        this.timeout(10000);
        const analysis = { trace: deepTrace(), errors: [], tokens: [] };
        const { nodes } = derivationView({ version: 1, analysis });
        const { svg } = derivationGraph(nodes, everything);
        assert.strictEqual(svg.split('<line ').length - 1, DEPTH + 5, 'one edge into every box but the root');
        assert.strictEqual(findNode(nodes, 'Designator$0')?.label, 'Designator');
    });

    test('without a tree, only the reason is shown', () => {
        assert.deepStrictEqual(
            derivationGraph(derivationView({ unavailable: 'no compiler configured' }).nodes, everything),
            { header: '<p class="info" title="no compiler configured">no compiler configured</p>', svg: '' },
        );
    });
});
