// The derivation tree: asks the server for the active file's parser calls while the view is
// visible and whenever an analysis lands, selects a node's source on click, and selects the
// rule under the caret. The same tree can also be drawn as a graph in a panel beside the source
// (derivationGraph.ts). See docs/ARCHITECTURE.md "Derivation tree".
import { randomBytes } from 'crypto';
import * as path from 'path';
import * as vscode from 'vscode';

import { DerivationResponse } from '../shared/tier';
import { derivationGraph, findNode, graphPage } from './derivationGraph';
import { Derivation, DerivationNode, derivationView } from './derivationView';

const REVEAL_COMMAND = 'microjava.revealDerivation';
const TOGGLE_COMMAND = 'microjava.toggleDerivationTerminals';
const GRAPH_COMMAND = 'microjava.showDerivationGraph';

export class DerivationTree implements vscode.TreeDataProvider<DerivationNode>, vscode.Disposable {
    private derivation: Derivation = derivationView({ pending: true });
    /** The answer the nodes were built from, kept to rebuild them when terminals are toggled. */
    private response: DerivationResponse | undefined;
    /** The document the nodes belong to. */
    private shownUri: string | undefined;
    private showTerminals = true;
    /** Bumped per request; an answer for an older one is dropped. */
    private latest = 0;
    private readonly changed = new vscode.EventEmitter<void>();
    readonly onDidChangeTreeData = this.changed.event;
    private readonly view: vscode.TreeView<DerivationNode>;
    private graph: vscode.WebviewPanel | undefined;
    /** Nodes the student opened or closed in the graph, by id; the rest follow the model's `expanded`. */
    private readonly opened = new Map<string, boolean>();
    /** The graph's highlighted rule: the one under the caret. */
    private selected: string | undefined;
    private readonly disposables: vscode.Disposable[];

    constructor(private readonly request: (uri: string) => Promise<DerivationResponse>) {
        this.view = vscode.window.createTreeView('microjava.derivation', { treeDataProvider: this });
        this.disposables = [
            this.view,
            this.changed,
            this.view.onDidChangeVisibility(() => this.refresh()),
            vscode.window.onDidChangeActiveTextEditor(() => this.refresh()),
            vscode.window.onDidChangeTextEditorSelection((event) => this.follow(event.textEditor)),
            vscode.commands.registerCommand(REVEAL_COMMAND, (uri: string, at: Span) => this.reveal(uri, at)),
            vscode.commands.registerCommand(TOGGLE_COMMAND, () => {
                this.showTerminals = !this.showTerminals;
                if (this.response) {
                    this.show(this.shownUri, this.response);
                }
            }),
            vscode.commands.registerCommand(GRAPH_COMMAND, () => this.showGraph()),
        ];
    }

    /** An analysis of `uri` landed; re-ask if that is the file on show. */
    analysed(uri: string): void {
        if (uri === vscode.window.activeTextEditor?.document.uri.toString()) {
            this.refresh();
        }
    }

