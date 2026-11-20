// The token view: asks the server for the active file's tokens while the view is visible,
// jumps to a token on click, and selects the token under the caret. See docs/ARCHITECTURE.md "Token view".
import * as vscode from 'vscode';

import { TokensResponse } from '../shared/tier';
import { TokenNode, tokenIndexAt, tokenView } from './tokenView';

/** As the compiler tier's debounce: skip a burst of keystrokes, still feel live. */
const DEBOUNCE_MS = 300;

const REVEAL_COMMAND = 'microjava.revealToken';

export class TokenTree implements vscode.TreeDataProvider<TokenNode>, vscode.Disposable {
    private nodes: TokenNode[] = [];
    /** The document the rows belong to. */
    private shownUri: string | undefined;
    /** Bumped per request; an answer for an older one is dropped. */
    private latest = 0;
    private timer: NodeJS.Timeout | undefined;
    private readonly changed = new vscode.EventEmitter<void>();
    readonly onDidChangeTreeData = this.changed.event;
    private readonly view: vscode.TreeView<TokenNode>;
    private readonly disposables: vscode.Disposable[];

    constructor(private readonly request: (uri: string) => Promise<TokensResponse>) {
        this.view = vscode.window.createTreeView('microjava.tokens', { treeDataProvider: this });
        this.disposables = [
            this.view,
            this.changed,
            this.view.onDidChangeVisibility(() => this.refresh()),
            vscode.window.onDidChangeActiveTextEditor(() => this.refresh()),
            vscode.workspace.onDidChangeTextDocument((event) => {
                if (event.document === vscode.window.activeTextEditor?.document) {
                    this.refreshSoon();
                }
            }),
            vscode.window.onDidChangeTextEditorSelection((event) => this.follow(event.textEditor)),
            vscode.commands.registerCommand(REVEAL_COMMAND, revealToken),
        ];
    }

    /** Re-asks for the active file's tokens; a no-op while the view is hidden. */
    refresh(): void {
        clearTimeout(this.timer);
        this.timer = undefined;
        if (!this.view.visible) {
            return;
        }
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            return; // focus moved to a panel or this view; keep showing the last file
        }
        if (editor.document.languageId !== 'microjava') {
            this.show(undefined, tokenView({ unavailable: 'Open a MicroJava file to see its tokens.' }));
            return;
        }
        const document = editor.document;
        const uri = document.uri.toString();
        const asked = ++this.latest;
        this.request(uri).then(
            (response) => {
                // A newer request is out, or the buffer moved on: the next answer replaces this one.
                if (asked !== this.latest || ('version' in response && response.version !== document.version)) {
                    return;
                }
                this.show(uri, tokenView(response));
                this.follow(editor);
            },
            (error: unknown) => {
                if (asked === this.latest) {
                    this.show(uri, tokenView({ unavailable: `The language server did not answer: ${error}` }));
                }
            },
        );
    }

    getChildren(): TokenNode[] {
        return this.nodes;
    }

    /** Flat list; needed by `reveal`. */
    getParent(): undefined {
        return undefined;
    }

    getTreeItem(node: TokenNode): vscode.TreeItem {
        const item = new vscode.TreeItem(node.label);
        item.description = node.description;
        item.tooltip = node.tooltip;
        item.iconPath = new vscode.ThemeIcon(node.icon);
        if (node.at && this.shownUri) {
            // A command, not a selection listener: `follow` selects rows too, and must not jump the editor back.
            item.command = { title: 'Go to token', command: REVEAL_COMMAND, arguments: [this.shownUri, node.at] };
        }
        return item;
    }

    dispose(): void {
        clearTimeout(this.timer);
        this.disposables.forEach((disposable) => disposable.dispose());
    }

    private refreshSoon(): void {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.refresh(), DEBOUNCE_MS);
    }

    private show(uri: string | undefined, nodes: TokenNode[]): void {
        this.shownUri = uri;
        this.nodes = nodes;
        this.changed.fire();
    }

    /** Selects the token under the caret. Off by the edits since the last answer until the next one lands. */
    private follow(editor: vscode.TextEditor): void {
        if (!this.view.visible || editor.document.uri.toString() !== this.shownUri) {
            return;
        }
        const caret = editor.selection.active;
        const index = tokenIndexAt(this.nodes, caret.line + 1, caret.character + 1);
        if (index >= 0 && this.view.selection[0] !== this.nodes[index]) {
            this.view.reveal(this.nodes[index], { select: true, focus: false }).then(undefined, () => {
                /* the tree re-rendered in between; the next caret move retries */
            });
        }
    }
}

async function revealToken(uri: string, at: NonNullable<TokenNode['at']>): Promise<void> {
    const start = new vscode.Position(at.line - 1, at.col - 1);
    const range = new vscode.Range(start, start.translate(0, at.width));
    await vscode.window.showTextDocument(vscode.Uri.parse(uri), { selection: range });
}
