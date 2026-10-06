import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { closeAllEditors, diagnosticsFrom, fixture, jarIsPresent, openFixture, waitFor } from './helpers';

const EXTENSION_ID = 'PunzFlorian.microjava-support';

/**
 * The two ends of the tier policy, in a real editor.
 *
 * `extension.test.ts` covers the compiler tier answering and the ANTLR tier
 * staying quiet behind it. What neither it nor the unit tests could reach is
 * the *switching*: that changing `microjava.compilerPath` re-points a running
 * server at a different compiler, and that a compiler which never answers is
 * eventually given up on and the ANTLR tier resumes. The second one had no way
 * in at all - `compilerJarCandidates` falls back to the extension directory,
 * which has the reference jar, so a bogus path still resolves to a working
 * compiler.
 *
 * `mjlsp/stub-compiler.jar` is that way in: a real compiler by every check the
 * probe makes, which spins forever on a program containing the identifier
 * `hang` and reports `MAIN_NOT_FOUND` on everything else. Both properties are
 * used below - the first to hang it, the second as a fingerprint that says
 * which compiler answered.
 */
function stubCompiler(): string | undefined {
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  if (!extension) {
    return undefined;
  }
  const stub = path.join(extension.extensionPath, 'mjlsp', 'stub-compiler.jar');
  return fs.existsSync(stub) ? stub : undefined;
}

/** Points the setting at a compiler, or clears it. Global, so nothing is written into the fixtures. */
async function useCompiler(compilerPath: string | undefined): Promise<void> {
  await vscode.workspace
    .getConfiguration('microjava')
    .update('compilerPath', compilerPath, vscode.ConfigurationTarget.Global);
}

