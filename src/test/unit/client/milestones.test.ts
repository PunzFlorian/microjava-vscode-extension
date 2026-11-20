import * as assert from 'assert';
import { milestoneView } from '../../../client/milestones';
import { TierState } from '../../../shared/tier';

function byLabel(state: TierState) {
    return new Map(milestoneView(state).map((node) => [node.label, node]));
}

suite('milestone panel', () => {
    test('rows up to the current one are reached, and each names what it unlocks', () => {
        const nodes = byLabel({ tier: 'compiler', milestone: 'tab', detail: '/course/target/classes' });
        assert.strictEqual(nodes.get('Scanner')?.icon, 'pass');
        assert.strictEqual(nodes.get('+ Parser')?.description, 'errors from your compiler, the derivation tree');
        const here = nodes.get('+ Tab (you are here)');
        assert.strictEqual(here?.icon, 'pass-filled');
        assert.match(here?.description ?? '', /rename/);
        assert.strictEqual(nodes.get('+ Code')?.icon, 'circle-large-outline');
        assert.strictEqual(nodes.get('Using your compiler')?.description, '/course/target/classes');
    });

    test('a row above says why it is not reached: a stub, a missing class, or neither', () => {
        const nodes = byLabel({
            tier: 'compiler',
            milestone: 'parser',
            unfinished: ['ssw.mj.impl.Tab'],
            backfilled: ['ssw.mj.impl.Code'],
            detail: 'x',
        });
        assert.strictEqual(nodes.get('+ Tab')?.description, "Tab is still the course skeleton's stub");
        // The withheld feature names why, not just that it is missing.
        assert.match(nodes.get('+ Tab')?.tooltip ?? '', /reference compiler's Tab would answer/);
        assert.strictEqual(nodes.get('+ Code')?.description, 'Code is missing from your build');
        assert.ok(nodes.has('Answered by the reference compiler: Code'));
        assert.strictEqual(
            byLabel({ tier: 'compiler', milestone: 'parser', detail: 'x' }).get('+ Tab')?.description,
            'not reached yet',
        );
    });

    test('no recovery, a reload and syntax-only mode each show up', () => {
        assert.ok(
            byLabel({ tier: 'compiler', milestone: 'parser', recovers: false, detail: 'x' }).has(
                'Only the first syntax error is shown',
            ),
        );
        assert.strictEqual(
            milestoneView({ tier: 'compiler', milestone: 'tab', reloading: true, detail: 'x' })[0].icon,
            'sync~spin',
        );
        // No compiler: no ladder to place it on, but the reason and both ways out.
        const labels = milestoneView({ tier: 'antlr', milestone: null, detail: 'no compiler configured' }).map(
            (node) => node.label,
        );
        assert.deepStrictEqual(labels, ['Syntax only', 'Reload Compiler', 'MicroJava Settings']);
    });

    test('settings opens filtered to MicroJava, not the general settings page', () => {
        const settings = byLabel({ tier: 'antlr', detail: 'x' }).get('MicroJava Settings');
        assert.deepStrictEqual(settings?.command, {
            command: 'workbench.action.openSettings',
            arguments: ['microjava'],
        });
    });
});
