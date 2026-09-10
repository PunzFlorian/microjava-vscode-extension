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