suite('switching tiers', () => {

  const stub = stubCompiler();

  suiteSetup(function () {
    // The stub is cut from MicroJava.jar, so it needs both that and a build.
    if (!stub || !jarIsPresent(EXTENSION_ID)) {
      this.skip();
    }
  });

  suiteTeardown(async () => {
    await useCompiler(undefined);
    await closeAllEditors();
  });

  /**
   * A student rebuilds their compiler somewhere else and points the setting at
   * it; the editor is supposed to follow without being restarted. Nothing
   * tested that, because until now every configured path resolved to the same
   * reference jar and a switch was indistinguishable from no switch.
   */
  test('a change of setting re-points a running server at a different compiler', async function () {
    this.timeout(60000);

    const document = await openFixture('Valid.mj');
    await useCompiler(undefined);
    await waitFor(
      'the reference compiler to accept the file',
      () => diagnosticsFrom(document.uri, 'microjava').length === 0
    );

    await useCompiler(stub);

    // `MAIN_NOT_FOUND` on a file with a `main` is the stub's fingerprint: the
    // reference compiler never says it here, so only the new compiler can be
    // answering.
    const fromStub = await waitFor(
      'the stub compiler to answer instead',
      () => {
        const found = diagnosticsFrom(document.uri, 'microjava');
        return found.length > 0 ? found : undefined;
      }
    );
    assert.deepStrictEqual(fromStub.map(diagnostic => diagnostic.code), ['MAIN_NOT_FOUND']);

    await useCompiler(undefined);
    await waitFor(
      'the reference compiler to take over again',
      () => diagnosticsFrom(document.uri, 'microjava').length === 0
    );
  });

  /**
   * The lab-machine escape hatches: `microjava.javaPath` reaches the adapter's
   * JVM, and a restart - which a changed `javaPath` and *Reload Compiler* both
   * are - brings the compiler tier back up on a fresh server.
   *
   * A `java` that does not exist is the visible way in: the adapter cannot
   * start, so the syntax error has to come from the ANTLR tier instead. The
   * diagnostic's source says which tier answered, so each step waits for a
   * positive sign rather than for diagnostics to merely disappear - a restart
   * clears them on its own.
   */
  test('javaPath reaches the adapter, and Reload Compiler brings the tier back', async function () {
    this.timeout(90000);

    await useCompiler(undefined);
    const document = await openFixture('SyntaxError.mj');
    const from = (source: string) => () => diagnosticsFrom(document.uri, source).length > 0;
    await waitFor('the compiler tier to report the syntax error', from('microjava'));

    const settings = vscode.workspace.getConfiguration('microjava');
    try {
      await settings.update('javaPath', path.join(os.tmpdir(), 'no-such-java'), vscode.ConfigurationTarget.Global);
      await waitFor('the ANTLR tier to answer when java cannot start', from('antlr'));
      assert.deepStrictEqual(diagnosticsFrom(document.uri, 'microjava'), []);
    } finally {
      await settings.update('javaPath', undefined, vscode.ConfigurationTarget.Global);
    }
    await waitFor('the compiler tier to answer again on the real java', from('microjava'));

    await vscode.commands.executeCommand('microjava.reloadCompiler');
    await waitFor('the compiler tier to answer after a reload', from('microjava'));
    assert.deepStrictEqual(diagnosticsFrom(document.uri, 'antlr'), []);
  });

  /**
   * M6, where the student actually meets it.
   *
   * The unit tests render a crash from a recorded analysis and the JVM tests
   * render one from a live adapter, but neither goes through the *editor*: the
   * pull-diagnostics round trip, the LSP conversion, and the Problems panel.
   * This is also the only place that shows a crash reaches the student at all
   * rather than being swallowed by the tier as a failed analysis, which is
   * exactly what happened before M6.
   *
   * No link is asserted, and cannot be: the stub is a jar, and a jar has no
   * sources beside it on purpose. The resolution is measured against a real
   * checkout in `jvm/crash.test.ts`.
   */
  test('a compiler that throws reports it as a diagnostic on the .mj line', async function () {
    this.timeout(60000);

    await useCompiler(stub);
    const document = await openFixture('Crashes.mj');

    const crash = await waitFor(
      'the crash to be reported as a diagnostic',
      () => diagnosticsFrom(document.uri, 'microjava')
        .find(diagnostic => diagnostic.code === 'compiler-crash')
    );

    // The rule the stub throws from, the Java line it threw at, and the line
    // of the student's own file it was reading - the three things the status
    // bar could never say.
    assert.match(
      crash.message.split('\n')[0],
      /^NullPointerException at Parser\.java:\d+ while parsing Statement \(Crashes\.mj:7\)$/,
      crash.message
    );
    assert.strictEqual(crash.range.start.line, 6, 'the crash is on the statement that caused it');

    // A crash is not a broken compiler, so the tier must not have fallen back -
    // the ANTLR tier reporting here would mean the compiler was ruled out.
    assert.deepStrictEqual(
      diagnosticsFrom(document.uri, 'antlr'),
      [],
      'the tier fell back to ANTLR on a single crash'
    );
  });

  /**
   * The fallback nobody had ever seen happen. A parser stuck in a loop is
   * killed on the hard deadline and replaced, and the same source hangs the
   * replacement - so this walks the supervisor through its whole restart
   * budget, one dead JVM at a time, until it gives up and the tier drops back
   * to reporting syntax only.
   *
   * Slow by construction: four hard deadlines at five seconds each, plus a JVM
   * start for every one of them.
   */
  test('a compiler that never answers is given up on, and syntax errors come back', async function () {
    this.timeout(180000);

    await useCompiler(stub);
    const document = await openFixture('Hangs.mj');

    // While a compiler is merely slow it is still *available*, and the scoped
    // hard rule keeps the ANTLR tier silent behind it. This is the state the
    // fallback has to escape from.
    assert.deepStrictEqual(
      diagnosticsFrom(document.uri, 'antlr'),
      [],
      'the ANTLR tier reported before the compiler had been given up on'
    );

    const recovered = await waitFor(
      'the ANTLR tier to take over from the hung compiler',
      () => {
        const found = diagnosticsFrom(document.uri, 'antlr');
        return found.length > 0 ? found : undefined;
      },
      170000
    );

    // The file is missing a `;`, which is the one thing both tiers can see -
    // so its reappearance is the fallback, not a leftover.
    assert.ok(
      recovered.some(diagnostic => /;/.test(diagnostic.message)),
      `expected the missing semicolon, got: ${recovered.map(d => d.message).join(', ')}`
    );
    assert.deepStrictEqual(
      diagnosticsFrom(document.uri, 'microjava'),
      [],
      'the hung compiler is still publishing'
    );
  });
});

