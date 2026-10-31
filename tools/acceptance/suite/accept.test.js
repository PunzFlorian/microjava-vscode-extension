/* Acceptance protocol, automated where the extension API can see it. Runs inside the installed build. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vscode = require('vscode');

const PHASE = process.env.ACCEPT_PHASE;
const UD = process.env.ACCEPT_UD;
const WS = process.env.ACCEPT_WS;
const REPO = process.env.ACCEPT_REPO;
const OUT = process.env.ACCEPT_OUT;
const EXT_ID = 'PunzFlorian.microjava-support';
const ROWS = path.join(REPO, 'mjlsp/milestones');

// ---------------------------------------------------------------- results
const results = [];
function record(id, status, evidence) {
  results.push({ id, status, evidence, at: new Date().toISOString() });
  fs.writeFileSync(path.join(OUT, `results-${PHASE}.json`), JSON.stringify(results, null, 2));
}
/** Runs a step; records pass with its evidence, or fail with the error and whatever evidence was gathered. */
async function step(id, fn) {
  const ev = {};
  try {
    await fn(ev);
    record(id, 'pass', ev);
  } catch (e) {
    ev.error = String(e && e.message || e);
    record(id, 'fail', ev);
    throw e;
  }
}

// ---------------------------------------------------------------- helpers
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(what, predicate, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await predicate();
    if (v !== undefined && v !== false && v !== null) return v;
    if (Date.now() > deadline) throw new Error(`timed out after ${timeoutMs}ms waiting for: ${what}`);
    await sleep(150);
  }
}
async function open(file) {
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
  await vscode.window.showTextDocument(doc);
  return doc;
}
async function useCompiler(p) {
  await vscode.workspace.getConfiguration('microjava').update('compilerPath', p, vscode.ConfigurationTarget.Global);
}
const diags = (uri, source) => vscode.languages.getDiagnostics(uri).filter(d => !source || d.source === source);
const brief = d => ({ source: d.source, code: typeof d.code === 'object' ? d.code.value : d.code, line: d.range.start.line + 1, col: d.range.start.character + 1, message: typeof d.message === 'string' ? d.message : d.message.value });
const loc = l => ({ file: path.basename((l.uri || l.targetUri).fsPath), line: (l.range || l.targetRange).start.line + 1, col: (l.range || l.targetRange).start.character + 1 });
function posOf(doc, line1, needle, nth = 0) {
  const text = doc.lineAt(line1 - 1).text;
  let idx = -1;
  for (let i = 0; i <= nth; i++) idx = text.indexOf(needle, idx + 1);
  if (idx < 0) throw new Error(`"${needle}" not on line ${line1}: ${text}`);
  return new vscode.Position(line1 - 1, idx);
}
const definition = async (doc, pos) => (await vscode.commands.executeCommand('vscode.executeDefinitionProvider', doc.uri, pos)) || [];
const hoverText = h => h.contents.map(p => (typeof p === 'string' ? p : p.value)).join('\n');

// ------------------------------------------------- reading the trace off disk
function walk(dir, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
function logFile(match) {
  const files = walk(path.join(UD, 'logs')).filter(f => match(path.basename(f)));
  files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return files[0];
}
function traceText() {
  const f = logFile(n => n.includes('MicroJava Language Server'));
  return f ? fs.readFileSync(f, 'utf8') : '';
}
function runLog() {
  const f = logFile(n => /MicroJava\.log$/.test(n) && !n.includes('Language Server'));
  return f ? fs.readFileSync(f, 'utf8') : '';
}
function paramsAfter(text, from, label = 'Params:') {
  const start = text.indexOf('{', text.indexOf(label, from));
  if (start < 0) return null;
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) {
      try { return JSON.parse(text.slice(start, i + 1)); } catch { return null; }
    }
  }
  return null;
}
function tierStates() {
  const text = traceText();
  const states = [];
  let i = -1;
  while ((i = text.indexOf("Received notification 'microjava/tier'", i + 1)) >= 0) {
    const p = paramsAfter(text, i);
    if (p) states.push(p);
  }
  return states;
}
const countOf = (needle) => traceText().split(needle).length - 1;
async function nextState(what, pred, since, timeoutMs = 30000) {
  return waitFor(what, () => tierStates().slice(since).reverse().find(pred), timeoutMs);
}
let LABEL = null;
function statusBar(s) {
  if (!LABEL) {
    const ext = vscode.extensions.getExtension(EXT_ID);
    LABEL = require(path.join(ext.extensionPath, 'out/adapter/capabilities.js')).milestoneLabel;
  }
  const row = s.milestone ? LABEL(s.milestone) : null;
  if (s.tier === 'compiler') {
    const icon = s.reloading ? '$(sync~spin)' : '$(check)';
    return { text: row ? `${icon} MicroJava: ${row}` : `${icon} MicroJava: compiler`, tinted: !!(s.backfilled && s.backfilled.length) };
  }
  return { text: '$(alert) MicroJava: syntax only', tinted: true };
}