    /** Re-asks for the active file's tree; a no-op while both the view and the graph are hidden. */
    refresh(): void {
        if (!this.view.visible && !this.graph?.visible) {
            return;
        }
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            return; // focus moved to a panel or this view; keep showing the last file
        }
        if (editor.document.languageId !== 'microjava') {
            this.show(undefined, { unavailable: 'Open a MicroJava file to see its derivation tree.' });
            return;
        }
        const uri = editor.document.uri.toString();
        const asked = ++this.latest;
        this.request(uri).then(
            (response) => {
                if (asked !== this.latest) {
                    return;
                }
                // Keep the last tree of this file while the next analysis is on its way.
                if ('pending' in response && uri === this.shownUri && this.response && 'analysis' in this.response) {
                    return;
                }
                this.show(uri, response);
                this.follow(editor);
            },
            (error: unknown) => {
                if (asked === this.latest) {
                    this.show(uri, { unavailable: `The language server did not answer: ${error}` });
                }
            },
        );
    }

    getChildren(node?: DerivationNode): DerivationNode[] {
        return node ? node.children : this.derivation.nodes;
    }

    getParent(node: DerivationNode): DerivationNode | undefined {
        return node.parent;
    }

    getTreeItem(node: DerivationNode): vscode.TreeItem {
        const state =
            node.children.length === 0
                ? vscode.TreeItemCollapsibleState.None
                : node.expanded
                  ? vscode.TreeItemCollapsibleState.Expanded
                  : vscode.TreeItemCollapsibleState.Collapsed;
        const item = new vscode.TreeItem(node.label, state);
        // Stable across analyses, so what the student opened stays open as they type.
        item.id = node.id;
        item.description = node.description;
        item.tooltip = node.tooltip;
        item.iconPath = new vscode.ThemeIcon(
            node.icon,
            node.dimmed ? new vscode.ThemeColor('disabledForeground') : undefined,
        );
        if (node.at && this.shownUri) {
            // A command, not a selection listener: `follow` selects nodes too, and must not jump the editor back.
            item.command = { title: 'Go to source', command: REVEAL_COMMAND, arguments: [this.shownUri, node.at] };
        }
        return item;
    }

    dispose(): void {
        this.graph?.dispose();
        this.disposables.forEach((disposable) => disposable.dispose());
    }

    private show(uri: string | undefined, response: DerivationResponse): void {
        if (uri !== this.shownUri) {
            this.opened.clear();
            this.selected = undefined;
        }
        this.shownUri = uri;
        this.response = response;
        this.derivation = derivationView(response, this.showTerminals);
        this.changed.fire();
        this.draw();
    }

    /** Selects the innermost rule under the caret; not while the tree is of an older version than the buffer. */
    private follow(editor: vscode.TextEditor): void {
        if (editor.document.uri.toString() !== this.shownUri || !this.derivation.current(editor.document.version)) {
            return;
        }
        const caret = editor.selection.active;
        const node = this.derivation.ruleAt(caret.line + 1, caret.character + 1);
        if (!node) {
            return;
        }
        if (this.view.visible && this.view.selection[0] !== node) {
            this.view.reveal(node, { select: true, focus: false }).then(undefined, () => {
                /* the tree re-rendered in between; the next caret move retries */
            });
        }
        if (this.graph?.visible && this.selected !== node.id) {
            this.selected = node.id;
            for (let up = node.parent; up; up = up.parent) {
                this.opened.set(up.id, true);
            }
            this.draw(true);
        }
    }

    private showGraph(): void {
        if (this.graph) {
            this.graph.reveal(undefined, true);
            return;
        }
        const panel = vscode.window.createWebviewPanel(
            'microjava.derivationGraph',
            'Derivation Tree',
            { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
            { enableScripts: true },
        );
        panel.webview.html = graphPage(randomBytes(16).toString('base64'));
        // A hidden webview is thrown away and reloads when shown again; it says `ready` each time.
        panel.webview.onDidReceiveMessage((message: { ready?: true; toggle?: string; select?: string }) => {
            if (message.ready) {
                this.draw(true);
            } else if (message.toggle) {
                const node = findNode(this.derivation.nodes, message.toggle);
                if (node) {
                    this.opened.set(node.id, !this.isOpen(node));
                    this.draw();
                }
            } else if (message.select) {
                const at = findNode(this.derivation.nodes, message.select)?.at;
                if (at && this.shownUri) {
                    const source = vscode.window.visibleTextEditors.find(
                        (editor) => editor.document.uri.toString() === this.shownUri,
                    );
                    void this.reveal(this.shownUri, at, source?.viewColumn ?? vscode.ViewColumn.One);
                }
            }
        });
        panel.onDidChangeViewState(() => this.refresh());
        panel.onDidDispose(() => {
            this.graph = undefined;
        });
        this.graph = panel;
        this.refresh();
    }

    /** Selects a node's source, unless the buffer was edited since the tree's analysis: its spans would select other text. */
    private async reveal(uri: string, at: Span, viewColumn?: vscode.ViewColumn): Promise<void> {
        const document = vscode.workspace.textDocuments.find((open) => open.uri.toString() === uri);
        if (!document || !this.derivation.current(document.version)) {
            vscode.window.setStatusBarMessage(
                "The derivation tree is of an older version of this file; it updates when your compiler's next analysis lands.",
                5000,
            );
            return;
        }
        const range = new vscode.Range(at.startLine - 1, at.startCol - 1, at.endLine - 1, at.endCol - 1);
        await vscode.window.showTextDocument(document, { selection: range, viewColumn });
    }

    private isOpen(node: DerivationNode): boolean {
        return this.opened.get(node.id) ?? node.expanded === true;
    }

    /** Sends the graph its new drawing; `reveal` scrolls the highlighted rule into sight. */
    private draw(reveal = false): void {
        if (!this.graph) {
            return;
        }
        this.graph.title = this.shownUri
            ? `Derivation: ${path.basename(vscode.Uri.parse(this.shownUri).path)}`
            : 'Derivation Tree';
        void this.graph.webview.postMessage({
            ...derivationGraph(this.derivation.nodes, (node) => this.isOpen(node), this.selected),
            reveal,
        });
    }
}

type Span = NonNullable<DerivationNode['at']>;
