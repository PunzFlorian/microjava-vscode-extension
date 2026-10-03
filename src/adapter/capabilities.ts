/**
 * Which milestone the configured compiler is at, and what that lets the editor
 * offer.
 *
 * This is the file the whole phase exists for. The extension's promise is that
 * it analyses with *the student's own* compiler and lights up only what their
 * current milestone supports - so something has to decide the milestone, and
 * something has to say what each row is allowed to do. Both live here, pure,
 * because `server.ts` cannot be imported by a test and the client cannot
 * import LSP types.
 *
 * ## Presence caps the row, and behaviour decides it [revised 2026-10-03]
 *
 * The section below was right about the hand-cut fixtures it measured and
 * wrong about real students. The course handout ships all four
 * `ssw.mj.impl` classes as compilable *stubs* (the stub scanner returns `none`
 * forever, the stub `Program()` is empty), so a week-one `target/classes`
 * holds the same four classes as a finished one and presence put every student
 * at `code`. And the stubs come first on the classpath, so the reference jar
 * backfills nothing: behaviour *is* visible, exactly where presence is blind.
 *
 * So a deep probe now runs one check per exercise (`probe.behaviour`), and the
 * row is the lower of the two ladders - presence, for the hand-cut rows where
 * the jar answers for a deleted class, and behaviour, for the real handout
 * where a stub answers for an unwritten one. Over the handout and five graded
 * submissions each exercise passes exactly one more check than the one before,
 * agreeing with the course's own JUnit suites (`src/tools/spikeBehaviour.ts`).
 * A shallow probe, or an adapter too old to answer, leaves presence alone.
 *
 * ## The row comes from class presence, and there is no second opinion
 * [superseded 2026-10-03 for the real handout - kept, because the measurement
 * still holds for a compiler with classes missing rather than stubbed]
 *
 * The signal is which of `ssw.mj.impl.{Scanner,Parser,Tab,Code}` are in the
 * student's *own* build output - `probe.classes`, which `Probe` scopes to the
 * primary classpath entry for exactly this reason.
 *
 * A behavioural signal was measured and rejected (2026-09-08). Two
 * configurations, both useless:
 *
 * - **Reference jar behind the student's entry** - which is what M2 ships, and
 *   what has to be there for javassist and gson: all five rows parse the
 *   fixture identically (trace 50, one symbol, no errors), *including an empty
 *   directory*. `TracingClassLoader` loads from the whole classpath, so the
 *   jar backfills `ssw.mj.impl` and the student's milestone is invisible.
 * - **Reference jar with `ssw/mj/impl/*` stripped out**: discriminates
 *   perfectly and runs almost nothing. javassist resolves `Parser`'s
 *   references to `Tab` and `Code` while instrumenting it, so the `parser` and
 *   `tab` rows fail to load their own parser at all. Only `code` runs.
 *
 * Presence is therefore not the cheap approximation of a better signal, it is
 * the signal. It is also a faithful one: a student's `Parser.class` can only
 * exist if their `Tab.class` and `Code.class` compiled, because `Parser`
 * declares fields of both types. What they have built is what javac let them
 * build.
 *
 * ## The row is a ceiling, not a promise
 *
 * `supports` answers what a row is *allowed* to offer, which is not the same as
 * what is implemented. The `scanner` row is allowed lexical errors and a token
 * view; neither exists yet, because the pipeline drives a parser. Gating and
 * building are separate jobs and this file only does the first - so a feature
 * added later cannot light up on a row that should not have it just because
 * nobody remembered to check.
 */
import { missingEssentials, ProbeResult } from './protocol';
import { Milestone } from '../shared/tier';

/** The rows in course order. Index is the ordering; do not reorder. */
export const MILESTONES: readonly Milestone[] = ['nothing', 'scanner', 'parser', 'tab', 'code'];

/**
 * The class whose presence puts a compiler at each row, in the same order.
 *
 * `nothing` has no class: it is the floor, the row you are at when none of the
 * four are there.
 */
const MILESTONE_CLASS: Readonly<Record<Milestone, string | null>> = {
    nothing: null,
    scanner: 'ssw.mj.impl.Scanner',
    parser: 'ssw.mj.impl.Parser',
    tab: 'ssw.mj.impl.Tab',
    code: 'ssw.mj.impl.Code'
};

/** How the rows compare. Negative when `left` is the earlier milestone. */
export function compareMilestones(left: Milestone, right: Milestone): number {
    return MILESTONES.indexOf(left) - MILESTONES.indexOf(right);
}

export function atLeast(row: Milestone, required: Milestone): boolean {
    return compareMilestones(row, required) >= 0;
}

/**
 * The row a probe puts the compiler at.
 *
 * The ladder is walked from the bottom and stops at the first gap, rather than
 * taking the highest class present. A `target/classes` holding `Scanner` and
 * `Code` but no `Parser` is at the `scanner` row: `Code` without a parser to
 * drive it buys the student nothing, and claiming the `code` row would light
 * up every feature on the strength of a class that cannot run. Skipping a rung
 * is not a milestone, it is a half-deleted build directory.
 */
export function milestoneOf(probe: ProbeResult): Milestone {
    const byPresence = presenceRow(probe);
    const byBehaviour = behaviourRow(probe);
    return byBehaviour !== null && compareMilestones(byBehaviour, byPresence) < 0 ? byBehaviour : byPresence;
}

/**
 * The row the student's classes would put them at if every one of them worked.
 */
function presenceRow(probe: ProbeResult): Milestone {
    let row: Milestone = 'nothing';
    for (const candidate of MILESTONES) {
        const className = MILESTONE_CLASS[candidate];
        if (className === null) {
            continue;
        }
        if (probe.classes[className] !== true) {
            break;
        }
        row = candidate;
    }
    return row;
}