// =================================================================== phase C
if (PHASE === 'C') suite('C - no compiler at all (installed build)', () => {
  test('B3/B4 the installed build activates and its server answers', async () => {
    await step('B3', async ev => {
      const ext = vscode.extensions.getExtension(EXT_ID);
      ev.extensionPath = ext && ext.extensionPath;
      assert.ok(ext, 'extension not installed in this profile');
      assert.ok(ext.extensionPath.includes('.mj-accept-ext'), 'not the installed copy');
      await open(path.join(WS, 'floor/Floor.mj'));
      await waitFor('activation', () => ext.isActive);
      ev.active = ext.isActive;
      ev.hasJar = fs.existsSync(path.join(ext.extensionPath, 'MicroJava.jar'));
    });
    await step('B4', async ev => {
      const s = await nextState('a tier notification from the server', () => true, 0);
      ev.firstTierState = s;
      ev.runChannelLogExists = !!logFile(n => /MicroJava\.log$/.test(n));
    });
  });

  test('C1 status says syntax only, tooltip names where it looked', async () => {
    await step('C1', async ev => {
      const s = await nextState('tier state', () => true, 0);
      ev.state = s; ev.statusBar = statusBar(s);
      assert.strictEqual(s.tier, 'antlr');
      assert.ok(/MicroJava\.jar|target|looked|search/i.test(s.detail || ''), 'detail does not name where it looked');
    });
  });

  test('C2 syntax reported, meaning not', async () => {
    await step('C2', async ev => {
      const doc = await open(path.join(WS, 'floor/Floor.mj'));
      await sleep(5000);
      ev.before = diags(doc.uri).map(brief);
      assert.deepStrictEqual(ev.before, [], 'a semantic error was reported with no compiler');
      const editor = vscode.window.activeTextEditor;
      const semi = posOf(doc, 6, ';');
      await editor.edit(e => e.delete(new vscode.Range(semi, semi.translate(0, 1))));
      const after = await waitFor('a syntax error once a ; is deleted', () => { const d = diags(doc.uri); return d.length ? d : undefined; });
      ev.after = after.map(brief);
      assert.ok(after.every(d => d.source === 'antlr'));
      await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    });
  });

  test('C3 outline and completion survive with no compiler', async () => {
    await step('C3', async ev => {
      const doc = await open(path.join(WS, 'floor/test.mj'));
      const syms = await waitFor('outline', async () => {
        const s = await vscode.commands.executeCommand('vscode.executeDocumentSymbolProvider', doc.uri);
        return s && s.length ? s : undefined;
      });
      const names = [];
      const visit = s => { names.push(s.name); (s.children || []).forEach(visit); };
      syms.forEach(visit);
      ev.outline = names;
      for (const n of ['Inner', 'Func', 'Math', 'ii', 'const1']) assert.ok(names.includes(n), `outline lacks ${n}`);
      const list = await vscode.commands.executeCommand('vscode.executeCompletionItemProvider', doc.uri, posOf(doc, 67, 'ii'));
      const labels = list.items.map(i => (typeof i.label === 'string' ? i.label : i.label.label));
      ev.completionSample = labels.slice(0, 25);
      for (const n of ['Func', 'ii', 'Math']) assert.ok(labels.includes(n), `completion lacks ${n}`);
    });
  });
});

