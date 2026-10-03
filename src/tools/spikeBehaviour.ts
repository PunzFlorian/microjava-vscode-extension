/**
 * Phase 2b M3: which behavioural check tells the milestone rows apart?
 *
 * Presence cannot - the course handout ships all four `ssw.mj.impl` classes as
 * stubs. This measures one check per class over every class directory there
 * is, with the reference compiler as the oracle:
 *
 *   scanner   the token kinds of a string covering most of the language
 *             equal the reference's
 *   parser    known-good programs parse with no error, no panic, no crash
 *   recovery  a program with two distant syntax errors reports both
 *   tab       declarations reach the symbol table, and an undeclared name is
 *             reported
 *   code      the compiled program runs and prints what the reference's does
 *
 * Configurations: the reference jar alone; each skeleton state on the
 * handout's own libraries, and again with `MicroJava.jar` behind it (which the
 * extension may append); and the hand-cut `milestones/` rows, which always have
 * the jar behind them.
 *
 * Needs a JDK, `MicroJava.jar`, `npm run build:skeleton` and `build:milestones`.
 *
 * Measured 2026-10-03 - every check is a GO, and together they are a staircase:
 *
 *   state   scanner parser recovery tab code     handout JUnit, passing
 *   week0      -      -       -      -    -      0 of 272
 *   P-1        x      -       -      -    -      Scanner 63/63
 *   P-2        x      x       -      -    -      + Parser 33/33 (Recover 5/13)
 *   P-3        x      x       x      -    -      + Recover 13/13
 *   P-4        x      x       x      x    -      + SymbolTable 56/56
 *   P-5        x      x       x      x    x      + both CodeGeneration suites
 *
 * - `+jar` is identical to every state: the student's stubs shadow the
 *   reference, so appending `MicroJava.jar` does not mask anything.
 * - The `milestones/` rows pass everything, because the jar backfills the
 *   classes they lack. Presence still has to bound the row.
 * - The course's own JUnit suites (272 tests) agree with these five checks on
 *   all six states. Ruled out as the runtime oracle anyway: the handout does not
 *   ship JUnit, the tests sit outside `target/classes`, and a run is ~2 s in a
 *   JVM of its own. The five checks cost ~140 ms together, warm, in the adapter.
 * - Code in-process: after a clean parse of Valid.mj, `parser.code.pc > 0` and
 *   `code.mainpc >= 0` hold for P-5 (22 / 5, the reference's own values) and
 *   for no earlier state (0 / -1). M4 reads those two fields rather than
 *   writing an `.obj` and running it, which is what this script does.
 * - Pass/fail is enough per class: only Recover is ever partial (P-2, 5/13),
 *   and the recovery check already calls that a fail.
 *
 * What M4 shipped is deliberately weaker than these checks: they ask whether
 * an exercise is *finished*, the adapter asks whether a class has been
 * *started* (`Pipeline.behaviourChecks`). A half-written parser is the one its
 * author is debugging, and the stub test compiler - which parses nothing
 * correctly - showed that the finished-test would rule it out. The stubs fail
 * both, so the staircase is the same.
 *
 * Run: `npm run compile && node out/tools/spikeBehaviour.js`
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AdapterConnection } from '../adapter/connection';
import { AnalyzeResult, joinEntries } from '../adapter/protocol';

const ROOT = join(__dirname, '..', '..');
const ADAPTER_JAR = join(ROOT, 'mjlsp', 'mjlsp.jar');
const JAR = join(ROOT, 'MicroJava.jar');
const SKELETON = join(ROOT, 'mjlsp', 'skeleton', 'out');
const MILESTONES = join(ROOT, 'mjlsp', 'milestones');
const LIBS = ['javassist.jar', 'gson-2.10.1.jar'].map(name => join(SKELETON, 'lib', name));

const fixture = (name: string) => readFileSync(join(ROOT, 'test-fixtures', name), 'utf8');

/** Most of the token kinds. Never parsed - only scanned. */
const SCAN = `program P final int x = 'a'; class C { char c; } int[] arr;
{ void main() int i; { arr = new int[3]; if (x <= 3 && x != 2 || x >= 1 && x > 0) arr[0]++;
else arr[1]--; while (i < 10) { i += 1; i -= 1; i *= 2; i /= 2; i %= 3; break; }
read(i); print(i, 3); i = len(arr) + ord('b') - chr(65) * -i / 2 % 7; return; } } /* c */ 007`;

const GOOD = [fixture('Valid.mj'), fixture('test.mj'), fixture('prims.mj')];

/** Two syntax errors seven lines apart: a parser that recovers reports both. */
const TWO_ERRORS = `program R
  int a;
{
  void main()
    int x;
  {
    x = 1 1;
    x = 2;
    x = 3;
    x = 4;
    x = 5;
    x = 6;
    x = 7 7;
  }
}`;

const SEMANTIC = fixture('SemanticError.mj');
const VALID = fixture('Valid.mj');

interface Config { name: string; entries: string[] }

