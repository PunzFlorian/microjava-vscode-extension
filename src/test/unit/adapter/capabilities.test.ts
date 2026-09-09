import * as assert from 'assert';

import {
  atLeast,
  backfilledClasses,
  capabilitiesOf,
  milestoneLabel,
  milestoneOf,
  MILESTONES,
  requires,
  supports
} from '../../../adapter/capabilities';
import { missingEssentials, PROTOCOL_VERSION, ProbeResult } from '../../../adapter/protocol';
import { Milestone } from '../../../shared/tier';

/** The four classes the student writes, keyed as the probe reports them. */
const IMPL = {
  scanner: 'ssw.mj.impl.Scanner',
  parser: 'ssw.mj.impl.Parser',
  tab: 'ssw.mj.impl.Tab',
  code: 'ssw.mj.impl.Code'
} as const;

const TEMPLATE = [
  'ssw.mj.TracingClassLoader',
  'ssw.mj.Recorder',
  'ssw.mj.Errors',
  'ssw.mj.scanner.Token',
  'ssw.mj.symtab.Obj',
  'ssw.mj.symtab.Scope',
  'ssw.mj.symtab.Struct'
];

/**
 * A probe of one milestone row, as the adapter would report it.
 *
 * The row is spelled out as the classes present rather than as a name, so a
 * test that claims `parser` is asserting against the fixture shape the probe
 * actually produces over `mjlsp/milestones/parser`.
 */
function probeOf(present: readonly string[], options: {
  template?: boolean;
  libraries?: boolean;
} = {}): ProbeResult {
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
    warnings: []
  };
}

const ROW_CLASSES: Readonly<Record<Milestone, readonly string[]>> = {
  nothing: [],
  scanner: [IMPL.scanner],
  parser: [IMPL.scanner, IMPL.parser],
  tab: [IMPL.scanner, IMPL.parser, IMPL.tab],
  code: [IMPL.scanner, IMPL.parser, IMPL.tab, IMPL.code]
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
    // M3's exit criterion, in the words the milestone was written in.
    const probe = probeOf(ROW_CLASSES.parser);
    assert.strictEqual(milestoneLabel(milestoneOf(probe)), '+ Parser');

    const row = milestoneOf(probe);
    assert.strictEqual(supports(row, 'tokens'), true);
    assert.strictEqual(supports(row, 'diagnostics'), true);
    assert.strictEqual(supports(row, 'derivationTree'), true);
    assert.strictEqual(supports(row, 'resolution'), false, 'goto-def needs a Tab they wrote');
    assert.strictEqual(supports(row, 'run'), false);
  });

  test('resolution is gated at tab, because that is where a name can be resolved', () => {
    assert.strictEqual(requires('resolution'), 'tab');
    assert.strictEqual(supports('tab', 'resolution'), true);
    assert.strictEqual(supports('code', 'resolution'), true);
  });

  test('every feature is unavailable at every row below the one it needs', () => {
    const features = ['tokens', 'diagnostics', 'derivationTree', 'resolution', 'run'] as const;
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
      'no compiler classes', 'Scanner', '+ Parser', '+ Tab', '+ Code'
    ]);
  });
});
