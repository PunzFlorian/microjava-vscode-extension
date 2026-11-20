import * as assert from 'assert';

import {
    atLeast,
    backfilledClasses,
    capabilitiesOf,
    compareMilestones,
    milestoneLabel,
    milestoneOf,
    MILESTONES,
    requires,
    supports,
} from '../../../adapter/capabilities';
import { BehaviourChecks, missingEssentials, PROTOCOL_VERSION, ProbeResult } from '../../../adapter/protocol';
import { Milestone } from '../../../shared/tier';

/** The four classes the student writes, keyed as the probe reports them. */
const IMPL = {
    scanner: 'ssw.mj.impl.Scanner',
    parser: 'ssw.mj.impl.Parser',
    tab: 'ssw.mj.impl.Tab',
    code: 'ssw.mj.impl.Code',
} as const;

const TEMPLATE = [
    'ssw.mj.TracingClassLoader',
    'ssw.mj.Recorder',
    'ssw.mj.Errors',
    'ssw.mj.scanner.Token',
    'ssw.mj.symtab.Obj',
    'ssw.mj.symtab.Scope',
    'ssw.mj.symtab.Struct',
];

/**
 * A probe of one milestone row, as the adapter would report it.
 *
 * The row is spelled out as the classes present rather than as a name, so a
 * test that claims `parser` is asserting against the fixture shape the probe
 * actually produces over `mjlsp/milestones/parser`.
 */
function probeOf(
    present: readonly string[],
    options: {
        template?: boolean;
        libraries?: boolean;
    } = {},
): ProbeResult {
    const classes: Record<string, boolean> = {};
    for (const name of Object.values(IMPL)) {
        classes[name] = present.includes(name);
    }
    const infrastructure: Record<string, boolean> = {};
    for (const name of TEMPLATE) {
        infrastructure[name] = options.template !== false;
    }
    return {
        adapter: { version: '0.0.0', protocol: PROTOCOL_VERSION },
        java: { version: '21', vendor: 'test' },
        compiler: { path: '/mine/target/classes', kind: 'directory', present: true },
        classes,
        infrastructure,
        libraries: { javassist: options.libraries !== false, gson: options.libraries !== false },
        tracing: { parserLoads: null, traceNonEmpty: null },
        warnings: [],
    };
}

const ROW_CLASSES: Readonly<Record<Milestone, readonly string[]>> = {
    nothing: [],
    scanner: [IMPL.scanner],
    parser: [IMPL.scanner, IMPL.parser],
    tab: [IMPL.scanner, IMPL.parser, IMPL.tab],
    code: [IMPL.scanner, IMPL.parser, IMPL.tab, IMPL.code],
};