function configs(): Config[] {
    const out: Config[] = [{ name: 'reference', entries: [JAR] }];
    for (const state of ['week0', 'P-1', 'P-2', 'P-3', 'P-4', 'P-5']) {
        if (existsSync(join(SKELETON, state))) {
            out.push({ name: `${state}`, entries: [join(SKELETON, state), ...LIBS] });
            out.push({ name: `${state}+jar`, entries: [join(SKELETON, state), JAR] });
        }
    }
    for (const row of ['nothing', 'scanner', 'parser', 'tab', 'code']) {
        if (existsSync(join(MILESTONES, row))) {
            out.push({ name: `ms:${row}`, entries: [join(MILESTONES, row), JAR] });
        }
    }
    return out;
}

const kinds = (result: AnalyzeResult) => result.tokens.map(token => token.kind);
const clean = (result: AnalyzeResult) => result.errors.length === 0 && !result.panicked && !result.crash;
const names = (result: AnalyzeResult) => (result.symtab?.program?.members ?? []).map(member => member.name);

/** Compiles and runs Valid.mj with `ssw.mj.Compiler` and `ssw.mj.Run`; its stdout, or why not. */
function compileAndRun(entries: string[]): string {
    const dir = mkdtempSync(join(tmpdir(), 'mj-spike-'));
    try {
        writeFileSync(join(dir, 'Valid.mj'), VALID);
        const cp = joinEntries(entries);
        const compile = spawnSync('java', ['-cp', cp, 'ssw.mj.Compiler', 'Valid.mj'], { cwd: dir, encoding: 'utf8', timeout: 20000 });
        if (!existsSync(join(dir, 'Valid.obj'))) {
            return `no .obj (${(compile.stdout + compile.stderr).split('\n').find(line => /error|Exception/i.test(line)) ?? 'compiler wrote none'})`;
        }
        const run = spawnSync('java', ['-cp', cp, 'ssw.mj.Run', 'Valid.obj'], { cwd: dir, encoding: 'utf8', timeout: 20000 });
        return (run.stdout + run.stderr).replace(/Completion took \d+ ms/, '').replace(/\s+/g, ' ').trim();
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

interface Row {
    probeMs: number;
    traceNonEmpty: boolean | null | undefined;
    scanner: string;
    parser: string;
    recovery: string;
    tab: string;
    code: string;
    checksMs: number;
}

async function measure(config: Config, oracle?: { scan: string[]; run: string }): Promise<Row & { scan: string[]; run: string }> {
    const adapter = AdapterConnection.start({ adapterJar: ADAPTER_JAR, compilerPath: joinEntries(config.entries), onLog: () => { }, onStderr: () => { } });
    try {
        let t = Date.now();
        const probe = await adapter.probe(true);
        const probeMs = Date.now() - t;
        const analyze = (source: string) => adapter.analyze({ path: '/tmp/Spike.mj', source });

        t = Date.now();
        const scanned = await analyze(SCAN);
        const good = [];
        for (const source of GOOD) {
            good.push(await analyze(source));
        }
        const two = await analyze(TWO_ERRORS);
        const valid = good[0];
        const semantic = await analyze(SEMANTIC);
        const checksMs = Date.now() - t;
        const run = compileAndRun(config.entries);

        const scan = kinds(scanned);
        const matching = oracle ? scan.filter((kind, i) => kind === oracle.scan[i]).length : scan.length;
        const total = oracle ? oracle.scan.length : scan.length;
        return {
            probeMs,
            traceNonEmpty: probe.tracing.traceNonEmpty,
            scanner: `${matching === total && scan.length === total ? 'PASS' : 'fail'} ${matching}/${total}`,
            parser: `${good.every(clean) ? 'PASS' : 'fail'} ${good.filter(clean).length}/${good.length}` +
                (good.some(r => r.panicked) ? ' panicked' : '') + (good.some(r => r.crash) ? ' crash' : ''),
            recovery: `${two.errors.length >= 2 && !two.panicked ? 'PASS' : 'fail'} ${two.errors.length} err${two.panicked ? ' panicked' : ''}`,
            tab: `${['MAX', 'counter', 'main'].every(n => names(valid).includes(n)) && semantic.errors.length > 0 ? 'PASS' : 'fail'}` +
                ` decl=${names(valid).length} sem=${semantic.errors.map(e => e.code).join(',') || '-'}`,
            code: oracle ? `${run === oracle.run ? 'PASS' : 'fail'} ${run.slice(0, 40)}` : run.slice(0, 40),
            checksMs,
            scan,
            run
        };
    } finally {
        await adapter.shutdown().catch(() => { });
    }
}

async function main(): Promise<void> {
    const all = configs();
    const reference = await measure(all[0]);
    const oracle = { scan: reference.scan, run: reference.run };
    console.log(`oracle: ${oracle.scan.length} tokens, run output "${oracle.run}"`);
    console.log(['config'.padEnd(12), 'probe', 'traceNE', 'scanner'.padEnd(14), 'parser'.padEnd(18), 'recovery'.padEnd(20),
        'tab'.padEnd(34), 'checks', 'code'].join(' | '));
    for (const config of all) {
        const row = config === all[0] ? await measure(config, oracle) : await measure(config, oracle);
        console.log([config.name.padEnd(12), `${row.probeMs}ms`.padEnd(5), String(row.traceNonEmpty).padEnd(7),
            row.scanner.padEnd(14), row.parser.padEnd(18), row.recovery.padEnd(20), row.tab.padEnd(34),
            `${row.checksMs}ms`.padEnd(6), row.code].join(' | '));
    }
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
