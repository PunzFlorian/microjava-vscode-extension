// The derivation tree's content: the student's own Parser's calls for one buffer, rebuilt from
// the recorder's trace, with every error it raised (also those `errDist` kept off the printed
// list) and its recoveries in place. Plain data, no `vscode` import, so it is unit-testable;
// derivationTree.ts turns it into tree items. See docs/ARCHITECTURE.md "Derivation tree".
import { TraceToken, widthOf } from '../adapter/protocol';
import { buildTraceTree, deepestRuleAt, TraceNode, TraceSpan } from '../adapter/trace';
import { DerivationResponse } from '../shared/tier';

export interface DerivationNode {
    /** Unique within one tree; the trace's uniquified name (`Statement$7`) for parser calls. */
    id: string;
    label: string;
    description?: string;
    tooltip?: string;
    /** A codicon id. */
    icon: string;
    /** Greyed out: a rule that matched nothing, an error the compiler did not print. */
    dimmed?: true;
    /** What a click selects, 1-based; `endCol` is exclusive (unlike a trace span's). */
    at?: { startLine: number; startCol: number; endLine: number; endCol: number };
    children: DerivationNode[];
    parent?: DerivationNode;
    /** Open from the start: the roots, and the way down to every error and to where a crash happened. */
    expanded?: true;
    /** A line about the whole file (error count, crash, why there is no tree), not a parser call. */
    status?: true;
}

export interface Derivation {
    nodes: DerivationNode[];
    /** The innermost rule under a caret (1-based), for the view to select. */
    ruleAt(line: number, col: number): DerivationNode | undefined;
    /** Whether the spans (`at`, `ruleAt`) are of this document version; after an edit they point at old text. */
    current(version: number): boolean;
}

type Analysis = Extract<DerivationResponse, { analysis: unknown }>['analysis'];

export function derivationView(response: DerivationResponse, showTerminals = true): Derivation {
    if ('unavailable' in response) {
        return flat({
            id: 'message',
            label: response.unavailable,
            tooltip: response.unavailable,
            icon: 'info',
            children: [],
            status: true,
        });
    }
    if ('pending' in response) {
        return flat({
            id: 'message',
            label: 'Waiting for your compiler to analyse this file…',
            icon: 'sync~spin',
            children: [],
            status: true,
        });
    }
    return build(response.analysis, showTerminals, response.version);
}

function flat(node: DerivationNode): Derivation {
    return { nodes: [node], ruleAt: () => undefined, current: () => false };
}

