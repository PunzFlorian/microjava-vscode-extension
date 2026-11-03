/**
 * Rebuilds the recorder's flat entry list into the parser's call tree.
 * See docs/ARCHITECTURE.md "Trace model" for the `in` link, span rules and imbalance.
 */
import { TraceEntry, TraceToken } from './protocol';

/** An inclusive source span, 1-based, as the compiler counts. */
export interface TraceSpan {
    startLine: number;
    startCol: number;
    endLine: number;
    endCol: number;
}

/** One entry of the trace, with its enter and exit paired up. */
export interface TraceNode {
    /** The uniquified name: `Statement$7`. Unique within one parse. */
    name: string;
    /** The bare rule or operation name: `Statement` (the student's own method name). */
    rule: string;
    type: TraceEntry['type'];
    enter: TraceEntry | null;
    exit: TraceEntry | null;
    parent: TraceNode | null;
    /** In trace order, which is source order. */
    children: TraceNode[];
    /** Null when the node never closed, or when it consumed no token. */
    span: TraceSpan | null;
    /** Entered and closed without consuming a token (e.g. `CheckInc` with no `++`). Normal, unlike unclosed. */
    matchedNothing: boolean;
}

export interface TraceTree {
    roots: TraceNode[];
    byName: Map<string, TraceNode>;
    /** Names of entries whose `in` referred to an absent entry. Should always be empty. */
    dangling: string[];
    /** Nodes that were entered and never exited - a rule method threw. */
    unclosed: string[];
    /** Exits with no matching enter. */
    unmatched: string[];
    /** No unclosed nodes, no unmatched exits, no dangling links. */
    balanced: boolean;
}

/** Rule methods are the nodes the recorder wraps as `custom` entries. */
export function isRuleNode(node: TraceNode): boolean {
    return node.type === 'custom';
}

/** Whether a position falls inside an inclusive span. */
export function spanContains(span: TraceSpan, line: number, col: number): boolean {
    if (line < span.startLine || line > span.endLine) {
        return false;
    }
    if (line === span.startLine && col < span.startCol) {
        return false;
    }
    if (line === span.endLine && col > span.endCol) {
        return false;
    }
    return true;
}

/**
 * Inclusive span: enter's `laToken` to exit's `token` (not exit's `laToken`, which overshoots by one).
 * Null if unclosed or nothing was consumed: `token` is the last token consumed anywhere, so it can precede the start.
 */
function spanOf(enter: TraceEntry | null, exit: TraceEntry | null): TraceSpan | null {
    const start: TraceToken | null | undefined = enter?.laToken;
    const end: TraceToken | null | undefined = exit?.token;
    if (!start || !end) {
        return null;
    }
    if (end.line < start.line || (end.line === start.line && end.col < start.col)) {
        return null;
    }
    return { startLine: start.line, startCol: start.col, endLine: end.line, endCol: end.col };
}

/** Rebuilds the tree; every level stays in source order, which the symbol join depends on. */
export function buildTraceTree(trace: TraceEntry[]): TraceTree {
    const byName = new Map<string, TraceNode>();
    const order: TraceNode[] = [];
    const unmatched: string[] = [];

    for (const entry of trace) {
        let node = byName.get(entry.name);
        if (!node) {
            node = {
                name: entry.name,
                rule: baseName(entry.name),
                type: entry.type,
                enter: null,
                exit: null,
                parent: null,
                children: [],
                span: null,
                matchedNothing: false,
            };
            byName.set(entry.name, node);
            order.push(node);
        }
        if (entry.operation === 'enter') {
            node.enter = entry;
        } else {
            if (!node.enter) {
                unmatched.push(entry.name);
            }
            node.exit = entry;
        }
    }

    const roots: TraceNode[] = [];
    const dangling: string[] = [];

    for (const node of order) {
        const parentName = node.enter?.in ?? node.exit?.in ?? null;
        if (!parentName) {
            roots.push(node);
            continue;
        }
        const parent = byName.get(parentName);
        if (!parent || parent === node) {
            dangling.push(node.name);
            roots.push(node);
            continue;
        }
        node.parent = parent;
        parent.children.push(node);
    }

    const unclosed: string[] = [];
    for (const node of order) {
        if (node.enter && !node.exit) {
            unclosed.push(node.name);
        }
        node.span = spanOf(node.enter, node.exit);
        node.matchedNothing =
            node.enter !== null &&
            node.exit !== null &&
            node.span === null &&
            node.enter.laToken !== null &&
            node.exit.laToken !== null;
    }

    return {
        roots,
        byName,
        dangling,
        unclosed,
        unmatched,
        balanced: unclosed.length === 0 && unmatched.length === 0 && dangling.length === 0,
    };
}

/** `Statement$7` -> `Statement`. */
function baseName(name: string): string {
    const marker = name.lastIndexOf('$');
    return marker > 0 ? name.slice(0, marker) : name;
}

/**
 * Every node, depth first, in source order.
 * With an explicit stack: a parser that recurses until StackOverflowError leaves a trace thousands of levels deep.
 */
export function walkTree(tree: TraceTree): TraceNode[] {
    const out: TraceNode[] = [];
    const stack = [...tree.roots].reverse();
    for (let node = stack.pop(); node; node = stack.pop()) {
        out.push(node);
        for (let i = node.children.length - 1; i >= 0; i--) {
            stack.push(node.children[i]);
        }
    }
    return out;
}

/** The innermost rule node whose span covers a position; span-less nodes never match. */
export function deepestRuleAt(tree: TraceTree, line: number, col: number): TraceNode | null {
    let best: TraceNode | null = null;
    let bestDepth = -1;

    const stack = [...tree.roots].reverse().map((node) => ({ node, depth: 0 }));
    for (let entry = stack.pop(); entry; entry = stack.pop()) {
        const { node, depth } = entry;
        const covers = node.span !== null && spanContains(node.span, line, col);
        if (covers && isRuleNode(node) && depth > bestDepth) {
            best = node;
            bestDepth = depth;
        }
        // Descend regardless: a span-less parent can have children that cover the position.
        for (let i = node.children.length - 1; i >= 0; i--) {
            stack.push({ node: node.children[i], depth: depth + 1 });
        }
    }
    return best;
}
