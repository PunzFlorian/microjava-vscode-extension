// The derivation tree: asks the server for the active file's parser calls while the view is
// visible and whenever an analysis lands, selects a node's source on click, and selects the
// rule under the caret. See docs/ARCHITECTURE.md "Derivation tree".
import * as vscode from 'vscode';

import { DerivationResponse } from '../shared/tier';
import { Derivation, DerivationNode, derivationView } from './derivationView';

const REVEAL_COMMAND = 'microjava.revealDerivation';
const TOGGLE_COMMAND = 'microjava.toggleDerivationTerminals';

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
    private readonly disposables: vscode.Disposable[];

    constructor(private readonly request: (uri: string) => Promise<DerivationResponse>) {
        this.view = vscode.window.createTreeView('microjava.derivation', { treeDataProvider: this });
        this.disposables = [
            this.view,
            this.changed,
            this.view.onDidChangeVisibility(() => this.refresh()),
            vscode.window.onDidChangeActiveTextEditor(() => this.refresh()),
            vscode.window.onDidChangeTextEditorSelection((event) => this.follow(event.textEditor)),
            vscode.commands.registerCommand(REVEAL_COMMAND, revealSpan),
            vscode.commands.registerCommand(TOGGLE_COMMAND, () => {
                this.showTerminals = !this.showTerminals;
                if (this.response) {
                    this.show(this.shownUri, this.response);
                }
            })
        ];
    }

    /** An analysis of `uri` landed; re-ask if that is the file on show. */
    analysed(uri: string): void {
        if (uri === vscode.window.activeTextEditor?.document.uri.toString()) {
            this.refresh();
        }
    }

    /** Re-asks for the active file's tree; a no-op while the view is hidden. */
    refresh(): void {
        if (!this.view.visible) {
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
            }
        );
    }

    getChildren(node?: DerivationNode): DerivationNode[] {
        return node ? node.children : this.derivation.nodes;
    }

    getParent(node: DerivationNode): DerivationNode | undefined {
        return node.parent;
    }

    getTreeItem(node: DerivationNode): vscode.TreeItem {
        const state = node.children.length === 0 ? vscode.TreeItemCollapsibleState.None
            : node.expanded ? vscode.TreeItemCollapsibleState.Expanded
                : vscode.TreeItemCollapsibleState.Collapsed;
        const item = new vscode.TreeItem(node.label, state);
        // Stable across analyses, so what the student opened stays open as they type.
        item.id = node.id;
        item.description = node.description;
        item.tooltip = node.tooltip;
        item.iconPath = new vscode.ThemeIcon(node.icon, node.dimmed ? new vscode.ThemeColor('disabledForeground') : undefined);
        if (node.at && this.shownUri) {
            // A command, not a selection listener: `follow` selects nodes too, and must not jump the editor back.
            item.command = { title: 'Go to source', command: REVEAL_COMMAND, arguments: [this.shownUri, node.at] };
        }
        return item;
    }

    dispose(): void {
        this.disposables.forEach((disposable) => disposable.dispose());
    }

    private show(uri: string | undefined, response: DerivationResponse): void {
        this.shownUri = uri;
        this.response = response;
        this.derivation = derivationView(response, this.showTerminals);
        this.changed.fire();
    }

    /** Selects the innermost rule under the caret. Off by the edits since the last analysis until the next one lands. */
    private follow(editor: vscode.TextEditor): void {
        if (!this.view.visible || editor.document.uri.toString() !== this.shownUri) {
            return;
        }
        const caret = editor.selection.active;
        const node = this.derivation.ruleAt(caret.line + 1, caret.character + 1);
        if (node && this.view.selection[0] !== node) {
            this.view.reveal(node, { select: true, focus: false })
                .then(undefined, () => { /* the tree re-rendered in between; the next caret move retries */ });
        }
    }
}

async function revealSpan(uri: string, at: NonNullable<DerivationNode['at']>): Promise<void> {
    const range = new vscode.Range(at.startLine - 1, at.startCol - 1, at.endLine - 1, at.endCol - 1);
    await vscode.window.showTextDocument(vscode.Uri.parse(uri), { selection: range });
}