/**
 * The milestone rows, where the student can actually see them.
 *
 * `capabilities.test.ts` pins the model and `jvm/milestones.test.ts` pins the
 * probe over real class directories. Neither can reach the consequence: that
 * pointing the setting at a compiler which has not got as far as a parser
 * hands the file back to the grammar instead of failing an analysis once per
 * keystroke. `mjlsp/milestones/` is built by `npm run build:milestones` and,
 * being cut from the gitignored jar, is absent on a fresh clone - so this
 * suite skips rather than fails, the same contract as the stub above.
 */
function milestoneRow(row: string): string | undefined {
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  if (!extension) {
    return undefined;
  }
  const dir = path.join(extension.extensionPath, 'mjlsp', 'milestones', row);
  return fs.existsSync(dir) ? dir : undefined;
}

suite('milestone rows in the editor', () => {

  const scannerOnly = milestoneRow('scanner');

  suiteSetup(function () {
    if (!scannerOnly || !jarIsPresent(EXTENSION_ID)) {
      this.skip();
    }
  });

  suiteTeardown(async () => {
    await useCompiler(undefined);
    await closeAllEditors();
  });

  test('a compiler with no parser yet gives the file back to the grammar', async function () {
    this.timeout(60000);

    const document = await openFixture('SyntaxError.mj');
    await useCompiler(scannerOnly);

    // A student at the Scanner row still gets their syntax errors - from the
    // grammar, and labelled as such. What they must not get is a compiler
    // tier that stays selected and fails every analysis: `Pipeline.analyze`
    // constructs a parser, and there is not one to construct.
    const reported = await waitFor(
      'the ANTLR tier to answer for a compiler without a parser',
      () => {
        const found = diagnosticsFrom(document.uri, 'antlr');
        return found.length > 0 ? found : undefined;
      },
      40000
    );

    assert.ok(
      reported.some(diagnostic => /;/.test(diagnostic.message)),
      `expected the missing semicolon, got: ${reported.map(d => d.message).join(', ')}`
    );
    assert.deepStrictEqual(
      diagnosticsFrom(document.uri, 'microjava'),
      [],
      'a compiler that cannot be run should not be reporting'
    );
  });

  test('a compiler with a parser but no Tab still analyses, because the errors are its own', async function () {
    this.timeout(60000);
    const tabless = milestoneRow('parser');
    if (!tabless) {
      this.skip();
      return;
    }

    const document = await openFixture('SyntaxError.mj');
    await useCompiler(tabless);

    // The other half of the row policy, and the one that is easy to get
    // wrong: `+ Parser` is a *degraded* row, not a refused one. Their scanner
    // and their parser produced this error, so it is theirs to show. What the
    // row withholds is resolution - goto-definition and the rest - which the
    // reference Tab behind them would otherwise answer.
    const reported = await waitFor(
      'the compiler tier to answer from a Tab-less compiler',
      () => {
        const found = diagnosticsFrom(document.uri, 'microjava');
        return found.length > 0 ? found : undefined;
      },
      40000
    );

    assert.ok(
      reported.some(diagnostic => /;/.test(diagnostic.message)),
      `expected the missing semicolon, got: ${reported.map(d => d.message).join(', ')}`
    );
  });
});

/**
 * Recompile detection, where the student actually does it.
 *
 * Every other suite changes compilers by changing the *setting*, which is the
 * thing a student almost never does: they press build. Two questions only a
 * real editor can answer live here - whether a watcher rooted outside the
 * workspace folder reports anything at all, and whether the rule-out that
 * `scanner` earns is lifted by a rebuild rather than sticking until the
 * setting is touched.
 */