function build(analysis: Analysis, showTerminals: boolean, version: number): Derivation {
    const tree = buildTraceTree(analysis.trace);
    // The trace has token positions but not widths; the token list has both.
    const widths = new Map(analysis.tokens.map((token) => [`${token.line}:${token.col}`, widthOf(token)]));
    const widthAt = (line: number, col: number) => widths.get(`${line}:${col}`) ?? 1;
    const selection = (span: TraceSpan): DerivationNode['at'] => ({
        ...span,
        endCol: span.endCol + widthAt(span.endLine, span.endCol),
    });
    const tokenAt = (token: TraceToken): DerivationNode['at'] => ({
        startLine: token.line,
        startCol: token.col,
        endLine: token.line,
        endCol: token.col + widthAt(token.line, token.col),
    });

    // Each printed error claims the first trace error with its position and message; trace order is emission order.
    const printed = [...analysis.errors];
    let suppressed = 0;
    const byTrace = new Map<TraceNode, DerivationNode>();
    const marked: DerivationNode[] = [];

    // Depth first with an explicit stack: a parser that recurses until StackOverflowError leaves a trace
    // thousands of levels deep. Each entry appends its converted node to `into`, its parent's children.
    const roots: DerivationNode[] = [];
    const stack: { node: TraceNode; parent: DerivationNode | undefined; into: DerivationNode[] }[] = [];
    const push = (children: TraceNode[], parent: DerivationNode | undefined, into: DerivationNode[]): void => {
        for (let i = children.length - 1; i >= 0; i--) {
            stack.push({ node: children[i], parent, into });
        }
    };
    push(tree.roots, undefined, roots);
    for (let entry = stack.pop(); entry; entry = stack.pop()) {
        const { node, parent, into } = entry;
        if (node.type === 'scan') {
            continue;
        }
        if (node.type === 'check' && !showTerminals) {
            // The check goes, the errors it raised stay, under the rule that called it.
            push(node.children, parent, into);
            continue;
        }
        const out: DerivationNode = { id: node.name, label: node.rule, icon: 'symbol-method', children: [], parent };
        const params = node.enter?.params ?? node.exit?.params ?? {};
        switch (node.type) {
            case 'custom':
                if (node.enter && !node.exit) {
                    out.description = 'never returned';
                    out.icon = 'error';
                    out.tooltip = `Your parser threw inside ${node.rule}, so it never returned.`;
                    marked.push(out);
                } else if (node.matchedNothing) {
                    out.description = 'matched nothing';
                    out.tooltip = `${node.rule} returned without consuming a token. Normal for an optional part.`;
                    out.dimmed = true;
                } else if (node.span) {
                    out.description = spanText(node.span);
                    out.at = selection(node.span);
                }
                break;
            case 'check': {
                const expected = params.expected ?? node.rule;
                const failed = node.children.some((child) => child.type === 'error');
                out.label = expected;
                out.icon = 'symbol-constant';
                out.tooltip = `check(${expected})`;
                if (failed) {
                    out.description = 'failed';
                } else if (node.exit?.token && node.span) {
                    out.description = `${node.exit.token.line}:${node.exit.token.col}`;
                    out.at = tokenAt(node.exit.token);
                }
                break;
            }
            case 'error': {
                const message = params.message ?? node.rule;
                const where = node.enter?.laToken ?? node.exit?.laToken ?? null;
                const index = printed.findIndex(
                    (error) => error.message === message && error.line === where?.line && error.col === where?.col,
                );
                out.label = message;
                out.icon = 'error';
                const code = params.type ? `${params.type} ` : '';
                const position = where ? `${where.line}:${where.col}` : '';
                if (index >= 0) {
                    printed.splice(index, 1);
                    out.description = `${code}${position}`;
                    out.tooltip = `Your compiler reported this error${params.type ? ` (${params.type})` : ''}.`;
                } else {
                    suppressed++;
                    out.description = `not printed  ${position}`;
                    out.tooltip =
                        'Your compiler raised this error but did not print it: it came too soon after the' +
                        ' previous one (errDist), so it is most likely a follow-on error.';
                    out.dimmed = true;
                }
                if (where) {
                    out.at = tokenAt(where);
                }
                marked.push(out);
                break;
            }
            case 'recover':
                out.icon = 'debug-step-over';
                out.description = node.span ? `skipped ${spanText(node.span)}` : 'skipped nothing';
                out.tooltip = `Error recovery: ${node.rule} skipped tokens until it could go on.`;
                if (node.span) {
                    out.at = selection(node.span);
                }
                break;
        }
        byTrace.set(node, out);
        into.push(out);
        push(node.children, out, out.children);
    }

    roots.forEach((root) => {
        root.expanded = true;
    });
    for (const node of marked) {
        for (let up = node.parent; up; up = up.parent) {
            up.expanded = true;
        }
    }

    return {
        nodes: [...statusNodes(analysis, suppressed), ...roots],
        ruleAt: (line, col) => {
            const rule = deepestRuleAt(tree, line, col);
            return rule ? byTrace.get(rule) : undefined;
        },
        current: (documentVersion) => documentVersion === version,
    };
}

function statusNodes(analysis: Analysis, suppressed: number): DerivationNode[] {
    const count = analysis.errors.length;
    const nodes: DerivationNode[] = [
        {
            id: 'summary',
            label: count === 0 ? 'No errors printed' : `${count} error${count === 1 ? '' : 's'} printed`,
            description: suppressed > 0 ? `${suppressed} more not printed` : undefined,
            tooltip:
                'What your Parser called for this file. Errors marked "not printed" came too soon after' +
                ' the one before (errDist); your compiler raised them but kept them off its output.',
            icon: count === 0 ? 'pass' : 'warning',
            children: [],
            status: true,
        },
    ];
    if (analysis.crash) {
        const frame = analysis.crash.frames[0];
        nodes.push({
            id: 'ending',
            label: `Your compiler threw ${analysis.crash.exception.split('.').pop()}`,
            description: analysis.crash.message ?? undefined,
            tooltip:
                `${analysis.crash.exception}${analysis.crash.message ? `: ${analysis.crash.message}` : ''}` +
                (frame
                    ? `\n  at ${frame.className}.${frame.methodName}(${frame.fileName ?? '?'}:${frame.line ?? '?'})`
                    : '') +
                '\nThe tree below is what was recorded before; the rules marked "never returned" are where it threw.',
            icon: 'error',
            children: [],
            status: true,
        });
    } else if (analysis.panicked) {
        nodes.push({
            id: 'ending',
            label: 'Your parser stopped at the first error',
            tooltip: 'It is still in panic mode, so the tree ends at the first error.',
            icon: 'info',
            children: [],
            status: true,
        });
    }
    return nodes;
}

function spanText(span: TraceSpan): string {
    return span.startLine === span.endLine
        ? `${span.startLine}:${span.startCol}–${span.endCol}`
        : `${span.startLine}:${span.startCol}–${span.endLine}:${span.endCol}`;
}
