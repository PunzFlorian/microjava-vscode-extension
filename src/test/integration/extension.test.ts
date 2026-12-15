import * as assert from 'assert';
import * as fs from 'fs';
import * as vscode from 'vscode';
import {
    adapterJarIsPresent,
    closeAllEditors,
    diagnosticsFrom,
    EXTENSION_ID,
    fixture,
    jarIsPresent,
    openFixture,
    revertActiveEditor,
    waitFor,
} from './helpers';

/**
 * These run inside a real VS Code extension host, so they exercise the parts the
 * unit tests cannot reach: activation, whether the language server actually
 * loads, the CodeLens, and the compile-and-run command end to end.
 */
suite('MicroJava extension', () => {
    suiteSetup(async () => {
        // Say so once, plainly, rather than letting every compiler-tier
        // expectation die on a 20-second timeout that reads like a broken adapter.
        // `pretest:integration` builds it; this catches the case where the suite
        // was started some other way.
        await openFixture('Valid.mj');
        assert.ok(
            adapterJarIsPresent(),
            'mjlsp/mjlsp.jar is missing, so the extension can only run the ANTLR tier.' + ' Run `npm run build:java`.',
        );
    });

    suiteTeardown(async () => {
        await closeAllEditors();
        for (const name of [
            'Valid.obj',
            'SemanticError.obj',
            'SyntaxError.obj',
            'prims.obj',
            'test.obj',
            'Loops.obj',
        ]) {
            fs.rmSync(fixture(name).fsPath, { force: true });
        }
    });

    test('activates on opening a .mj file', async () => {
        const ext = vscode.extensions.getExtension(EXTENSION_ID);
        assert.ok(ext, `extension ${EXTENSION_ID} not found`);

        // Not activated by this point: activationEvents is onLanguage:microjava, and
        // nothing has opened a .mj file yet.
        await openFixture('Valid.mj');
        await waitFor('extension activation', () => ext.isActive);
    });

    test('the status bar opens the milestone panel', async () => {
        // The status-bar item's command; `microjava.milestones.focus` exists only if the view was contributed.
        await vscode.commands.executeCommand('microjava.showMilestones');
    });

    test('the token view is contributed, and a row selects its token in the editor', async () => {
        // As above: `microjava.tokens.focus` exists only if the view was contributed.
        await vscode.commands.executeCommand('microjava.tokens.focus');
        const document = await openFixture('Valid.mj');
        await vscode.commands.executeCommand('microjava.revealToken', document.uri.toString(), {
            line: 1,
            col: 9,
            width: 5,
        });
        const selection = vscode.window.activeTextEditor?.selection;
        assert.deepStrictEqual(
            [selection?.start.line, selection?.start.character, selection?.end.character],
            [0, 8, 13],
        );
    });

    test('the derivation tree is contributed, and a node selects its whole span', async function () {
        // As above: `microjava.derivation.focus` exists only if the view was contributed.
        await vscode.commands.executeCommand('microjava.derivation.focus');
        // A node selects only once the tree is of the buffer's version (#56), which takes the compiler's analysis.
        if (!jarIsPresent()) {
            return this.skip();
        }
        const document = await openFixture('Valid.mj');
        const selection = await waitFor('the derivation tree of this version to select a span', async () => {
            await vscode.commands.executeCommand('microjava.revealDerivation', document.uri.toString(), {
                startLine: 1,
                startCol: 9,
                endLine: 2,
                endCol: 4,
            });
            const current = vscode.window.activeTextEditor?.selection;
            return current?.end.line === 1 ? current : undefined;
        });
        assert.deepStrictEqual(
            [selection?.start.line, selection?.start.character, selection?.end.line, selection?.end.character],
            [0, 8, 1, 3],
        );
    });

    test('the derivation tree opens as a graph beside the source', async () => {
        const document = await openFixture('Valid.mj');
        await vscode.commands.executeCommand('microjava.showDerivationGraph');
        const tab = await waitFor('the graph panel', () =>
            vscode.window.tabGroups.all
                .flatMap((group) => group.tabs)
                .find(
                    (candidate) =>
                        candidate.input instanceof vscode.TabInputWebview &&
                        candidate.input.viewType.endsWith('microjava.derivationGraph'),
                ),
        );
        // Beside, and without taking the focus from the source.
        assert.strictEqual(vscode.window.activeTextEditor?.document, document);
        assert.notStrictEqual(tab.group.viewColumn, vscode.window.activeTextEditor?.viewColumn);
    });

    test('the language server reports a syntax error, and says which tier found it', async function () {
        // Proves the server process came up (without its antlr4ts runtime it crashes on load).
        // Either tier may answer, so the source is asserted per case.
        const document = await openFixture('SyntaxError.mj');
        const compilerAvailable = jarIsPresent();
        const source = compilerAvailable ? 'microjava' : 'antlr';

        const diagnostics = await waitFor(`a syntax diagnostic from the ${source} tier`, () => {
            const found = diagnosticsFrom(document.uri, source);
            return found.length > 0 ? found : undefined;
        });

        if (!compilerAvailable) {
            // The fixture omits the semicolon after `x = 1` on line 6 (1-based), but
            // a recursive-descent parser only notices at the *next* token - the `}`
            // on line 7, index 6. Pinned deliberately: this tier blames the token it
            // tripped over, not the omission site.
            assert.strictEqual(diagnostics.length, 1);
            assert.strictEqual(diagnostics[0].range.start.line, 6);
            assert.strictEqual(diagnostics[0].message, "missing ';' at '}'");
            return;
        }

        // The compiler tier carries the `Errors.Message` enum name, which the ANTLR
        // tier has no equivalent of.
        assert.ok(
            diagnostics.some((diagnostic) => diagnostic.code === 'TOKEN_EXPECTED'),
            diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.message}`).join(', '),
        );
    });

    test('the ANTLR tier emits no diagnostics while a compiler is available', async function () {
        if (!jarIsPresent()) {
            return this.skip();
        }

        // The scoped hard rule. Two tiers reporting the same file means the older
        // grammar gets a vote on correctness, and the year it falls behind the
        // language spec is the year it starts flagging valid programs.
        const document = await openFixture('SyntaxError.mj');
        await waitFor('the compiler tier to answer', () => diagnosticsFrom(document.uri, 'microjava').length > 0);

        assert.deepStrictEqual(
            diagnosticsFrom(document.uri, 'antlr').map((d) => d.message),
            [],
            'the ANTLR tier spoke over the compiler',
        );
    });

    test('a valid file with a block comment produces no diagnostics from any tier', async () => {
        const document = await openFixture('Valid.mj');
        await waitFor('the language server to have analysed the document', () => {
            const ext = vscode.extensions.getExtension(EXTENSION_ID);
            return ext?.isActive === true;
        });

        // Long enough for the pull-diagnostics round trip *and* the compiler tier's
        // ~300 ms debounce plus a JVM start, so this is not asserting silence
        // before anyone had a chance to speak.
        await new Promise((resolve) => setTimeout(resolve, 4000));

        assert.deepStrictEqual(
            vscode.languages.getDiagnostics(document.uri).map((d) => `${d.source}: ${d.message}`),
            [],
            'block comments or a valid construct were flagged',
        );
    });

    test('offers a Run CodeLens on the canonical void main() form', async () => {
        const document = await openFixture('Valid.mj');

        let lenses: vscode.CodeLens[] | undefined;
        await waitFor('a CodeLens on void main()', async () => {
            lenses = await vscode.commands.executeCommand<vscode.CodeLens[]>(
                'vscode.executeCodeLensProvider',
                document.uri,
            );
            return lenses !== undefined && lenses.length > 0;
        });

        assert.ok(lenses && lenses.length > 0, 'no CodeLens on void main()');
        assert.strictEqual(lenses[0].command?.command, 'microjava.runFile');
        // The fixture writes `void main()` with the declarations and `{` on later
        // lines, which is the form the old regex missed.
        assert.strictEqual(lenses[0].range.start.line, 5);
    });

    test('provides an outline', async () => {
        const document = await openFixture('test.mj');

        let symbols: vscode.DocumentSymbol[] | undefined;
        await waitFor('document symbols', async () => {
            symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
                'vscode.executeDocumentSymbolProvider',
                document.uri,
            );
            return symbols !== undefined && symbols.length > 0;
        });

        assert.ok(symbols);
        const [inner] = symbols;
        assert.strictEqual(inner.name, 'Inner');
        assert.strictEqual(inner.kind, vscode.SymbolKind.Class);
        assert.deepStrictEqual(
            inner.children.map((c) => c.name),
            ['i', 'a', 'ch'],
        );

        const methods = symbols.filter((s) => s.kind === vscode.SymbolKind.Method);
        assert.deepStrictEqual(
            methods.map((m) => m.name),
            ['Func', 'Math', 'Structs', 'Call', 'main'],
        );
        // Method locals stay out; `arr` here is the global, not Math()'s local.
        assert.ok(!methods.some((m) => m.children.length > 0), 'locals leaked into the outline');
    });

    test('completion offers declared names and keywords', async () => {
        const document = await openFixture('Valid.mj');

        const list = await vscode.commands.executeCommand<vscode.CompletionList>(
            'vscode.executeCompletionItemProvider',
            document.uri,
            new vscode.Position(8, 4),
        );

        const labels = (list?.items ?? []).map((item) =>
            typeof item.label === 'string' ? item.label : item.label.label,
        );

        assert.ok(labels.includes('main'), 'method missing from completion');
        assert.ok(labels.includes('counter'), 'global missing from completion');
        assert.ok(labels.includes('MAX'), 'constant missing from completion');
        // `int x, y;` - the second name is the one the old collector dropped.
        assert.ok(labels.includes('y'), 'second name of a multi-name declaration missing');
        assert.ok(labels.includes('program'), 'keyword missing from completion');
    });

    test('a class completes bare while a method completes as a call', async () => {
        // MicroJava has no constructors, so `new Inner;` takes no argument list and
        // a completion that inserted `Inner()` produced text that never parses.
        const document = await openFixture('test.mj');

        const list = await vscode.commands.executeCommand<vscode.CompletionList>(
            'vscode.executeCompletionItemProvider',
            document.uri,
            new vscode.Position(66, 8),
        );

        const inserted = (item: vscode.CompletionItem): string => {
            const insert = item.insertText;
            if (insert === undefined) {
                return typeof item.label === 'string' ? item.label : item.label.label;
            }
            return typeof insert === 'string' ? insert : insert.value;
        };
        const find = (label: string) => {
            const item = (list?.items ?? []).find(
                (candidate) =>
                    (typeof candidate.label === 'string' ? candidate.label : candidate.label.label) === label,
            );
            assert.ok(item, `no completion offered for ${label}`);
            return item;
        };

        assert.ok(!inserted(find('Inner')).includes('('), 'a class must be inserted bare');
        assert.ok(inserted(find('Math')).includes('('), 'a method should still insert a call');
    });

    test('the bytecode opens beside the source, and main links back to its declaration', async function () {
        if (!jarIsPresent()) {
            return this.skip();
        }
        const source = await openFixture('Valid.mj');
        await vscode.commands.executeCommand('microjava.showBytecode');
        const listing = await waitFor(
            'the bytecode listing',
            () => {
                const shown = vscode.window.visibleTextEditors.find(
                    (editor) => editor.document.uri.scheme === 'microjava-bytecode',
                );
                return shown && /^main$/m.test(shown.document.getText()) ? shown.document : undefined;
            },
            20000,
        );
        assert.strictEqual(listing.languageId, 'microjava-bytecode');
        assert.match(listing.getText(), /^ {2}\d+: print$/m);

        const links = await vscode.commands.executeCommand<vscode.DocumentLink[]>(
            'vscode.executeLinkProvider',
            listing.uri,
        );
        const main = links.find((link) => listing.getText(link.range) === 'main');
        // `void main()` is on line 6 of Valid.mj, its name at column 8.
        assert.strictEqual(main?.target?.toString(), source.uri.with({ fragment: 'L6,8' }).toString());
    });

    test('the compiler tier reports a semantic error the grammar cannot see', async function () {
        if (!jarIsPresent()) {
            return this.skip();
        }

        // `undefinedVar not found` is a resolution error no grammar can produce; opening the file suffices.
        const document = await openFixture('SemanticError.mj');

        const diagnostics = await waitFor('a semantic diagnostic from the compiler tier', () => {
            const found = diagnosticsFrom(document.uri, 'microjava');
            return found.length > 0 ? found : undefined;
        });

        assert.strictEqual(diagnostics.length, 1);
        assert.strictEqual(diagnostics[0].code, 'NOT_FOUND');
        assert.match(diagnostics[0].message, /undefinedVar/);

        // The compiler says `-- line 6 col 21`, but column 21 is the semicolon:
        // it reports at the lookahead token, not the one the message names. The
        // identifier is at column 9 (1-based), and that is where the squiggle has
        // to be - so this asserts the underlined text, not the reported number.
        assert.strictEqual(diagnostics[0].range.start.line, 5);
        const line = document.lineAt(5).text;
        assert.strictEqual(
            line.slice(diagnostics[0].range.start.character, diagnostics[0].range.end.character),
            'undefinedVar',
        );
    });

    test('the compiler tier analyses the buffer, not the file on disk', async function () {
        if (!jarIsPresent()) {
            return this.skip();
        }

        // The distinction the run command cannot make: it saves first and compiles
        // a path. A student typing gets an answer about the text in front of them,
        // and this is the assertion that the two are not being confused.
        const document = await openFixture('Valid.mj');
        await waitFor(
            'the tier to settle on the compiler',
            () =>
                diagnosticsFrom(document.uri, 'microjava').length === 0 &&
                vscode.extensions.getExtension(EXTENSION_ID)?.isActive === true,
        );

        const edit = new vscode.WorkspaceEdit();
        // A name that resolves to nothing, inside main(), never written to disk.
        edit.insert(document.uri, new vscode.Position(8, 4), 'noSuchName = 1;\n');
        await vscode.workspace.applyEdit(edit);

        try {
            const diagnostics = await waitFor('the compiler to report the unsaved edit', () => {
                const found = diagnosticsFrom(document.uri, 'microjava').filter(
                    (diagnostic) => diagnostic.code === 'NOT_FOUND',
                );
                return found.length > 0 ? found : undefined;
            });
            assert.match(diagnostics[0].message, /noSuchName/);
            assert.strictEqual(document.isDirty, true, 'the fixture must not have been saved');
        } finally {
            // Never save the edit: the fixture has to stay as it is on disk.
            await revertActiveEditor();
        }
    });

    test('a semantic error fails the run and does not produce an .obj', async function () {
        if (!jarIsPresent()) {
            return this.skip();
        }

        const document = await openFixture('SemanticError.mj');
        const objPath = fixture('SemanticError.obj').fsPath;
        fs.rmSync(objPath, { force: true });

        await vscode.commands.executeCommand('microjava.runFile');

        // The diagnostic itself now comes from the language server, continuously,
        // rather than from this one compile - so what the run has to be judged on
        // is the guard: no `.obj`, and nothing run.
        await waitFor('a compiler diagnostic', () => diagnosticsFrom(document.uri, 'microjava').length > 0);
        assert.strictEqual(fs.existsSync(objPath), false, 'a failed compile must not leave an .obj behind to be run');
    });

    test('one error is underlined once, not once per producer', async function () {
        if (!jarIsPresent()) {
            return this.skip();
        }

        // With the tier live, Run must not publish the same errors a second time.
        const document = await openFixture('SemanticError.mj');
        await waitFor('a compiler diagnostic', () => diagnosticsFrom(document.uri, 'microjava').length > 0);

        await vscode.commands.executeCommand('microjava.runFile');
        await new Promise((resolve) => setTimeout(resolve, 1500));

        const messages = vscode.languages
            .getDiagnostics(document.uri)
            .filter((diagnostic) => /undefinedVar/.test(diagnostic.message));
        assert.strictEqual(messages.length, 1, messages.map((d) => `${d.source}: ${d.message}`).join(' | '));
    });

    test('a real course file compiles, runs and reports nothing', async function () {
        if (!jarIsPresent()) {
            return this.skip();
        }

        // prims.mj comes from the course and the reference compiler accepts it, so
        // the whole path - activation, syntax tier, compile, run - has to stay quiet
        // on it. The strongest single end-to-end assertion in this suite.
        const document = await openFixture('prims.mj');
        const objPath = fixture('prims.obj').fsPath;
        fs.rmSync(objPath, { force: true });

        await vscode.commands.executeCommand('microjava.runFile');
        await waitFor('the .obj to be written', () => fs.existsSync(objPath));

        assert.deepStrictEqual(
            vscode.languages.getDiagnostics(document.uri).map((d) => `${d.source}: ${d.message}`),
            [],
            'a valid course file was flagged by some tier',
        );
    });

    test('Stop Run ends a program that never finishes', async function () {
        if (!jarIsPresent()) {
            return this.skip();
        }

        await openFixture('Loops.mj');
        const objPath = fixture('Loops.obj').fsPath;
        fs.rmSync(objPath, { force: true });

        await vscode.commands.executeCommand('microjava.runFile');
        await waitFor('the .obj to be written', () => fs.existsSync(objPath));
        // Give the VM a moment to start the loop.
        await new Promise((resolve) => setTimeout(resolve, 1000));

        assert.strictEqual(
            await vscode.commands.executeCommand('microjava.stopRun'),
            true,
            'nothing was running to stop',
        );
        assert.strictEqual(
            await vscode.commands.executeCommand('microjava.stopRun'),
            false,
            'the run outlived Stop Run',
        );
    });

    test('a valid file compiles and writes an .obj', async function () {
        if (!jarIsPresent()) {
            return this.skip();
        }

        await openFixture('Valid.mj');
        const objPath = fixture('Valid.obj').fsPath;
        fs.rmSync(objPath, { force: true });

        await vscode.commands.executeCommand('microjava.runFile');

        await waitFor('the .obj to be written', () => fs.existsSync(objPath));
        assert.deepStrictEqual(
            diagnosticsFrom(fixture('Valid.mj'), 'microjava').map((d) => d.message),
            [],
            'a successful compile reported errors',
        );
    });
});