suite('a rebuilt compiler in the editor', () => {

  const scannerOnly = milestoneRow('scanner');
  const withParser = milestoneRow('parser');
  let workspace: string | undefined;

  suiteSetup(function () {
    if (!scannerOnly || !withParser || !jarIsPresent(EXTENSION_ID)) {
      this.skip();
    }
  });

  teardown(() => {
    if (workspace) {
      fs.rmSync(workspace, { recursive: true, force: true });
      workspace = undefined;
    }
  });

  suiteTeardown(async () => {
    await useCompiler(undefined);
    await closeAllEditors();
  });

  test('writing the parser they were missing brings the compiler tier back', async function () {
    this.timeout(120000);

    // A copy, because the student's build output is what changes and the
    // fixtures are shared with every other suite. Deliberately outside the
    // workspace folder: a student's Maven project usually is, and a watcher
    // that only works inside one would be useless here.
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'mj-student-'));
    const classes = path.join(workspace, 'classes');
    fs.cpSync(scannerOnly!, classes, { recursive: true });

    const document = await openFixture('SyntaxError.mj');
    await useCompiler(classes);

    // The Scanner row: no parser to construct, so the grammar answers.
    await waitFor(
      'the ANTLR tier to answer for a compiler without a parser',
      () => diagnosticsFrom(document.uri, 'antlr').length > 0 || undefined,
      40000
    );

    // The rebuild. No setting is touched from here on - which is the whole
    // point, because until M4 nothing else lifted the rule-out.
    for (const entry of fs.readdirSync(path.join(withParser!, 'ssw', 'mj', 'impl'))) {
      fs.copyFileSync(
        path.join(withParser!, 'ssw', 'mj', 'impl', entry),
        path.join(classes, 'ssw', 'mj', 'impl', entry)
      );
    }

    const reported = await waitFor(
      'the rebuilt compiler to be noticed and to answer',
      () => {
        const found = diagnosticsFrom(document.uri, 'microjava');
        return found.length > 0 ? found : undefined;
      },
      60000
    );

    assert.ok(
      reported.some(diagnostic => /;/.test(diagnostic.message)),
      `expected the missing semicolon from their own parser, got: ${reported.map(d => d.message).join(', ')}`
    );
    assert.deepStrictEqual(
      diagnosticsFrom(document.uri, 'antlr'),
      [],
      'and the grammar stands down again once their compiler can answer'
    );
  });
});

/**
 * The Run button, against a compiler that is a directory rather than a jar.
 *
 * `java -jar` takes exactly one jar, and since M2 the configured compiler can
 * be a *classpath* - the student's `target/classes` with the reference jar
 * behind it. The run command kept using `-jar`, so it failed with `Unable to
 * access jarfile classes:/…/MicroJava.jar` for exactly the students the
 * multi-entry classpath was built for, while every existing run test pointed
 * at a lone jar and passed.
 */
suite('running a student`s own compiler', () => {

  const fullRow = milestoneRow('code');

  suiteSetup(function () {
    if (!fullRow || !jarIsPresent(EXTENSION_ID)) {
      this.skip();
    }
  });

  suiteTeardown(async () => {
    await useCompiler(undefined);
    await closeAllEditors();
  });

  test('a class directory compiles and writes an .obj', async function () {
    this.timeout(60000);

    await useCompiler(fullRow);
    await openFixture('Valid.mj');
    const objPath = fixture('Valid.obj').fsPath;
    fs.rmSync(objPath, { force: true });

    await vscode.commands.executeCommand('microjava.runFile');

    await waitFor('the .obj to be written by the student`s own compiler', () => fs.existsSync(objPath));
    assert.deepStrictEqual(
      diagnosticsFrom(fixture('Valid.mj'), 'microjava').map(diagnostic => diagnostic.message),
      [],
      'a successful compile reported errors'
    );
  });
});

