// The acceptance protocol, automated where the extension API can see it.
//
// Runs against the *packaged* extension, not `out/`: the newest
// `microjava-support-*.vsix` in the repository root is installed into an
// isolated profile (`~/.mj-accept-ext`), so a packaging defect shows up here
// and the developer's own VS Code is never touched. One VS Code launch per
// workspace layout, because the layout is what the steps differ in.
//
//   npx @vscode/vsce package
//   node tools/acceptance/run.js [phase,phase...]      # C, main, J1a, J1b, S
//   ACCEPT_GREP='E - resolution' node tools/acceptance/run.js main
//
// Results land in tools/acceptance/results/results-<phase>.json, one entry per
// protocol step with the evidence gathered. Needs MicroJava.jar, the stub and
// the milestone rows - i.e. a tree that has run `npm test` once. Phase S also
// needs the gitignored course handout (`npm run build:skeleton`) and is
// skipped without it.
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.resolve(__dirname, '..', '..');
const {
  runTests,
  downloadAndUnzipVSCode,
  resolveCliArgsFromVSCodeExecutablePath
} = require(path.join(REPO, 'node_modules/@vscode/test-electron'));
const { execFileSync } = require('child_process');

const HERE = __dirname;
// Outside the repository on purpose: a watcher rooted in the repo would see
// the fixtures being copied, and the student's project is rarely inside ours.
const WS = path.join(os.tmpdir(), 'mj-accept-ws');
const EXT_DIR = path.join(os.homedir(), '.mj-accept-ext');
const FIX = path.join(REPO, 'test-fixtures');
const ROWS = path.join(REPO, 'mjlsp/milestones');
const JAR = path.join(REPO, 'MicroJava.jar');
const SKELETON = path.join(REPO, 'mjlsp/skeleton/out');
const SKELETON_STATES = ['week0', 'P-1', 'P-2', 'P-3', 'P-4', 'P-5'];
const hasSkeleton = () => SKELETON_STATES.every(s => fs.existsSync(path.join(SKELETON, s)));

function cp(from, to) { fs.cpSync(from, to, { recursive: true }); }

function requireArtefacts() {
  const missing = [JAR, ROWS, path.join(REPO, 'mjlsp/stub-compiler.jar'), path.join(REPO, 'mjlsp/stub/out')]
    .filter(p => !fs.existsSync(p));
  if (missing.length) {
    throw new Error(`missing build artefacts (run npm test once): ${missing.join(', ')}`);
  }
}

function newestVsix() {
  const found = fs.readdirSync(REPO)
    .filter(f => /^microjava-support-.*\.vsix$/.test(f))
    .map(f => path.join(REPO, f))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  if (!found.length) throw new Error('no .vsix in the repository root - run `npx @vscode/vsce package` first');
  return found[0];
}

function install(vscodeExecutablePath, vsix) {
  const [cli, ...args] = resolveCliArgsFromVSCodeExecutablePath(vscodeExecutablePath);
  fs.rmSync(EXT_DIR, { recursive: true, force: true });
  execFileSync(cli, [...args.filter(a => !a.startsWith('--extensions-dir')), '--extensions-dir', EXT_DIR,
    '--install-extension', vsix], { stdio: 'inherit' });
}