suite('milestone capabilities', () => {
    test('each row is the classes the course has built by then', () => {
        for (const row of MILESTONES) {
            assert.strictEqual(milestoneOf(probeOf(ROW_CLASSES[row])), row, `row ${row}`);
        }
    });

    test('the ladder stops at the first gap rather than taking the highest class', () => {
        // A build directory holding Scanner and Code but no Parser is at the
        // scanner row. Code without a parser to drive it buys the student
        // nothing, and claiming the code row would light every feature up on the
        // strength of a class that cannot run.
        assert.strictEqual(milestoneOf(probeOf([IMPL.scanner, IMPL.code])), 'scanner');
        assert.strictEqual(milestoneOf(probeOf([IMPL.parser, IMPL.tab, IMPL.code])), 'nothing');
    });

    test('a configured compiler with none of the four classes is a row, not an absence', () => {
        // `nothing` is what a student's target/classes looks like in week one.
        // It is not the same as no compiler configured, and the tier keeps those
        // apart because the advice differs.
        const capabilities = capabilitiesOf(probeOf([]));
        assert.strictEqual(capabilities.row, 'nothing');
        assert.deepStrictEqual(capabilities.missingInfrastructure, []);
    });

    test('the reference jar behind a low row is named as answering for it', () => {
        // The measured hazard this whole phase exists for: a Tab-less student
        // still gets `undefinedVar not found` and a full symbol table, identical
        // to a reference-only run, because the jar supplies the Tab they have not
        // written. The row alone cannot say that.
        assert.deepStrictEqual(backfilledClasses(probeOf(ROW_CLASSES.parser)), [IMPL.tab, IMPL.code]);
        assert.deepStrictEqual(backfilledClasses(probeOf(ROW_CLASSES.tab)), [IMPL.code]);
    });

    test('nothing is backfilled at the top row', () => {
        assert.deepStrictEqual(backfilledClasses(probeOf(ROW_CLASSES.code)), []);
    });

    test('a Tab-less compiler reports + Parser and no more', () => {
        const probe = probeOf(ROW_CLASSES.parser);
        assert.strictEqual(milestoneLabel(milestoneOf(probe)), '+ Parser');

        const row = milestoneOf(probe);
        assert.strictEqual(supports(row, 'tokens'), true);
        assert.strictEqual(supports(row, 'diagnostics'), true);
        assert.strictEqual(supports(row, 'derivationTree'), true);
        assert.strictEqual(supports(row, 'resolution'), false, 'goto-def needs a Tab they wrote');
    });

    test('resolution is gated at tab, because that is where a name can be resolved', () => {
        assert.strictEqual(requires('resolution'), 'tab');
        assert.strictEqual(supports('tab', 'resolution'), true);
        assert.strictEqual(supports('code', 'resolution'), true);
    });

    test("the bytecode view is gated at code: below it the generated code is the reference jar's", () => {
        assert.strictEqual(requires('bytecode'), 'code');
        assert.strictEqual(supports('tab', 'bytecode'), false);
    });

    test('every feature is unavailable at every row below the one it needs', () => {
        const features = ['tokens', 'diagnostics', 'derivationTree', 'resolution', 'bytecode'] as const;
        for (const feature of features) {
            const needed = MILESTONES.indexOf(requires(feature));
            MILESTONES.forEach((row, index) => {
                assert.strictEqual(supports(row, feature), index >= needed, `${feature} at ${row}`);
            });
        }
    });

    test('the rows are ordered, and the order is the course order', () => {
        assert.deepStrictEqual([...MILESTONES], ['nothing', 'scanner', 'parser', 'tab', 'code']);
        assert.strictEqual(atLeast('tab', 'parser'), true);
        assert.strictEqual(atLeast('parser', 'tab'), false);
        assert.strictEqual(atLeast('tab', 'tab'), true);
    });

    test('a missing template class is infrastructure, not a milestone', () => {
        // Measured: without the institute's classes on the classpath the analysis
        // dies with `CouplingException: ssw.mj.TracingClassLoader is not on the
        // classpath`, whatever the student has built. So the row stays what they
        // built and the defect is reported separately.
        const capabilities = capabilitiesOf(probeOf(ROW_CLASSES.code, { template: false }));
        assert.strictEqual(capabilities.row, 'code');
        assert.deepStrictEqual(capabilities.missingInfrastructure, TEMPLATE);
    });

    test('a missing library is the same class of failure as a missing template class', () => {
        // `NoClassDefFoundError: javassist/NotFoundException`, measured. The
        // tracing loader cannot instrument without javassist and cannot serialise
        // a trace without gson, so both belong with the template rather than with
        // the milestone.
        const capabilities = capabilitiesOf(probeOf(ROW_CLASSES.code, { libraries: false }));
        assert.strictEqual(capabilities.row, 'code');
        assert.deepStrictEqual(capabilities.missingInfrastructure, ['javassist', 'gson']);
    });

    test('the impl classes are never counted as essential', () => {
        // The mistake that would have made the whole model unreachable: every row
        // below `parser` ruled out before it could be named.
        for (const row of MILESTONES) {
            assert.deepStrictEqual(missingEssentials(probeOf(ROW_CLASSES[row])), [], `row ${row}`);
        }
    });

    test('every row has a label a student would recognise', () => {
        assert.deepStrictEqual(MILESTONES.map(milestoneLabel), [
            'no compiler classes',
            'Scanner',
            '+ Parser',
            '+ Tab',
            '+ Code',
        ]);
    });
});

