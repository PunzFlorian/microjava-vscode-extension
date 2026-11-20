// The derivation tree drawn as a graph, like the course's Visualizer: the same nodes as the
// tree view (derivationView.ts), laid out top-down and rendered to SVG here, so the webview
// only shows it and reports clicks. Plain data, no `vscode` import, so it is unit-testable;
// derivationTree.ts hosts the panel. See docs/ARCHITECTURE.md "Derivation tree".
import { DerivationNode } from './derivationView';

/** The page's font is 12px monospace, so a label's width follows from its length. */
const CHAR = 7.2;
const PAD = 8;
const TOGGLE = 14;
const HEIGHT = 22;
const ROW = 48;
const GAP = 12;
const MARGIN = 12;

export interface Placed {
    node: DerivationNode;
    /** The box's centre. */
    x: number;
    /** The box's top. */
    y: number;
    width: number;
    /** Has children and shows them. */
    open: boolean;
    children: Placed[];
}

export interface Layout {
    roots: Placed[];
    width: number;
    height: number;
}

/**
 * Top-down: a parent centred over its children, leaves side by side. A subtree that would
 * overlap what is already placed at any of its depths moves right as a whole.
 * Explicit stacks, not recursion: a parser that recurses until StackOverflowError leaves a
 * tree thousands of levels deep.
 */
export function layout(nodes: DerivationNode[], isOpen: (node: DerivationNode) => boolean): Layout {
    // The first free x per depth; everything placed so far is to its left.
    const next: number[] = [];
    let bottom = 0;
    const shift = (root: Placed, dx: number, rootDepth: number) => {
        const stack = [{ placed: root, depth: rootDepth }];
        for (let entry = stack.pop(); entry; entry = stack.pop()) {
            const { placed, depth } = entry;
            placed.x += dx;
            next[depth] = Math.max(next[depth] ?? MARGIN, placed.x + placed.width / 2 + GAP);
            // Unmoved, the subtree is where it raised `next` when placed; skipping it keeps a deep chain linear.
            if (dx !== 0) {
                placed.children.forEach((child) => stack.push({ placed: child, depth: depth + 1 }));
            }
        }
    };
    // Children first, in order: a node is placed once all of its shown children are.
    const place = (root: DerivationNode): Placed => {
        const open = (node: DerivationNode) => node.children.length > 0 && isOpen(node);
        const stack = [{ node: root, depth: 0, open: open(root), children: [] as Placed[] }];
        for (;;) {
            const frame = stack[stack.length - 1];
            const { node, depth, children } = frame;
            if (frame.open && children.length < node.children.length) {
                const child = node.children[children.length];
                stack.push({ node: child, depth: depth + 1, open: open(child), children: [] });
                continue;
            }
            stack.pop();
            const width = node.label.length * CHAR + 2 * PAD + (node.children.length > 0 ? TOGGLE : 0);
            const left = next[depth] ?? MARGIN;
            const x = children.length > 0 ? (children[0].x + children[children.length - 1].x) / 2 : left + width / 2;
            const placed: Placed = { node, x, y: MARGIN + depth * ROW, width, open: frame.open, children };
            bottom = Math.max(bottom, placed.y + HEIGHT);
            shift(placed, Math.max(0, left - (x - width / 2)), depth);
            if (stack.length === 0) {
                return placed;
            }
            stack[stack.length - 1].children.push(placed);
        }
    };
    const roots = nodes.filter((node) => !node.status).map((node) => place(node));
    return { roots, width: Math.max(0, ...next) - GAP + MARGIN, height: bottom + MARGIN };
}

