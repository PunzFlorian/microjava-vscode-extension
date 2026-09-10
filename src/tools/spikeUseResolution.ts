/**
 * The use-resolution spike's report, kept as a reproducer.
 *
 * The measurement it prints is what M5 was gated on, and it is pinned as a
 * test in `src/test/unit/adapter/useResolution.test.ts` - so this script is
 * not what guards the behaviour. It is here because a table of every use and
 * how it resolved is the thing to look at when the resolver disagrees with a
 * fixture, and a failing assertion does not print one.
 *
 * The resolver itself lives in `src/adapter/useResolution.ts`. The reasoning,
 * the oracle and the dead ends are in slice `dadd0816`.
 *
 * Needs no JVM and no `MicroJava.jar` - the recorded goldens are the input.
 *
 * Run: `npm run compile && node out/tools/spikeUseResolution.js`
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join as joinPath } from 'node:path';
import { AnalyzeResult } from '../adapter/protocol';
import { resolveAnalysis } from '../adapter/useResolution';

function report(fixture: string, result: AnalyzeResult): void {
    const uses = resolveAnalysis(result);
    const counts = new Map<string, number>();
    for (const use of uses) {
        counts.set(use.via, (counts.get(use.via) ?? 0) + 1);
    }
    const summary = [...counts.entries()].map(([k, v]) => `${k}=${v}`).join(' ');
    console.log(
        `${fixture.padEnd(14)} errors=${String(result.errorCount).padEnd(3)}` +
            ` uses=${String(uses.length).padEnd(4)} ${summary}`,
    );
    for (const use of uses.filter((u) => u.via === 'unresolved')) {
        console.log(`  UNRESOLVED ${use.kind.padEnd(5)} ${use.name}@${use.line}:${use.col} in ${use.rule}`);
    }
}

/**
 * The shadowing case, called out by name.
 *
 * `arr` at 24, 25, 26 and 33 sits inside `Math`, which declares its own
 * `Inner[] arr` over the program's `int[] arr`. Every one must bind to the
 * local, and 26 and 33 are the ones that cannot be faked: `.i` resolves only
 * against `Inner`, so a wrong base breaks the field lookup rather than
 * quietly returning the wrong answer.
 */
function reportShadowing(result: AnalyzeResult): void {
    console.log('\n--- the shadowing case in test.mj ---');
    const uses = resolveAnalysis(result);
    for (const use of uses.filter((u) => u.name === 'arr' || (u.kind === 'field' && u.name === 'i'))) {
        const type = use.symbol ? use.symbol.type : '(none)';
        console.log(
            `  ${use.kind.padEnd(5)} ${use.name}@${String(use.line).padEnd(3)}:${String(use.col).padEnd(3)}` +
                ` -> type=${String(type).padEnd(8)} via=${use.via.padEnd(12)}` +
                ` chain=[${use.chain.map((c) => c.name).join(' -> ')}]`,
        );
    }
}

function main(): void {
    const dir = joinPath(__dirname, '..', '..', 'goldens');
    const files = readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .sort();
    console.log('use resolution over the recorded goldens\n');
    let test: AnalyzeResult | null = null;
    for (const file of files) {
        const result = JSON.parse(readFileSync(joinPath(dir, file), 'utf8')) as AnalyzeResult;
        report(file.replace(/\.json$/, ''), result);
        if (file === 'test.json') {
            test = result;
        }
    }
    if (test) {
        reportShadowing(test);
    }
}

if (require.main === module) {
    main();
}