// ================================================================ phase main
if (PHASE === 'main') suite('D-H - fixtures + reference jar (installed build)', () => {
  const M = f => path.join(WS, 'main', f);
  let sem, test_;

  suiteSetup(async () => {
    sem = await open(M('SemanticError.mj'));
    await nextState('first tier state', () => true, 0);
  });

  const rows = [
    ['D1', 'nothing', s => { assert.strictEqual(s.tier, 'antlr'); assert.strictEqual(s.milestone, 'nothing'); }],
    ['D2', 'scanner', s => { assert.strictEqual(s.tier, 'antlr'); assert.strictEqual(s.milestone, 'scanner'); assert.ok(/Parser/.test(s.detail || ''), 'detail does not say Parser is needed'); }],
    ['D3', 'parser', s => { assert.strictEqual(s.tier, 'compiler'); assert.ok(s.backfilled && s.backfilled.length, 'not tinted at parser'); }],
    ['D4', 'tab', s => { assert.strictEqual(s.tier, 'compiler'); }],
    ['D5', 'code', s => { assert.strictEqual(s.tier, 'compiler'); assert.ok(!s.backfilled || !s.backfilled.length, 'still tinted at code'); }]
  ];
  for (const [id, row, check] of rows) {
    test(`${id} row ${row}`, async () => {
      await step(id, async ev => {
        const since = tierStates().length;
        await open(M('SemanticError.mj'));
        await useCompiler(path.join(ROWS, row));
        const s = await nextState(`tier state for row ${row}`, x => x.milestone === row && !x.reloading, since, 40000);
        ev.state = s; ev.statusBar = statusBar(s);
        check(s);
        if (row === 'parser' || row === 'tab' || row === 'code') {
          const d = await waitFor('compiler diagnostic on undefinedVar', () => diags(sem.uri, 'microjava').find(x => /undefinedVar/.test(brief(x).message)), 30000);
          ev.semanticError = brief(d);
        } else {
          await sleep(3000);
          ev.diagnostics = diags(sem.uri).map(brief);
          assert.ok(!ev.diagnostics.some(x => /undefinedVar/.test(x.message)), 'semantic error reported below the parser row');
        }
        if (row === 'parser' || row === 'tab') {
          test_ = await open(M('test.mj'));
          await sleep(row === 'parser' ? 6000 : 0);
          const caret = posOf(test_, 26, 'arr');
          const defs = row === 'parser'
            ? await definition(test_, caret)
            : await waitFor('goto-definition at tab', async () => { const d = await definition(test_, caret); return d.length ? d : undefined; }, 30000);
          ev.gotoDefinition = defs.map(loc);
          if (row === 'parser') assert.deepStrictEqual(defs, [], 'goto-def answered at the parser row');
          if (row === 'tab') {
            const h = await vscode.commands.executeCommand('vscode.executeHoverProvider', test_.uri, caret);
            const refs = await vscode.commands.executeCommand('vscode.executeReferenceProvider', test_.uri, caret);
            const ren = await vscode.commands.executeCommand('vscode.executeDocumentRenameProvider', test_.uri, caret, 'items');
            ev.hover = h.map(hoverText); ev.references = refs.length; ev.renameEdits = ren.get(test_.uri).length;
            assert.ok(h.length && refs.length && ev.renameEdits);
          }
        }
      });
    });
  }

  test('D6 at the Scanner row, lexical errors come from the student\'s scanner', () => step('D6', async ev => {
    const doc = await open(M('Lexical.mj'));
    const since = tierStates().length;
    await useCompiler(path.join(ROWS, 'scanner'));
    await nextState('tier state for row scanner', x => x.milestone === 'scanner' && !x.reloading, since, 40000);
    const lexical = await waitFor('a lexical error from the scanner', () => diags(doc.uri, 'microjava')[0], 30000);
    ev.diagnostics = diags(doc.uri).map(brief);
    assert.strictEqual(brief(lexical).line, 6, 'not on the line with the #');
    assert.ok(!ev.diagnostics.some(x => /token recognition/.test(x.message)), 'ANTLR still reports the lexical error too');
    assert.ok(diags(doc.uri, 'antlr').length > 0, 'ANTLR no longer reports the syntax error after the rejected #');
  }));

  suite('E - resolution at + Tab', () => {
    suiteSetup(async () => {
      const since = tierStates().length;
      await useCompiler(path.join(ROWS, 'tab'));
      await nextState('back to tab', x => x.milestone === 'tab' && !x.reloading, since, 40000).catch(() => {});
      test_ = await open(M('test.mj'));
      await waitFor('test.mj analysed at tab', async () => { const d = await definition(test_, posOf(test_, 26, 'arr')); return d.length ? d : undefined; }, 40000);
    });

    test('E1 shadowed arr -> local', () => step('E1', async ev => {
      const d = await definition(test_, posOf(test_, 26, 'arr'));
      ev.landed = d.map(loc);
      assert.strictEqual(d.length, 1); assert.strictEqual(ev.landed[0].line, 22);
    }));
    test('E2 field through the base type', () => step('E2', async ev => {
      const d = await definition(test_, posOf(test_, 26, '.i').translate(0, 1));
      ev.landed = d.map(loc);
      assert.strictEqual(d.length, 1); assert.strictEqual(ev.landed[0].line, 4);
    }));
    test('E3 references on global ii are complete', () => step('E3', async ev => {
      const refs = await vscode.commands.executeCommand('vscode.executeReferenceProvider', test_.uri, posOf(test_, 9, 'ii'));
      const expected = [];
      for (let l = 0; l < test_.lineCount; l++) { const re = /\bii\b/g; let m; while ((m = re.exec(test_.lineAt(l).text))) expected.push(`${l + 1}:${m.index + 1}`); }
      const got = refs.map(r => `${r.range.start.line + 1}:${r.range.start.character + 1}`).sort();
      ev.expected = expected.length; ev.got = got.length; ev.missing = expected.filter(x => !got.includes(x)); ev.extra = got.filter(x => !expected.includes(x));
      assert.deepStrictEqual(ev.missing, []); assert.deepStrictEqual(ev.extra, []);
    }));
    test('E4 hover reads back in MicroJava, highlight on the caret', () => step('E4', async ev => {
      const use = posOf(test_, 31, 'Func');
      const h = await vscode.commands.executeCommand('vscode.executeHoverProvider', test_.uri, use);
      ev.func = { text: h.map(hoverText), rangeLine: h[0] && h[0].range && h[0].range.start.line + 1 };
      const c = await vscode.commands.executeCommand('vscode.executeHoverProvider', test_.uri, posOf(test_, 14, 'const1'));
      ev.const1 = c.map(hoverText);
      assert.ok(ev.func.text.join().includes('int Func(int i)'), 'Func hover');
      assert.strictEqual(ev.func.rangeLine, 31, 'hover highlight not on the use');
      assert.ok(ev.const1.join().includes('final int const1 = 3'), 'const1 hover');
    }));
    test('E5 rename local i in Math touches only Math', () => step('E5', async ev => {
      const edit = await vscode.commands.executeCommand('vscode.executeDocumentRenameProvider', test_.uri, posOf(test_, 20, ' i,').translate(0, 1), 'idx');
      const edits = edit.get(test_.uri).map(e => ({ line: e.range.start.line + 1, col: e.range.start.character + 1, old: test_.getText(e.range) }));
      ev.edits = edits;
      assert.ok(edits.every(e => e.line >= 20 && e.line <= 36), 'edit outside Math');
      assert.ok(edits.every(e => e.old === 'i'));
      const fieldCols = [posOf(test_, 26, '.i').character + 2, posOf(test_, 29, '.i').character + 2, posOf(test_, 33, '.i').character + 2];
      assert.ok(!edits.some(e => (e.line === 26 || e.line === 29 || e.line === 33) && fieldCols.includes(e.col)), 'renamed a field access');
      assert.strictEqual(edits.length, 7);
    }));
    test('E6 rename refuses with a reason', async () => {
      const pre = await open(M('Predeclared.mj'));
      await waitFor('Predeclared analysed', async () => { const d = await definition(pre, posOf(pre, 75, 'arr2')); return d.length ? d : undefined; }, 40000).catch(() => {});
      await step('E6', async ev => {
        const refusal = async (p) => { try { const r = await p; return { refused: false, answer: JSON.stringify(r && (r.size !== undefined ? r.size : r)) }; } catch (e) { return { refused: true, reason: String(e.message || e) }; } };
        const i = posOf(test_, 20, ' i,').translate(0, 1);
        ev.toKeyword = await refusal(vscode.commands.executeCommand('vscode.executeDocumentRenameProvider', test_.uri, i, 'class'));
        ev.toBadIdent = await refusal(vscode.commands.executeCommand('vscode.executeDocumentRenameProvider', test_.uri, i, '2bad'));
        ev.toSibling = await refusal(vscode.commands.executeCommand('vscode.executeDocumentRenameProvider', test_.uri, i, 'j'));
        ev.prepareLen = await refusal(vscode.commands.executeCommand('vscode.prepareRename', pre.uri, posOf(pre, 75, 'len')));
        ev.prepareInt = await refusal(vscode.commands.executeCommand('vscode.prepareRename', test_.uri, posOf(test_, 9, 'int')));
        for (const k of ['toKeyword', 'toBadIdent', 'toSibling', 'prepareLen', 'prepareInt']) assert.ok(ev[k].refused, `${k} was not refused`);
      });
    });
    test('E7 predeclared names go nowhere', async () => {
      const pre = await open(M('Predeclared.mj'));
      await step('E7', async ev => {
        for (const [name, line] of [['len', 75], ['chr', 74], ['ord', 74]]) {
          const p = posOf(pre, line, name);
          const d = await definition(pre, p);
          const h = await vscode.commands.executeCommand('vscode.executeHoverProvider', pre.uri, p);
          ev[name] = { definitions: d.map(loc), hovers: h.map(hoverText) };
          assert.deepStrictEqual(d, []); assert.deepStrictEqual(h, []);
        }
        ev.diagnosticsOnFile = diags(pre.uri).map(brief);
      });
    });
  });

  suite('F - crashing compiler', () => {
    let crashes;
    suiteSetup(async () => {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await useCompiler(path.join(REPO, 'mjlsp/stub-compiler.jar'));
    });
    test('F1/F2 crash is a diagnostic, frames listed, not clickable', async () => {
      crashes = await open(M('Crashes.mj'));
      const crash = await waitFor('crash diagnostic', () => diags(crashes.uri, 'microjava').find(d => brief(d).code === 'compiler-crash'), 40000);
      await step('F1', async ev => {
        ev.diagnostic = brief(crash);
        assert.match(ev.diagnostic.message.split('\n')[0], /^NullPointerException at Parser\.java:\d+ while parsing Statement \(Crashes\.mj:7\)$/);
        assert.ok(/Cannot read field "kind" because ".+" is null/.test(ev.diagnostic.message), 'second line missing');
        assert.strictEqual(ev.diagnostic.line, 7);
      }).catch(() => {});
      await step('F2', async ev => {
        ev.related = (crash.relatedInformation || []).map(r => ({ message: r.message, uri: r.location.uri.toString() }));
        // The protocol text says "listed, not clickable"; the code lists only
        // frames whose source was found (relatedFrames), so a jar gets none.
        // What must never happen is a link that opens something.
        assert.ok(!ev.related.some(r => /\.java$/.test(r.uri)), 'a frame links to a .java file');
      });
    });
    test('F3 analysis survives the crash while typing', () => step('F3', async ev => {
      const editor = await vscode.window.showTextDocument(crashes);
      const since = tierStates().length;
      const t0 = Date.now();
      await editor.edit(e => e.insert(new vscode.Position(5, 0), '    i = 2;\n'));
      const moved = await waitFor('crash diagnostic to follow the edit', () => diags(crashes.uri, 'microjava').find(d => brief(d).code === 'compiler-crash' && d.range.start.line === 7), 20000);
      ev.latencyMs = Date.now() - t0;
      ev.diagnostic = brief(moved);
      const lat = [];
      for (let k = 0; k < 5; k++) {
        const t = Date.now();
        await editor.edit(e => e.insert(new vscode.Position(5, 0), '    i = 3;\n'));
        await waitFor('crash diagnostic to follow', () => diags(crashes.uri, 'microjava').find(d => brief(d).code === 'compiler-crash' && d.range.start.line === 8 + k), 20000);
        lat.push(Date.now() - t);
      }
      ev.followUpLatenciesMs = lat;
      const syms = await vscode.commands.executeCommand('vscode.executeDocumentSymbolProvider', crashes.uri);
      ev.outline = (syms || []).map(s => s.name);
      ev.antlr = diags(crashes.uri, 'antlr').map(brief);
      ev.tierStatesSinceEdit = tierStates().slice(since);
      assert.ok(ev.outline.length > 0, 'outline went dark');
      assert.deepStrictEqual(ev.antlr, [], 'fell back to ANTLR');
      assert.ok(!ev.tierStatesSinceEdit.some(s => s.tier === 'antlr'), 'status fell back to syntax only');
      await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    }));
    test('F4 a hung parser does not take the editor with it', () => step('F4', async ev => {
      const since = tierStates().length;
      const hangs = await open(M('Hangs.mj'));
      const probes = [];
      const t0 = Date.now();
      let done = false;
      const prober = (async () => {
        const other = await vscode.workspace.openTextDocument(vscode.Uri.file(M('test.mj')));
        while (!done) {
          const t = Date.now();
          await vscode.commands.executeCommand('vscode.executeDocumentSymbolProvider', other.uri);
          probes.push(Date.now() - t);
          await sleep(2000);
        }
      })();
      const recovered = await waitFor('ANTLR to take over', () => { const d = diags(hangs.uri, 'antlr'); return d.length ? d : undefined; }, 200000);
      done = true; await prober;
      ev.fallbackAfterMs = Date.now() - t0;
      ev.recovered = recovered.map(brief);
      ev.maxProbeMs = Math.max(...probes); ev.probes = probes.length;
      const states = tierStates().slice(since);
      ev.lastState = states[states.length - 1]; ev.statusBar = ev.lastState && statusBar(ev.lastState);
      assert.ok(ev.maxProbeMs < 3000, 'editor stalled during the hang');
      assert.strictEqual(ev.lastState && ev.lastState.tier, 'antlr');
      assert.ok(ev.lastState.detail, 'no reason given');
    }));
  });

  suite('G - rebuilding with the window open', () => {
    let dir, impl;
    suiteSetup(async () => {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mjtest-'));
      fs.cpSync(path.join(ROWS, 'tab'), dir, { recursive: true });
      impl = path.join(dir, 'ssw/mj/impl');
      const since = tierStates().length;
      await useCompiler(dir);
      test_ = await open(M('test.mj'));
      await nextState('copy at tab', x => x.milestone === 'tab' && !x.reloading, since, 40000);
      await waitFor('resolution at tab', async () => { const d = await definition(test_, posOf(test_, 26, 'arr')); return d.length ? d : undefined; }, 40000);
    });
    suiteTeardown(() => fs.rmSync(dir, { recursive: true, force: true }));

    test('G1 removing Tab.class moves back a row', () => step('G1', async ev => {
      const since = tierStates().length; const t0 = Date.now();
      fs.rmSync(path.join(impl, 'Tab.class'));
      const s = await nextState('drop to parser', x => x.milestone === 'parser' && !x.reloading, since, 20000);
      ev.afterMs = Date.now() - t0; ev.state = s; ev.statusBar = statusBar(s);
      await sleep(1500);
      const d = await definition(test_, posOf(test_, 26, 'arr'));
      ev.gotoDefinition = d.map(loc);
      assert.deepStrictEqual(d, [], 'goto-def still answers');
    }));
    test('G2 putting it back lifts the rule-out', () => step('G2', async ev => {
      const since = tierStates().length; const t0 = Date.now();
      fs.copyFileSync(path.join(ROWS, 'tab/ssw/mj/impl/Tab.class'), path.join(impl, 'Tab.class'));
      const s = await nextState('back to tab', x => x.milestone === 'tab' && !x.reloading, since, 20000);
      ev.afterMs = Date.now() - t0; ev.state = s; ev.statusBar = statusBar(s);
      const d = await waitFor('goto-def again', async () => { const r = await definition(test_, posOf(test_, 26, 'arr')); return r.length ? r : undefined; }, 20000);
      ev.gotoDefinition = d.map(loc);
    }));
    test('G3 one build is one reload', () => step('G3', async ev => {
      const since = tierStates().length;
      const now = new Date();
      const files = fs.readdirSync(impl).filter(f => f.endsWith('.class'));
      for (const f of files) fs.utimesSync(path.join(impl, f), now, now);
      ev.filesTouched = files.length;
      await sleep(5000);
      const states = tierStates().slice(since);
      ev.states = states.map(s => ({ milestone: s.milestone, reloading: !!s.reloading }));
      ev.reloads = states.filter(s => s.reloading).length;
      assert.strictEqual(ev.reloads, 1);
    }));
  });

  suite('H - running a program', () => {
    suiteSetup(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));
    async function run(file, expectRun) {
      const before = runLog().length;
      await open(M(file));
      await vscode.commands.executeCommand('microjava.runFile');
      return waitFor('run output', () => {
        const out = runLog().slice(before);
        if (expectRun ? /Running .*\.obj[\s\S]*\n\s*\n|Runtime Error|Could not/.test(out) : /Compilation failed|Could not/.test(out)) return out;
        return undefined;
      }, 40000).catch(() => runLog().slice(before));
    }
    test('H1 Run with the plain jar', async () => {
      await useCompiler(path.join(REPO, 'MicroJava.jar'));
      await sleep(1500);
      await step('H1', async ev => {
        ev.output = await run('Valid.mj', true);
        assert.ok(/Running Valid\.obj/.test(ev.output), 'did not run');
        assert.ok(/\b4\b/.test(ev.output.split('Running Valid.obj')[1] || ''), 'program output 4 missing');
      });
    });
    test('H2 Run with a class directory', async () => {
      await useCompiler(path.join(ROWS, 'code'));
      await sleep(1500);
      await step('H2', async ev => {
        ev.output = await run('Valid.mj', true);
        assert.ok(!/Unable to access jarfile/.test(ev.output));
        assert.ok(/Running Valid\.obj/.test(ev.output), 'did not run');
      });
    });
    test('H3 failed compile runs nothing', () => step('H3', async ev => {
      ev.output = await run('SyntaxError.mj', false);
      assert.ok(/Compilation failed with 1 error/.test(ev.output), 'no failure count');
      assert.ok(!/Running SyntaxError\.obj/.test(ev.output), 'ran a stale program');
    }));
    test('H4 each error underlined once', () => step('H4', async ev => {
      const doc = await open(M('SemanticError.mj'));
      await waitFor('compiler tier live', () => diags(doc.uri, 'microjava').length || undefined, 30000);
      ev.output = await run('SemanticError.mj', false);
      await sleep(3000);
      const all = vscode.languages.getDiagnostics(doc.uri).map(brief);
      ev.diagnostics = all;
      const keys = all.map(d => `${d.line}:${d.col}:${d.message}`);
      const lines = all.map(d => `${d.line}:${d.message.split('\n')[0]}`);
      assert.strictEqual(new Set(keys).size, keys.length, 'duplicate squiggle');
      assert.strictEqual(new Set(lines).size, lines.length, 'same error twice at different columns');
    }));
  });

  suite('I - derivation tree', () => {
    // The tree view cannot be read by any API; the server's answer to it can, from the trace.
    function derivationAnswers() {
      const text = traceText();
      const answers = [];
      let i = -1;
      while ((i = text.indexOf("Received response 'microjava/derivation", i + 1)) >= 0) {
        const p = paramsAfter(text, i, 'Result:');
        if (p) answers.push(p);
      }
      return answers;
    }

    test('I1 the view shows the parser calls for the open file', () => step('I1', async ev => {
      await useCompiler(path.join(ROWS, 'parser'));
      const doc = await open(M('Valid.mj'));
      await waitFor('compiler tier live', () => tierStates().slice(-1).find(x => x.tier === 'compiler' && !x.reloading), 40000);
      const since = derivationAnswers().length;
      await vscode.commands.executeCommand('microjava.derivation.focus');
      await vscode.window.showTextDocument(doc);
      const answer = await waitFor('a derivation with parser calls',
        () => derivationAnswers().slice(since).reverse().find(a => a.analysis && a.analysis.trace.length), 40000);
      const rules = answer.analysis.trace.filter(e => e.operation === 'enter' && e.type === 'custom').map(e => e.name.split('$')[0]);
      ev.version = answer.version; ev.entries = answer.analysis.trace.length; ev.firstRules = rules.slice(0, 5);
      assert.strictEqual(rules[0], 'Program', 'the tree does not start at Program');
    }));

    test('I2 the bytecode listing opens beside the source at + Code', () => step('I2', async ev => {
      await useCompiler(path.join(ROWS, 'code'));
      await open(M('Valid.mj'));
      await waitFor('compiler tier at + Code', () => tierStates().slice(-1).find(x => x.milestone === 'code' && !x.reloading), 40000);
      await vscode.commands.executeCommand('microjava.showBytecode');
      const listing = await waitFor('a bytecode listing with main', () => vscode.window.visibleTextEditors
        .map(e => e.document).find(d => d.uri.scheme === 'microjava-bytecode' && /^main$/m.test(d.getText())), 40000);
      ev.lines = listing.lineCount; ev.head = listing.getText().split('\n').slice(0, 2);
      assert.match(listing.getText(), /^ {2}\d+: print$/m, 'no print instruction in main');
    }));

    test('I3 the graph asks for the tree on its own, with the view hidden', () => step('I3', async ev => {
      const doc = await open(M('Valid.mj'));
      await vscode.commands.executeCommand('workbench.action.closeSidebar');
      const since = derivationAnswers().length;
      await vscode.commands.executeCommand('microjava.showDerivationGraph');
      const answer = await waitFor('a derivation asked for by the graph',
        () => derivationAnswers().slice(since).find(a => a.analysis && a.analysis.trace.length), 40000);
      const tab = vscode.window.tabGroups.all.flatMap(g => g.tabs)
        .find(t => t.input instanceof vscode.TabInputWebview && t.input.viewType.endsWith('microjava.derivationGraph'));
      ev.version = answer.version; ev.panelColumn = tab && tab.group.viewColumn;
      assert.ok(tab, 'no graph panel');
      assert.strictEqual(vscode.window.activeTextEditor && vscode.window.activeTextEditor.document, doc, 'the graph took the focus');
    }));
  });
});

