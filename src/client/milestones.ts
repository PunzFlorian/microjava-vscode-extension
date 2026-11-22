// The milestone panel's content: which row the compiler is on, what each row unlocks, and why
// the rest is withheld. Plain data, no `vscode` import, so it is unit-testable; extension.ts
// turns it into tree items. See docs/ARCHITECTURE.md "Milestone detection".
import { atLeast, MILESTONE_CLASS, MILESTONES, milestoneLabel } from '../adapter/capabilities';
import { Milestone, TierState } from '../shared/tier';

export interface MilestoneNode {
    label: string;
    description?: string;
    tooltip?: string;
    /** A codicon id. */
    icon: string;
    command?: { command: string; arguments?: unknown[] };
}

/** Only features that exist and are gated by row. */
const UNLOCKS: Partial<Record<Milestone, { what: string; withheld: string }>> = {
    scanner: {
        what: 'your lexical errors, the token view',
        withheld:
            "Until then, lexical errors come from the extension's own grammar, and the token view has nothing of yours to show.",
    },
    parser: {
        what: 'errors from your compiler, the derivation tree',
        withheld: "Until then, syntax errors come from the extension's own grammar, and there is no derivation tree.",
    },
    tab: {
        what: 'go to definition, references, hover, rename, highlighting, scoped completion',
        withheld: "Withheld until then: below it, the reference compiler's Tab would answer, not yours.",
    },
    code: {
        what: 'the bytecode view',
        withheld: 'Until then, the bytecode view has none of your code to show.',
    },
};

function short(className: string): string {
    return className.replace('ssw.mj.impl.', '');
}

function statusNode(state: TierState): MilestoneNode {
    if (state.reloading) {
        return { label: 'Checking your rebuilt compiler…', icon: 'sync~spin', tooltip: state.detail };
    }
    return state.tier === 'compiler'
        ? { label: 'Using your compiler', description: state.detail, tooltip: state.detail, icon: 'check' }
        : { label: 'Syntax only', description: state.detail, tooltip: state.detail, icon: 'alert' };
}

function rowNode(row: Milestone, state: TierState): MilestoneNode {
    const reached = !!state.milestone && atLeast(state.milestone, row);
    const unlocks = UNLOCKS[row];
    const label = milestoneLabel(row) + (row === state.milestone ? ' (you are here)' : '');
    if (reached) {
        return {
            label,
            description: unlocks?.what,
            tooltip: unlocks ? `Unlocked: ${unlocks.what}.` : undefined,
            icon: row === state.milestone ? 'pass-filled' : 'pass',
        };
    }
    const className = MILESTONE_CLASS[row]!;
    const why = state.unfinished?.includes(className)
        ? `${short(className)} is still the course skeleton's stub`
        : state.backfilled?.includes(className)
          ? `${short(className)} is missing from your build`
          : 'not reached yet';
    return {
        label,
        description: why,
        tooltip: unlocks ? `Unlocks ${unlocks.what}. ${unlocks.withheld}` : undefined,
        icon: 'circle-large-outline',
    };
}

export function milestoneView(state: TierState): MilestoneNode[] {
    const nodes: MilestoneNode[] = [statusNode(state)];
    // Without a row there is no compiler to place on the ladder.
    if (state.milestone) {
        nodes.push(...MILESTONES.filter((row) => row !== 'nothing').map((row) => rowNode(row, state)));
    }
    if (state.backfilled && state.backfilled.length > 0) {
        const names = state.backfilled.map(short).join(', ');
        nodes.push({
            label: `Answered by the reference compiler: ${names}`,
            tooltip:
                `Your build has no ${names}, so the reference compiler behind it answers for them.` +
                " Errors that need those classes are the reference's, not yours.",
            icon: 'warning',
        });
    }
    if (state.recovers === false) {
        nodes.push({
            label: 'Only the first syntax error is shown',
            tooltip: 'Your parser has no error recovery yet, so it stops at the first syntax error.',
            icon: 'info',
        });
    }
    nodes.push(
        { label: 'Reload Compiler', icon: 'refresh', command: { command: 'microjava.reloadCompiler' } },
        {
            label: 'MicroJava Settings',
            icon: 'gear',
            command: { command: 'workbench.action.openSettings', arguments: ['microjava'] },
        },
    );
    return nodes;
}
