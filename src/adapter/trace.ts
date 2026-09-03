/**
 * Rebuilds the recorder's flat entry list into the parser's call tree.
 *
 * Pure, and deliberately free of `vscode` and of LSP vocabulary, for the same
 * reason `protocol.ts` is: the tree feeds a derivation-tree view, the symbol
 * join and eventually an MCP skin, none of which should have to agree on an
 * editor.
 *
 * Three properties of the trace shape the code here, all measured rather than
 * assumed (see the recorder spike):
 *
 * - **The tree link is `in`, not a parent pointer.** `parent` is transient and
 *   does not survive Gson, but `name` is uniquified per parse (`Statement$7`)
 *   and `in` holds the enclosing entry's unique name. Root entries have `in`
 *   absent entirely, because Gson omits nulls.
 * - **A rule's inclusive span ends at its exit entry's `token`.** `laToken` is
 *   the next *unconsumed* token, so using it as the end overshoots by one
 *   token - a `ConstDecl` on line 2 appears to end on line 3.
 * - **`token` is the last token consumed *anywhere*, not by this rule.** A rule
 *   that matches nothing therefore reports an end that sits *before* its own
 *   start: `CheckInc` on `i++` starts at the `++` and ends at the `i` before
 *   it. Such a node has no span rather than an inverted one.
 * - **`insertAfter` is not `asFinally`.** An exception escaping a rule method
 *   skips its `exit` entry, so a tree can arrive unbalanced. The reference
 *   parser recovers rather than throwing and has never produced one, but a
 *   student's parser can, so imbalance is reported instead of assumed away.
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
    /**
     * The bare rule or operation name: `Statement`.
     *
     * For a rule node this is the parser method's own name, so on a student's
     * compiler it is whatever they called it, not what the spec calls it.
     */
    rule: string;
    type: TraceEntry['type'];
    enter: TraceEntry | null;
    exit: TraceEntry | null;
    parent: TraceNode | null;
    /** In trace order, which is source order. */
    children: TraceNode[];
    /** Null when the node never closed, or when it consumed no token. */
    span: TraceSpan | null;
    /**
     * The rule was entered and closed without consuming a token.
     *
     * A real and common case, not damage: `CheckInc` runs on every assignment
     * to decide whether a `++` follows, and matches nothing when one does not.
     * Distinguished from an unclosed node, which is damage.
     */
    matchedNothing: boolean;
}

export interface TraceTree {
    roots: TraceNode[];
    byName: Map<string, TraceNode>;
    /**
     * Names of entries whose `in` referred to an entry that is not present.
     *
     * Should always be empty: if it is not, the tree on this side is missing
     * a link the parser had, and any view built on it is incomplete.
     */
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
 * The span a node covers, inclusive at both ends.
 *
 * Start is the enter entry's `laToken` - the first token of the production,
 * still unconsumed at that point. End is the exit entry's `token`, the last one
 * consumed.
 *
 * Null in three cases: the node never closed, it never reached a token, or it
 * consumed nothing at all. The last one is why the ordering is checked rather
 * than trusted - `token` is the last token consumed anywhere, so a rule that
 * matched nothing inherits an end from before it began.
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

/**
 * Rebuilds the tree from the entry list.
 *
 * Nodes come out in trace order at every level, so a depth-first walk visits
 * declarations in source order - which the symbol join depends on, since a
 * class or method name binds in the enclosing scope and only then opens its
 * own.
 */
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

    // `order` is first-appearance order, so children are appended in enter
    // order and every level ends up in source order.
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

/** Every node, depth first, in source order. */
export function walkTree(tree: TraceTree): TraceNode[] {
    const out: TraceNode[] = [];
    const visit = (node: TraceNode): void => {
        out.push(node);
        node.children.forEach(visit);
    };
    tree.roots.forEach(visit);
    return out;
}

/**
 * The innermost rule node whose span covers a position.
 *
 * Nodes with no span - unclosed, or matching nothing - are skipped rather than
 * treated as covering everything.
 */
export function deepestRuleAt(tree: TraceTree, line: number, col: number): TraceNode | null {
    let best: TraceNode | null = null;
    let bestDepth = -1;

    const visit = (node: TraceNode, depth: number): void => {
        const covers = node.span !== null && spanContains(node.span, line, col);
        if (covers && isRuleNode(node) && depth > bestDepth) {
            best = node;
            bestDepth = depth;
        }
        // Descend regardless: a parent whose own span is missing can still have
        // children that cover the position.
        node.children.forEach((child) => visit(child, depth + 1));
    };
    tree.roots.forEach((root) => visit(root, 0));
    return best;
}
