import * as assert from 'assert';
import * as fs from 'fs';
import * as vscode from 'vscode';
import {
  closeAllEditors,
  diagnosticsFrom,
  fixture,
  jarIsPresent,
  openFixture,
  revertActiveEditor,
  waitFor
} from './helpers';

const EXTENSION_ID = 'PunzFlorian.microjava-support';

/**
 * These run inside a real VS Code extension host, so they exercise the parts the
 * unit tests cannot reach: activation, whether the language server actually
 * loads, the CodeLens, and the compile-and-run command end to end.
 */
suite('MicroJava extension', () => {

  suiteTeardown(async () => {
    await closeAllEditors();
    for (const name of ['Valid.obj', 'SemanticError.obj', 'SyntaxError.obj', 'prims.obj', 'test.obj']) {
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

  test('the language server reports syntax errors', async () => {
    // This is the test that proves the server process actually came up: without
    // its antlr4ts runtime it crashes on load, highlighting still works, and no
    // diagnostic ever arrives.
    const document = await openFixture('SyntaxError.mj');

    const diagnostics = await waitFor(
      'a syntax diagnostic from the language server',
      () => {
        const found = diagnosticsFrom(document.uri, 'antlr');
        return found.length > 0 ? found : undefined;
      }
    );

    // The fixture omits the semicolon after `x = 1` on line 6 (1-based), but a
    // recursive-descent parser only notices at the *next* token - the `}` on
    // line 7, index 6. Pinned deliberately: it documents that this tier blames
    // the token it tripped over, not the omission site. The compiler tier
    // reports the same class of error more precisely.
    assert.strictEqual(diagnostics.length, 1);
    assert.strictEqual(diagnostics[0].range.start.line, 6);
    assert.strictEqual(diagnostics[0].message, "missing ';' at '}'");
  });

  test('a valid file with a block comment produces no syntax errors', async () => {
    const document = await openFixture('Valid.mj');
    await waitFor('the language server to have analysed the document', () => {
      const ext = vscode.extensions.getExtension(EXTENSION_ID);
      return ext?.isActive === true;
    });

    // Give the pull-diagnostics round trip a chance to report something wrong
    // before asserting that it does not.
    await new Promise(resolve => setTimeout(resolve, 1500));

    assert.deepStrictEqual(
      diagnosticsFrom(document.uri, 'antlr').map(d => d.message),
      [],
      'block comments or a valid construct were flagged'
    );
  });

  test('offers a Run CodeLens on the canonical void main() form', async () => {
    const document = await openFixture('Valid.mj');

    let lenses: vscode.CodeLens[] | undefined;
    await waitFor('a CodeLens on void main()', async () => {
      lenses = await vscode.commands.executeCommand<vscode.CodeLens[]>(
        'vscode.executeCodeLensProvider',
        document.uri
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
        document.uri
      );
      return symbols !== undefined && symbols.length > 0;
    });

    assert.ok(symbols);
    const [inner] = symbols;
    assert.strictEqual(inner.name, 'Inner');
    assert.strictEqual(inner.kind, vscode.SymbolKind.Class);
    assert.deepStrictEqual(inner.children.map(c => c.name), ['i', 'a', 'ch']);

    const methods = symbols.filter(s => s.kind === vscode.SymbolKind.Method);
    assert.deepStrictEqual(
      methods.map(m => m.name),
      ['Func', 'Math', 'Structs', 'Call', 'main']
    );
    // Method locals stay out; `arr` here is the global, not Math()'s local.
    assert.ok(!methods.some(m => m.children.length > 0), 'locals leaked into the outline');
  });

  test('completion offers declared names and keywords', async () => {
    const document = await openFixture('Valid.mj');

    const list = await vscode.commands.executeCommand<vscode.CompletionList>(
      'vscode.executeCompletionItemProvider',
      document.uri,
      new vscode.Position(8, 4)
    );

    const labels = (list?.items ?? []).map(item =>
      typeof item.label === 'string' ? item.label : item.label.label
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
      new vscode.Position(66, 8)
    );

    const inserted = (item: vscode.CompletionItem): string => {
      const insert = item.insertText;
      if (insert === undefined) {
        return typeof item.label === 'string' ? item.label : item.label.label;
      }
      return typeof insert === 'string' ? insert : insert.value;
    };
    const find = (label: string) => {
      const item = (list?.items ?? []).find(candidate =>
        (typeof candidate.label === 'string' ? candidate.label : candidate.label.label) === label
      );
      assert.ok(item, `no completion offered for ${label}`);
      return item;
    };

    assert.ok(!inserted(find('Inner')).includes('('), 'a class must be inserted bare');
    assert.ok(inserted(find('Math')).includes('('), 'a method should still insert a call');
  });

  test('a semantic error fails the run and does not produce an .obj', async function () {
    if (!jarIsPresent(EXTENSION_ID)) {
      return this.skip();
    }

    const document = await openFixture('SemanticError.mj');
    const objPath = fixture('SemanticError.obj').fsPath;
    fs.rmSync(objPath, { force: true });

    await vscode.commands.executeCommand('microjava.runFile');

    const diagnostics = await waitFor(
      'a compiler diagnostic',
      () => {
        const found = diagnosticsFrom(document.uri, 'microjava');
        return found.length > 0 ? found : undefined;
      }
    );

    assert.match(diagnostics[0].message, /undefinedVar/);
    // `-- line 6 col 21` in the compiler's 1-based coordinates.
    assert.strictEqual(diagnostics[0].range.start.line, 5);

    assert.strictEqual(
      fs.existsSync(objPath),
      false,
      'a failed compile must not leave an .obj behind to be run'
    );
  });

  test('editing clears the compiler diagnostics', async function () {
    if (!jarIsPresent(EXTENSION_ID)) {
      return this.skip();
    }

    const document = await openFixture('SemanticError.mj');

    await vscode.commands.executeCommand('microjava.runFile');
    await waitFor('a compiler diagnostic', () =>
      diagnosticsFrom(document.uri, 'microjava').length > 0
    );

    const edit = new vscode.WorkspaceEdit();
    edit.insert(document.uri, new vscode.Position(0, 0), '\n');
    await vscode.workspace.applyEdit(edit);

    await waitFor('the compiler diagnostics to be cleared', () =>
      diagnosticsFrom(document.uri, 'microjava').length === 0
    );

    // Never save the edit: the fixture has to stay as it is on disk.
    await revertActiveEditor();
  });

  test('a real course file compiles, runs and reports nothing', async function () {
    if (!jarIsPresent(EXTENSION_ID)) {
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
      vscode.languages.getDiagnostics(document.uri).map(d => `${d.source}: ${d.message}`),
      [],
      'a valid course file was flagged by some tier'
    );
  });

  test('a valid file compiles and writes an .obj', async function () {
    if (!jarIsPresent(EXTENSION_ID)) {
      return this.skip();
    }

    await openFixture('Valid.mj');
    const objPath = fixture('Valid.obj').fsPath;
    fs.rmSync(objPath, { force: true });

    await vscode.commands.executeCommand('microjava.runFile');

    await waitFor('the .obj to be written', () => fs.existsSync(objPath));
    assert.deepStrictEqual(
      diagnosticsFrom(fixture('Valid.mj'), 'microjava').map(d => d.message),
      [],
      'a successful compile reported errors'
    );
  });
});