function setupWorkspaces() {
  fs.rmSync(WS, { recursive: true, force: true });
  // C: a student in week one - one file, no jar, nothing configured.
  fs.mkdirSync(path.join(WS, 'floor'), { recursive: true });
  cp(path.join(FIX, 'SemanticError.mj'), path.join(WS, 'floor/Floor.mj'));
  cp(path.join(FIX, 'test.mj'), path.join(WS, 'floor/test.mj'));

  // D-H: the fixtures plus the reference jar, as a handout project would carry it.
  cp(FIX, path.join(WS, 'main'));
  cp(JAR, path.join(WS, 'main/MicroJava.jar'));
  // test.mj calls none of the predeclared functions, which E6/E7 need.
  const test = fs.readFileSync(path.join(FIX, 'test.mj'), 'utf8');
  fs.writeFileSync(path.join(WS, 'main/Predeclared.mj'),
    test.replace("print('\\n');", "print('\\n');\n        print(chr(ord('a')));\n        print(len(arr2));"));

  // J: two student projects. J1a opens them as two workspace folders, J1b as one folder.
  for (const root of ['multi', 'single']) {
    for (const [name, row] of [['projA', 'parser'], ['projB', 'tab']]) {
      const proj = path.join(WS, root, name);
      cp(path.join(ROWS, row), path.join(proj, 'target/classes'));
      fs.writeFileSync(path.join(proj, 'pom.xml'), '<project/>');
      cp(path.join(FIX, 'Valid.mj'), path.join(proj, name + '.mj'));
      if (root === 'multi') cp(JAR, path.join(proj, 'MicroJava.jar'));
    }
    cp(path.join(FIX, 'Valid.mj'), path.join(WS, root, 'projB', 'Other.mj'));
  }
  cp(JAR, path.join(WS, 'single/MicroJava.jar'));
  fs.writeFileSync(path.join(WS, 'multi.code-workspace'), JSON.stringify({
    folders: [{ path: 'multi/projA' }, { path: 'multi/projB' }]
  }));

  // J3: a parser-row class directory whose Parser is the crashing stub, no sources yet.
  const projC = path.join(WS, 'single', 'projC');
  cp(path.join(ROWS, 'parser'), path.join(projC, 'target/classes'));
  cp(path.join(REPO, 'mjlsp/stub/out/ssw/mj/impl/Parser.class'), path.join(projC, 'target/classes/ssw/mj/impl/Parser.class'));
  fs.writeFileSync(path.join(projC, 'pom.xml'), '<project/>');
  cp(path.join(FIX, 'Crashes.mj'), path.join(projC, 'Crashes.mj'));

  // S: the course handout as a student has it, one project per week - an
  // IntelliJ project with no build file, javassist and gson in lib/, and no
  // MicroJava.jar anywhere. Each is its own workspace folder.
  if (hasSkeleton()) {
    for (const state of SKELETON_STATES) {
      const proj = path.join(WS, 'skeleton', state);
      fs.mkdirSync(path.join(proj, '.idea'), { recursive: true });
      cp(path.join(SKELETON, 'lib'), path.join(proj, 'lib'));
      cp(path.join(SKELETON, state), path.join(proj, 'out/production/MicroJava'));
      cp(path.join(FIX, 'Valid.mj'), path.join(proj, 'MicroJava Compiler/Valid.mj'));
      fs.writeFileSync(path.join(proj, 'MicroJava Compiler/TwoErrors.mj'),
        'program R\n  int a;\n{\n  void main()\n    int x;\n  {\n    x = 1 1;\n    x = 2;\n    x = 3;\n    x = 4 4;\n  }\n}\n');
    }
    fs.writeFileSync(path.join(WS, 'skeleton.code-workspace'), JSON.stringify({
      folders: SKELETON_STATES.map(state => ({ path: `skeleton/${state}` }))
    }));
  }
}

async function launch(vscodeExecutablePath, phase, workspace) {
  // Short and outside the repo: VS Code opens a unix socket under it, and a
  // socket path may not exceed ~104 bytes.
  const ud = path.join(os.homedir(), '.mj-accept-ud-' + phase);
  fs.rmSync(ud, { recursive: true, force: true });
  fs.mkdirSync(path.join(ud, 'User'), { recursive: true });
  // The status bar cannot be read by any API. The client trace can: every
  // microjava/tier notification is logged with its params, and the status
  // text is a pure function of those. The trace only turns on when the
  // channel's log level is Trace, hence `--log trace` below as well.
  fs.writeFileSync(path.join(ud, 'User/settings.json'), JSON.stringify({
    'microjavaLanguageServer.trace.server': 'verbose',
    'workbench.startupEditor': 'none',
    'security.workspace.trust.enabled': false
  }));
  try {
    await runTests({
      vscodeExecutablePath,
      extensionDevelopmentPath: path.join(HERE, 'dev'),
      extensionTestsPath: path.join(HERE, 'suite/index.js'),
      launchArgs: [workspace, '--extensions-dir', EXT_DIR, '--user-data-dir', ud, '--log', 'trace',
        '--skip-welcome', '--skip-release-notes'],
      extensionTestsEnv: {
        ACCEPT_PHASE: phase, ACCEPT_UD: ud, ACCEPT_WS: WS, ACCEPT_REPO: REPO,
        ACCEPT_OUT: path.join(HERE, 'results'), ACCEPT_GREP: process.env.ACCEPT_GREP || ''
      }
    });
  } catch (e) {
    console.log(`phase ${phase} reported failures: ${e.message || e}`);
  }
}

(async () => {
  requireArtefacts();
  const vscodeExecutablePath = await downloadAndUnzipVSCode({ cachePath: path.join(REPO, '.vscode-test') });
  install(vscodeExecutablePath, newestVsix());
  setupWorkspaces();
  fs.mkdirSync(path.join(HERE, 'results'), { recursive: true });
  const only = process.argv[2];
  const phases = [
    ['C', path.join(WS, 'floor')],
    ['main', path.join(WS, 'main')],
    ['J1a', path.join(WS, 'multi.code-workspace')],
    ['J1b', path.join(WS, 'single')],
    ...(hasSkeleton() ? [['S', path.join(WS, 'skeleton.code-workspace')]] : [])
  ];
  for (const [phase, ws] of phases) {
    if (only && !only.split(',').includes(phase)) continue;
    fs.rmSync(path.join(HERE, 'results', `results-${phase}.json`), { force: true });
    await launch(vscodeExecutablePath, phase, ws);
  }
  for (const f of fs.readdirSync(path.join(HERE, 'results')).sort()) {
    for (const r of JSON.parse(fs.readFileSync(path.join(HERE, 'results', f), 'utf8'))) {
      console.log(`${r.status === 'pass' ? 'PASS' : 'FAIL'}  ${r.id}${r.evidence.error ? '  ' + r.evidence.error.split('\n')[0] : ''}`);
      if (r.status !== 'pass') process.exitCode = 1;
    }
  }
})().catch(e => { console.error(e.message || e); process.exit(1); });