/**
 * Goto-definition and references, where the shadowing actually bites.
 *
 * `useResolution.test.ts` pins the resolution and `resolution.test.ts` pins
 * the LSP positions, both off recorded goldens. Neither can reach the two
 * things only a real editor answers: whether `definitionProvider` was
 * actually registered and reached the client at all, and whether the row gate
 * withholds it below `tab` - which is a runtime check against a row that does
 * not exist yet at `onInitialize`, so a static capability cannot express it.
 *
 * The two halves are one test on purpose. An empty answer at the `parser` row
 * is only evidence if the *same* caret in the *same* document answers once
 * the row moves; measured separately, "withheld" and "not ready yet" look
 * identical.
 */
suite('goto-definition in the editor', () => {

  const withParser = milestoneRow('parser');
  const withTab = milestoneRow('tab');

  suiteSetup(function () {
    if (!withParser || !withTab || !jarIsPresent(EXTENSION_ID)) {
      this.skip();
    }
  });

  suiteTeardown(async () => {
    await useCompiler(undefined);
    await closeAllEditors();
  });

  test('the `tab` row resolves a shadowed name, and the `parser` row withholds it', async function () {
    this.timeout(90000);

    // `test.mj` declares a global `int[] arr` at line 10 and a local
    // `Inner[] arr` at line 22 inside `Math`. The caret is on the use at
    // 24:9, which binds to the local - landing on line 10 is the failure the
    // whole path was measured to avoid.
    const document = await openFixture('test.mj');
    const caret = new vscode.Position(23, 8);
    const definitions = async () =>
      (await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeDefinitionProvider',
        document.uri,
        caret
      )) ?? [];

    await useCompiler(withParser);

    // Not "wait a while and hope". A `+ Parser` compiler still analyses -
    // its own errors are its own to report - so a compiler diagnostic on a
    // broken file is proof the tier is up and answering at this row, which
    // is what makes the empty result below mean *withheld*.
    const broken = await openFixture('SyntaxError.mj');
    await waitFor(
      'the compiler tier to be answering at the `parser` row',
      () => {
        const found = diagnosticsFrom(broken.uri, 'microjava');
        return found.length > 0 ? found : undefined;
      },
      60000
    );

    assert.deepStrictEqual(
      await definitions(),
      [],
      'the `parser` row answered goto-definition off a reference Tab that is not the student`s'
    );

    await useCompiler(withTab);

    // Back to `test.mj`, and not just for tidiness. Goto-definition answers
    // from the analysis the *diagnostics* pull produced, and VS Code pulls
    // for the editor the student is looking at - so leaving `SyntaxError.mj`
    // in front means `test.mj` is never re-analysed after the row moved and
    // the caret has nothing to resolve against. See `analysisFor`.
    await openFixture('test.mj');

    const found = await waitFor(
      'goto-definition to answer once the compiler has a Tab',
      async () => {
        const locations = await definitions();
        return locations.length > 0 ? locations : undefined;
      },
      60000
    );

    assert.strictEqual(found.length, 1, `expected one declaration, got ${found.length}`);
    assert.strictEqual(
      found[0].range.start.line,
      21,
      `jumped to line ${found[0].range.start.line + 1}; the local arr is declared on line 22`
    );
    assert.strictEqual(found[0].range.start.character, 16);

    // Hover and rename ride the same gate and the same analysis, so what is
    // left to check is only that both providers were registered and reached
    // the client - which is exactly the half no unit test can see.
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
      'vscode.executeHoverProvider',
      document.uri,
      caret
    );
    assert.ok(
      hovers.some(hover =>
        hover.contents.some(part =>
          (typeof part === 'string' ? part : part.value).includes('Inner[] arr')
        )
      ),
      'the hover did not name the local declaration'
    );

    // Returns the edit rather than applying it, so `test.mj` is left alone -
    // every other suite reads it.
    const edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>(
      'vscode.executeDocumentRenameProvider',
      document.uri,
      caret,
      'items'
    );
    assert.strictEqual(
      edit.get(document.uri).length,
      5,
      'a rename must rewrite the declaration and all four uses, or it leaves one behind'
    );
  });
});
