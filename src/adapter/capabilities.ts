/**
 * Decides the milestone row from a probe and what each row may offer.
 * See docs/ARCHITECTURE.md "Milestone detection".
 */
import { missingEssentials, ProbeResult } from './protocol';
import { Milestone } from '../shared/tier';

/** The rows in course order. Index is the ordering; do not reorder. */
export const MILESTONES: readonly Milestone[] = ['nothing', 'scanner', 'parser', 'tab', 'code'];

/** The class whose presence puts a compiler at each row; `nothing` is the floor. */
export const MILESTONE_CLASS: Readonly<Record<Milestone, string | null>> = {
    nothing: null,
    scanner: 'ssw.mj.impl.Scanner',
    parser: 'ssw.mj.impl.Parser',
    tab: 'ssw.mj.impl.Tab',
    code: 'ssw.mj.impl.Code',
};

/** How the rows compare. Negative when `left` is the earlier milestone. */
export function compareMilestones(left: Milestone, right: Milestone): number {
    return MILESTONES.indexOf(left) - MILESTONES.indexOf(right);
}

export function atLeast(row: Milestone, required: Milestone): boolean {
    return compareMilestones(row, required) >= 0;
}

/** The row a probe puts the compiler at: the lower of the presence and behaviour ladders. */
export function milestoneOf(probe: ProbeResult): Milestone {
    const byPresence = presenceRow(probe);
    const byBehaviour = behaviourRow(probe);
    return byBehaviour !== null && compareMilestones(byBehaviour, byPresence) < 0 ? byBehaviour : byPresence;
}

/** Walks the ladder from the bottom; the first gap ends it (a skipped rung is a broken build, not a milestone). */
function ladder(passes: (row: Exclude<Milestone, 'nothing'>) => boolean): Milestone {
    let row: Milestone = 'nothing';
    for (const candidate of MILESTONES) {
        if (candidate === 'nothing') {
            continue;
        }
        if (!passes(candidate)) {
            break;
        }
        row = candidate;
    }
    return row;
}

/** The row the student's classes would put them at if every one of them worked. */
function presenceRow(probe: ProbeResult): Milestone {
    return ladder((row) => probe.classes[MILESTONE_CLASS[row]!] === true);
}

/** The row the behaviour checks put the compiler at, or null without them. */
function behaviourRow(probe: ProbeResult): Milestone | null {
    const checks = probe.behaviour;
    return checks ? ladder((row) => checks[row]) : null;
}

/** The student's classes that are present but fail their behaviour check (the handout's stubs). */
function unfinishedClasses(probe: ProbeResult): string[] {
    const row = milestoneOf(probe);
    const byPresence = presenceRow(probe);
    return MILESTONES.filter(
        (candidate) => compareMilestones(candidate, row) > 0 && compareMilestones(candidate, byPresence) <= 0,
    )
        .map((candidate) => MILESTONE_CLASS[candidate])
        .filter((className): className is string => className !== null);
}

/** The student's classes the reference jar is standing in for (absent from their own build). */
export function backfilledClasses(probe: ProbeResult): string[] {
    // Presence, not the row: a stub above the row shadows the jar, so nothing is stood in for.
    const row = presenceRow(probe);
    return MILESTONES.filter((candidate) => compareMilestones(candidate, row) > 0)
        .map((candidate) => MILESTONE_CLASS[candidate])
        .filter((className): className is string => className !== null);
}

/** What a row is allowed to offer - a ceiling, not what is implemented. */
type Feature =
    /** Errors from the student's compiler rather than from the grammar. */
    | 'diagnostics'
    /** Lexical errors and a token view - the scanner's own output. */
    | 'tokens'
    /** The derivation tree, which is the parser's call structure. */
    | 'derivationTree'
    /** Goto-definition, references, hover, rename, completion. At `tab`: below it the jar's `Tab` would answer. */
    | 'resolution'
    /** The bytecode view: the code the student's own `Code` generated. */
    | 'bytecode';

const REQUIRES: Readonly<Record<Feature, Milestone>> = {
    tokens: 'scanner',
    // The pipeline drives `parse()`, so even errors need a parser.
    diagnostics: 'parser',
    derivationTree: 'parser',
    resolution: 'tab',
    bytecode: 'code',
};

/** Whether a row is allowed to offer a feature. */
export function supports(row: Milestone, feature: Feature): boolean {
    return atLeast(row, REQUIRES[feature]);
}

/** The lowest row that may offer a feature, for a message that explains a gap. */
export function requires(feature: Feature): Milestone {
    return REQUIRES[feature];
}

/** How each row reads in the status bar; the `+` spelling is the course's own. */
const LABEL: Readonly<Record<Milestone, string>> = {
    nothing: 'no compiler classes',
    scanner: 'Scanner',
    parser: '+ Parser',
    tab: '+ Tab',
    code: '+ Code',
};

export function milestoneLabel(row: Milestone): string {
    return LABEL[row];
}

/** Everything the tier needs to know about one compiler, in one shape. */
interface Capabilities {
    row: Milestone;
    /** Classes above the row that the reference jar would answer for. */
    backfilled: string[];
    /** Infrastructure the whole classpath is missing - a classpath problem, not a low row. */
    missingInfrastructure: string[];
    /** The student's classes above the row that are present but fail their check. */
    unfinished: string[];
    /** Whether the parser reports more than the first syntax error; null without behaviour checks. */
    recovers: boolean | null;
}

export function capabilitiesOf(probe: ProbeResult): Capabilities {
    return {
        row: milestoneOf(probe),
        backfilled: backfilledClasses(probe),
        missingInfrastructure: missingEssentials(probe),
        unfinished: unfinishedClasses(probe),
        recovers: probe.behaviour ? probe.behaviour.recovery : null,
    };
}