/**
 * The row the behaviour checks put the compiler at, or null without them.
 *
 * The same ladder as presence, walked the same way: the first failing check
 * ends it. A `Tab` check that passes over a parser that does not cannot happen
 * - it reads the table the parse built - and a code generator with no parser
 * to drive it buys nothing.
 */
function behaviourRow(probe: ProbeResult): Milestone | null {
    const checks = probe.behaviour;
    if (!checks) {
        return null;
    }
    let row: Milestone = 'nothing';
    for (const candidate of MILESTONES) {
        if (candidate === 'nothing') {
            continue;
        }
        if (!checks[candidate]) {
            break;
        }
        row = candidate;
    }
    return row;
}

/**
 * The student's classes that are there but do not work yet.
 *
 * The real handout's stubs: present, so presence counts them, and failing their
 * check, so the row stops below them. Not backfilled - the stub is first on the
 * classpath and the reference behind it is never reached - and not missing.
 * The student has a file to fill in, and this names it.
 */
export function unfinishedClasses(probe: ProbeResult): string[] {
    const row = milestoneOf(probe);
    const byPresence = presenceRow(probe);
    return MILESTONES
        .filter((candidate) => compareMilestones(candidate, row) > 0 && compareMilestones(candidate, byPresence) <= 0)
        .map((candidate) => MILESTONE_CLASS[candidate])
        .filter((className): className is string => className !== null);
}

/**
 * The student's own classes that the reference jar is standing in for.
 *
 * Everything above the row that the classpath can nonetheless resolve, which
 * is the invisible failure this phase was created to stop. A student at the
 * `parser` row still gets `undefinedVar not found` and a fully populated
 * symbol table, byte-identical to a reference-only run, because the jar behind
 * them supplies the `Tab` they have not written. The row alone cannot say
 * that; this can.
 *
 * Empty when the student is at the `code` row - there is nothing left to
 * backfill - and empty on a reference jar configured directly, where the
 * primary entry holds all four.
 */
export function backfilledClasses(probe: ProbeResult): string[] {
    // Presence, not the row: a stub above the row is the student's own and
    // shadows the jar, so nothing is being stood in for.
    const row = presenceRow(probe);
    return MILESTONES
        .filter((candidate) => compareMilestones(candidate, row) > 0)
        .map((candidate) => MILESTONE_CLASS[candidate])
        .filter((className): className is string => className !== null);
}

/** What the editor can offer, as distinct from what it has implemented. */
export type Feature =
    /** Errors from the student's compiler rather than from the grammar. */
    | 'diagnostics'
    /** Lexical errors and a token view - the scanner's own output. */
    | 'tokens'
    /** The derivation tree, which is the parser's call structure. */
    | 'derivationTree'
    /**
     * Goto-definition, references, hover, rename, scope-aware completion.
     *
     * All of them need a name *resolved* to one declaration, which needs a
     * symbol table. Gated at `tab` and not a rung lower: with the reference
     * jar behind a `parser`-row student the join would answer, and answer
     * about a `Tab` they did not write. A confidently wrong jump is worse than
     * a missing menu item.
     */
    | 'resolution'
    /** Running and debugging compiled bytecode. */
    | 'run';

const REQUIRES: Readonly<Record<Feature, Milestone>> = {
    tokens: 'scanner',
    // Needs a parser: `Pipeline.analyze` constructs one and calls `parse()`,
    // and the errors it reports are `Errors.getErrors()` after that parse.
    diagnostics: 'parser',
    derivationTree: 'parser',
    resolution: 'tab',
    run: 'code'
};

/** Whether a row is allowed to offer a feature. */
export function supports(row: Milestone, feature: Feature): boolean {
    return atLeast(row, REQUIRES[feature]);
}

/** The lowest row that may offer a feature, for a message that explains a gap. */
export function requires(feature: Feature): Milestone {
    return REQUIRES[feature];
}

/**
 * How each row reads in the status bar.
 *
 * The `+` spelling is the course's, and it is the point: a student recognises
 * "+ Tab" as the milestone they are working on in a way that "level 3" never
 * conveys.
 */
const LABEL: Readonly<Record<Milestone, string>> = {
    nothing: 'no compiler classes',
    scanner: 'Scanner',
    parser: '+ Parser',
    tab: '+ Tab',
    code: '+ Code'
};

export function milestoneLabel(row: Milestone): string {
    return LABEL[row];
}

/** Everything the tier needs to know about one compiler, in one shape. */
export interface Capabilities {
    row: Milestone;
    /** Classes above the row that the reference jar would answer for. */
    backfilled: string[];
    /**
     * Infrastructure the whole classpath is missing.
     *
     * Distinct from a low row on purpose. A student with their own classes but
     * no reachable reference jar is *not* at the `nothing` row - they have
     * built something and it cannot run - and the fix is a classpath, not more
     * coursework. Measured: the analysis fails with
     * `NoClassDefFoundError: javassist/NotFoundException`, once per debounce,
     * which without this reads as "the last analysis failed" forever.
     */
    missingInfrastructure: string[];
    /** The student's classes above the row that are present but fail their check. */
    unfinished: string[];
    /**
     * Whether the parser reports more than the first syntax error. Null
     * without behaviour checks, and meaningless below the `parser` row.
     */
    recovers: boolean | null;
}

export function capabilitiesOf(probe: ProbeResult): Capabilities {
    return {
        row: milestoneOf(probe),
        backfilled: backfilledClasses(probe),
        missingInfrastructure: missingEssentials(probe),
        unfinished: unfinishedClasses(probe),
        recovers: probe.behaviour ? probe.behaviour.recovery : null
    };
}