/** What the webview shows: the status lines above the drawing, as HTML, and the drawing as SVG. */
export function derivationGraph(
    nodes: DerivationNode[],
    isOpen: (node: DerivationNode) => boolean,
    selected?: string,
): { header: string; svg: string } {
    const header = nodes
        .filter((node) => node.status)
        .map(
            (node) =>
                `<p class="${escape(node.icon.split('~')[0])}" title="${escape(node.tooltip ?? '')}">${escape(node.label)}` +
                `${node.description ? ` <span class="description">${escape(node.description)}</span>` : ''}</p>`,
        )
        .join('');
    const { roots, width, height } = layout(nodes, isOpen);
    if (roots.length === 0) {
        return { header, svg: '' };
    }
    const edges: string[] = [];
    const boxes: string[] = [];
    // Each box after the edge into it, in depth-first order, as recursion would; a stack, as the tree can be deep.
    const stack = [...roots].reverse().map((placed) => ({ placed, from: undefined as Placed | undefined }));
    for (let entry = stack.pop(); entry; entry = stack.pop()) {
        const { placed, from } = entry;
        const { node, x, y, width: w } = placed;
        if (from) {
            edges.push(`<line x1="${from.x}" y1="${from.y + HEIGHT}" x2="${x}" y2="${y}"/>`);
        }
        const left = x - w / 2;
        const classes = [
            KIND[node.icon] ?? 'rule',
            node.dimmed && 'dimmed',
            node.at && 'link',
            node.id === selected && 'selected',
        ]
            .filter(Boolean)
            .join(' ');
        const title = [node.label, node.description, node.tooltip].filter(Boolean).join('\n');
        const toggle =
            node.children.length > 0
                ? `<text class="toggle" data-toggle="${escape(node.id)}" x="${left + w - PAD - TOGGLE / 2}" y="${y + HEIGHT / 2}">` +
                  `${placed.open ? '−' : '+'}</text>`
                : '';
        boxes.push(
            `<g class="${classes}" data-id="${escape(node.id)}"><title>${escape(title)}</title>` +
                `<rect x="${left}" y="${y}" width="${w}" height="${HEIGHT}" rx="3"/>` +
                `<text x="${left + PAD}" y="${y + HEIGHT / 2}">${escape(node.label)}</text>${toggle}</g>`,
        );
        for (let i = placed.children.length - 1; i >= 0; i--) {
            stack.push({ placed: placed.children[i], from: placed });
        }
    }
    return {
        header,
        svg:
            `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
            `<g class="edges">${edges.join('')}</g>${boxes.join('')}</svg>`,
    };
}

/** The node with this id, anywhere in the tree. */
export function findNode(nodes: DerivationNode[], id: string): DerivationNode | undefined {
    const stack = [...nodes];
    for (let node = stack.pop(); node; node = stack.pop()) {
        if (node.id === id) {
            return node;
        }
        stack.push(...node.children);
    }
    return undefined;
}

/** The page shell; the content arrives by message. Only the script carrying `nonce` may run. */
export function graphPage(nonce: string): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<style nonce="${nonce}">
body { font: 12px var(--vscode-editor-font-family), monospace; color: var(--vscode-foreground); background: var(--vscode-editor-background); }
#header p { margin: 2px 0; }
#header .error { color: var(--vscode-errorForeground); }
#header .description { opacity: 0.7; }
svg text { fill: var(--vscode-foreground); dominant-baseline: central; white-space: pre; }
.edges line { stroke: var(--vscode-foreground); stroke-opacity: 0.4; }
rect { fill: var(--vscode-editorWidget-background); stroke: var(--vscode-editorWidget-border, var(--vscode-foreground)); }
.terminal rect { fill: none; stroke: none; }
.terminal text { fill: var(--vscode-symbolIcon-constantForeground, var(--vscode-foreground)); }
.error rect { stroke: var(--vscode-errorForeground); }
.error text { fill: var(--vscode-errorForeground); }
.recover rect { stroke-dasharray: 4 2; }
.dimmed { opacity: 0.5; }
.selected rect { stroke: var(--vscode-focusBorder); stroke-width: 2; }
.link, .toggle { cursor: pointer; }
svg .toggle { fill: var(--vscode-textLink-foreground); text-anchor: middle; }
</style>
</head>
<body>
<div id="header"></div>
<div id="graph"></div>
<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
const header = document.getElementById('header');
const graph = document.getElementById('graph');
window.addEventListener('message', ({ data }) => {
    header.innerHTML = data.header;
    graph.innerHTML = data.svg;
    if (data.reveal) {
        graph.querySelector('.selected')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
});
document.addEventListener('click', ({ target }) => {
    const toggle = target.closest('[data-toggle]');
    const node = target.closest('[data-id]');
    if (toggle) {
        vscode.postMessage({ toggle: toggle.dataset.toggle });
    } else if (node) {
        vscode.postMessage({ select: node.dataset.id });
    }
});
vscode.postMessage({ ready: true });
</script>
</body>
</html>`;
}

/** Codicon → drawing style; see derivationView.ts for which icon each kind of node gets. */
const KIND: Record<string, string> = {
    'symbol-method': 'rule',
    'symbol-constant': 'terminal',
    error: 'error',
    'debug-step-over': 'recover',
};

function escape(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
