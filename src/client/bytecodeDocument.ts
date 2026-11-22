// The bytecode view: a read-only document beside the source, re-asked from the server whenever
// an analysis of that source lands. A method name links to its declaration; the caret in the
// source scrolls the listing to its method. See docs/ARCHITECTURE.md "Bytecode view".
import * as path from 'path';
import * as vscode from 'vscode';

import { BytecodeResponse } from '../shared/tier';
import { BytecodeListing, bytecodeListing, methodAt } from './bytecodeView';

const SCHEME = 'microjava-bytecode';
const SHOW_COMMAND = 'microjava.showBytecode';

export class BytecodeDocuments
    implements vscode.TextDocumentContentProvider, vscode.DocumentLinkProvider, vscode.Disposable
{
    /** By bytecode URI; kept so a `pending` answer leaves the last listing up, and for links and caret follow. */
    private readonly listings = new Map<string, BytecodeListing>();
    /** The method each listing was last scrolled to, so the caret only scrolls it on entering another. */
    private readonly followed = new Map<string, string>();
    private readonly changed = new vscode.EventEmitter<vscode.Uri>();
    readonly onDidChange = this.changed.event;
    private readonly disposables: vscode.Disposable[];

    constructor(private readonly request: (uri: string) => Promise<BytecodeResponse>) {
        this.disposables = [
            this.changed,
            vscode.workspace.registerTextDocumentContentProvider(SCHEME, this),
            vscode.languages.registerDocumentLinkProvider({ scheme: SCHEME }, this),
            vscode.commands.registerCommand(SHOW_COMMAND, () => this.show()),
            vscode.window.onDidChangeTextEditorSelection((event) => this.follow(event.textEditor)),
            vscode.workspace.onDidCloseTextDocument((document) => {
                this.listings.delete(document.uri.toString());
                this.followed.delete(document.uri.toString());
            }),
        ];
    }

    /** An analysis of `uri` landed; re-ask if its bytecode is open. */
    analysed(uri: string): void {
        for (const document of vscode.workspace.textDocuments) {
            if (document.uri.scheme === SCHEME && document.uri.query === uri) {
                this.changed.fire(document.uri);
            }
        }
    }

    /** Re-asks for every open listing: the compiler changed. */
    refresh(): void {
        for (const document of vscode.workspace.textDocuments) {
            if (document.uri.scheme === SCHEME) {
                this.changed.fire(document.uri);
            }
        }
    }

    async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
        const key = uri.toString();
        let response: BytecodeResponse;
        try {
            response = await this.request(uri.query);
        } catch (error) {
            response = { unavailable: `The language server did not answer: ${error}` };
        }
        // Keep the last listing while the next analysis is on its way.
        const kept = 'pending' in response ? this.listings.get(key) : undefined;
        const listing = kept ?? bytecodeListing(path.basename(vscode.Uri.parse(uri.query).fsPath), response);
        this.listings.set(key, listing);
        return listing.text;
    }

    provideDocumentLinks(document: vscode.TextDocument): vscode.DocumentLink[] {
        const listing = this.listings.get(document.uri.toString());
        const source = vscode.Uri.parse(document.uri.query);
        return (listing?.methods ?? []).flatMap((method) =>
            method.at
                ? [
                      new vscode.DocumentLink(
                          new vscode.Range(method.header, 0, method.header, method.name.length),
                          // The `#L` fragment is how VS Code's opener takes a position (1-based).
                          source.with({ fragment: `L${method.at.line + 1},${method.at.character + 1}` }),
                      ),
                  ]
                : [],
        );
    }

    dispose(): void {
        this.disposables.forEach((disposable) => disposable.dispose());
    }

    private async show(): Promise<void> {
        const editor = vscode.window.activeTextEditor;
        if (editor?.document.languageId !== 'microjava') {
            void vscode.window.showInformationMessage('Open a MicroJava file to see its bytecode.');
            return;
        }
        const source = editor.document.uri;
        const uri = vscode.Uri.from({
            scheme: SCHEME,
            path: `/${path.basename(source.fsPath, '.mj')}.mjbc`,
            query: source.toString(),
        });
        const document = await vscode.workspace.openTextDocument(uri);
        await vscode.window.showTextDocument(document, {
            viewColumn: vscode.ViewColumn.Beside,
            preserveFocus: true,
            preview: false,
        });
        this.follow(editor);
    }

    /** Scrolls a visible listing to the method the source caret is in. */
    private follow(editor: vscode.TextEditor): void {
        if (editor.document.languageId !== 'microjava') {
            return;
        }
        const source = editor.document.uri.toString();
        const shown = vscode.window.visibleTextEditors.find(
            (candidate) => candidate.document.uri.scheme === SCHEME && candidate.document.uri.query === source,
        );
        const key = shown?.document.uri.toString();
        const listing = key ? this.listings.get(key) : undefined;
        const method = listing ? methodAt(listing, editor.selection.active.line) : undefined;
        if (!shown || !key || !method || this.followed.get(key) === method.name) {
            return;
        }
        this.followed.set(key, method.name);
        const block = new vscode.Range(method.header, 0, method.last, 0);
        shown.selection = new vscode.Selection(method.header, 0, method.header, method.name.length);
        shown.revealRange(block, vscode.TextEditorRevealType.AtTop);
    }
}