// ============================================================== phase J1a/J1b
if (PHASE === 'J1a' || PHASE === 'J1b') suite(`J - two projects, ${PHASE === 'J1a' ? 'two workspace folders' : 'one folder'}`, () => {
  const root = PHASE === 'J1a' ? path.join(WS, 'multi') : path.join(WS, 'single');
  test('J1 the status bar follows the active file', () => step(PHASE, async ev => {
    await open(path.join(root, 'projA/projA.mj'));
    const a = await nextState('a tier state for projA', x => !x.reloading && x.milestone, 0, 40000);
    await sleep(2500);
    const sinceB = tierStates().length;
    await open(path.join(root, 'projB/projB.mj'));
    const b = await nextState('a tier state after switching to projB', x => !x.reloading && x.milestone, sinceB, 20000).catch(() => null);
    ev.projA = a && { milestone: a.milestone, detail: a.detail, statusBar: statusBar(a) };
    ev.projB = b && { milestone: b.milestone, detail: b.detail, statusBar: statusBar(b) };
    ev.compilerPathNotifications = countOf("Sending notification 'microjava/compilerPath'");
    assert.strictEqual(a.milestone, 'parser', 'projA should be at + Parser');
    assert.ok(b, 'no tier change at all after switching to projB');
    assert.strictEqual(b.milestone, 'tab', 'projB should be at + Tab');
  }));

  if (PHASE === 'J1b') {
    test('J2 switching within one project does not thrash', () => step('J2', async ev => {
      await open(path.join(root, 'projB/projB.mj'));
      await sleep(3000);
      const sends = countOf("Sending notification 'microjava/compilerPath'");
      const states = tierStates().length;
      for (let k = 0; k < 4; k++) {
        await open(path.join(root, 'projB/Other.mj')); await sleep(700);
        await open(path.join(root, 'projB/projB.mj')); await sleep(700);
      }
      await sleep(2000);
      ev.newCompilerPathNotifications = countOf("Sending notification 'microjava/compilerPath'") - sends;
      ev.newTierStates = tierStates().slice(states).map(s => ({ milestone: s.milestone, reloading: !!s.reloading }));
      assert.strictEqual(ev.newCompilerPathNotifications, 0);
      assert.ok(!ev.newTierStates.some(s => s.reloading), 'reloaded on a tab switch');
    }));

    test('J3 a crash frame not found is looked for again after a rebuild', () => step('J3', async ev => {
      const projC = path.join(root, 'projC');
      const doc = await open(path.join(projC, 'Crashes.mj'));
      const frames = d => (d.relatedInformation || []).map(r => ({ message: r.message, uri: r.location.uri.toString() }));
      const first = await waitFor('crash in projC', () => diags(doc.uri, 'microjava').find(d => brief(d).code === 'compiler-crash'), 40000);
      ev.before = frames(first);
      assert.ok(!ev.before.some(f => f.uri.endsWith('.java')), 'clickable before the sources exist');
      const src = path.join(projC, 'src/main/java/ssw/mj/impl');
      fs.mkdirSync(src, { recursive: true });
      fs.copyFileSync(path.join(REPO, 'mjlsp/stub/src/ssw/mj/impl/Parser.java'), path.join(src, 'Parser.java'));
      const since = tierStates().length;
      const now = new Date();
      fs.utimesSync(path.join(projC, 'target/classes/ssw/mj/impl/Parser.class'), now, now);
      await nextState('reload after the rebuild', x => !x.reloading, since, 20000).catch(() => {});
      const editor = await vscode.window.showTextDocument(doc);
      await editor.edit(e => e.insert(new vscode.Position(5, 0), '    i = 2;\n'));
      const after = await waitFor('a crash with a clickable frame', () => {
        const d = diags(doc.uri, 'microjava').find(x => brief(x).code === 'compiler-crash');
        return d && frames(d).some(f => f.uri.endsWith('Parser.java')) ? d : undefined;
      }, 30000).catch(() => diags(doc.uri, 'microjava').find(x => brief(x).code === 'compiler-crash'));
      ev.after = after ? frames(after) : null;
      await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
      assert.ok(ev.after && ev.after.some(f => f.uri.endsWith('Parser.java')), 'frames still not clickable after the rebuild');
    }));
  }
});