/** Behaviour checks passing up to and including `row`, as a deep probe reports them. */
function behaviourUpTo(row: Milestone, recovery = compareMilestones(row, 'parser') >= 0): BehaviourChecks {
    const passes = (check: Milestone) => compareMilestones(row, check) >= 0;
    return {
        scanner: passes('scanner'),
        parser: passes('parser'),
        recovery,
        tab: passes('tab'),
        code: passes('code'),
        details: {},
    };
}

function withBehaviour(probe: ProbeResult, behaviour: BehaviourChecks | null): ProbeResult {
    return { ...probe, behaviour };
}

suite('milestone capabilities, with behaviour', () => {
    test('on the course handout, all four classes are present and behaviour decides', () => {
        // The stubs: every class present from week one.
        const all = ROW_CLASSES.code;
        for (const row of MILESTONES) {
            assert.strictEqual(milestoneOf(withBehaviour(probeOf(all), behaviourUpTo(row))), row, `row ${row}`);
        }
    });

    test('presence still caps the row where the reference jar answers for a deleted class', () => {
        // The hand-cut milestones/ rows: the jar behind them passes every check.
        for (const row of MILESTONES) {
            assert.strictEqual(
                milestoneOf(withBehaviour(probeOf(ROW_CLASSES[row]), behaviourUpTo('code'))),
                row,
                `row ${row}`,
            );
        }
    });

    test('without behaviour checks, presence alone decides, as before', () => {
        assert.strictEqual(milestoneOf(withBehaviour(probeOf(ROW_CLASSES.code), null)), 'code');
        assert.strictEqual(milestoneOf(probeOf(ROW_CLASSES.code)), 'code');
    });

    test('the first failing check ends the ladder', () => {
        // A tab check cannot really pass over a failing parser - it reads the
        // table the parse built - but the ladder must not depend on that.
        const behaviour = { ...behaviourUpTo('code'), parser: false };
        assert.strictEqual(milestoneOf(withBehaviour(probeOf(ROW_CLASSES.code), behaviour)), 'scanner');
    });

    test('a present class that fails its check is unfinished, not backfilled', () => {
        const capabilities = capabilitiesOf(withBehaviour(probeOf(ROW_CLASSES.code), behaviourUpTo('scanner')));

        assert.strictEqual(capabilities.row, 'scanner');
        assert.deepStrictEqual(capabilities.unfinished, [IMPL.parser, IMPL.tab, IMPL.code]);
        assert.deepStrictEqual(capabilities.backfilled, [], 'the stub shadows the jar, so it stands in for nothing');
    });

    test('a deleted class is backfilled, not unfinished', () => {
        const capabilities = capabilitiesOf(withBehaviour(probeOf(ROW_CLASSES.tab), behaviourUpTo('code')));

        assert.strictEqual(capabilities.row, 'tab');
        assert.deepStrictEqual(capabilities.unfinished, []);
        assert.deepStrictEqual(capabilities.backfilled, [IMPL.code]);
    });

    test('recovery is a flag beside the row, never a row of its own', () => {
        const without = capabilitiesOf(withBehaviour(probeOf(ROW_CLASSES.code), behaviourUpTo('parser', false)));
        const withRecovery = capabilitiesOf(withBehaviour(probeOf(ROW_CLASSES.code), behaviourUpTo('parser', true)));

        assert.strictEqual(without.row, 'parser');
        assert.strictEqual(withRecovery.row, 'parser');
        assert.strictEqual(without.recovers, false);
        assert.strictEqual(withRecovery.recovers, true);
        assert.strictEqual(capabilitiesOf(probeOf(ROW_CLASSES.code)).recovers, null, 'unknown without checks');
    });
});