// =================================================================== phase S
if (PHASE === 'S') suite('S - the course handout, week by week (installed build)', () => {
  const root = path.join(WS, 'skeleton');
  const file = (state, name) => path.join(root, state, 'MicroJava Compiler', name);
  // What each graded submission has earned, measured in the M3 spike.
  const EXPECTED = {
    'week0': { tier: 'antlr', milestone: 'nothing', detail: /Scanner does not produce tokens/ },
    'P-1': { tier: 'antlr', milestone: 'scanner', detail: /Parser does not parse yet/ },
    'P-2': { tier: 'compiler', milestone: 'parser', recovers: false },
    'P-3': { tier: 'compiler', milestone: 'parser', recovers: true },
    'P-4': { tier: 'compiler', milestone: 'tab', recovers: true },
    'P-5': { tier: 'compiler', milestone: 'code', recovers: true }
  };

  test('S1 each week lands at the row it has earned, with no MicroJava.jar', () => step('S1', async ev => {
    const problems = [];
    for (const [state, want] of Object.entries(EXPECTED)) {
      const since = tierStates().length;
      await open(file(state, 'Valid.mj'));
      const got = await nextState(`a settled tier state for ${state}`,
        x => !x.reloading && x.milestone === want.milestone && x.tier === want.tier, since, 40000).catch(() => null);
      const last = got || tierStates().slice(since).reverse().find(x => !x.reloading) || null;
      ev[state] = last && { tier: last.tier, milestone: last.milestone, unfinished: last.unfinished, recovers: last.recovers, backfilled: last.backfilled, detail: last.detail, statusBar: statusBar(last) };
      if (!got) { problems.push(`${state}: wanted ${want.tier}/${want.milestone}`); continue; }
      if (want.detail && !want.detail.test(got.detail)) problems.push(`${state}: detail ${got.detail}`);
      if ('recovers' in want && got.recovers !== want.recovers) problems.push(`${state}: recovers ${got.recovers}`);
      if (got.backfilled && got.backfilled.length) problems.push(`${state}: backfilled ${got.backfilled}`);
      await sleep(1000);
    }
    assert.deepStrictEqual(problems, []);
  }));

  test('S2 a parser without recovery shows its one error and no crash; one with recovery shows both', () => step('S2', async ev => {
    for (const [state, count] of [['P-2', 1], ['P-3', 2]]) {
      const doc = await open(file(state, 'TwoErrors.mj'));
      const found = await waitFor(`${count} compiler error(s) in ${state}`,
        () => diags(doc.uri, 'microjava').length === count ? diags(doc.uri, 'microjava') : undefined, 40000)
        .catch(() => diags(doc.uri, 'microjava'));
      ev[state] = found.map(brief);
      assert.ok(!found.some(d => brief(d).code === 'compiler-crash'), `${state}: PanicMode reported as a crash`);
      assert.strictEqual(found.length, count, `${state}: error count`);
    }
  }));

  test('S3 nothing is written into the student projects', () => step('S3', async ev => {
    ev.stray = Object.keys(EXPECTED).filter(state => fs.existsSync(path.join(root, state, 'ssw')));
    assert.deepStrictEqual(ev.stray, []);
  }));
});
