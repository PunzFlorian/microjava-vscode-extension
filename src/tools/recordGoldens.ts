/**
 * Records real `mj/analyze` responses into `goldens/` (`npm run record:goldens`; needs MicroJava.jar
 * in the repo root and a JDK). Output is normalised and one-element-per-line so re-record diffs stay small.
 */
import * as fs from 'fs';
import * as path from 'path';

import { AdapterConnection } from '../adapter/connection';
import { AnalyzeResult } from '../adapter/protocol';

// out/tools/recordGoldens.js -> the repository root.
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const ADAPTER_JAR = path.join(REPO_ROOT, 'mjlsp', 'mjlsp.jar');
const COMPILER_JAR = path.join(REPO_ROOT, 'MicroJava.jar');
const STUB_JAR = path.join(REPO_ROOT, 'mjlsp', 'stub-compiler.jar');
const FIXTURE_DIR = path.join(REPO_ROOT, 'test-fixtures');
const GOLDEN_DIR = path.join(REPO_ROOT, 'goldens');

/** Course and hand-written fixtures; the damaged ones matter because navigation must work mid-typing. */
export const GOLDEN_FIXTURES = [
    'prims.mj',
    'test.mj',
    'Valid.mj',
    'SyntaxError.mj',
    'SemanticError.mj',
    'Garbage.mj',
    'HalfWritten.mj',
    'Panic.mj',
    'Singleton.mj',
    'UnresolvedField.mj',
];

/** Recorded against the stub compiler, which throws on `crash` (the reference parser never throws). */
export const CRASH_FIXTURES = [
    'Crashes.mj',
];

export function goldenPath(fixture: string): string {
    return path.join(GOLDEN_DIR, `${fixture.replace(/\.mj$/, '')}.json`);
}

/** Pretty-prints with each array element on one line, so one changed entry is one diff line. */
function format(value: unknown, indent = 0): string {
    const pad = '  '.repeat(indent);
    if (Array.isArray(value)) {
        if (value.length === 0) {
            return '[]';
        }
        const elements = value.map((element) => `${pad}  ${JSON.stringify(element)}`);
        return `[\n${elements.join(',\n')}\n${pad}]`;
    }
    if (value === null || typeof value !== 'object') {
        return JSON.stringify(value);
    }
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) {
        return '{}';
    }
    const fields = entries.map(
        ([key, field]) => `${pad}  ${JSON.stringify(key)}: ${format(field, indent + 1)}`,
    );
    return `{\n${fields.join(',\n')}\n${pad}}`;
}

/** Sorts object keys: the compiler's `params` maps iterate in no stable order. */
function canonical(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(canonical);
    }
    if (value === null || typeof value !== 'object') {
        return value;
    }
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
        out[key] = canonical(source[key]);
    }
    return out;
}

/** Zeroes run-to-run noise: timings and line numbers of the adapter's own (non-compiler) frames. */
function normalise(result: AnalyzeResult): void {
    result.timings = { parseMs: 0, totalMs: 0 };
    for (const frame of result.crash?.frames ?? []) {
        if (!frame.compiler) {
            frame.line = 0;
        }
    }
}

async function record(compilerPath: string, fixtures: readonly string[]): Promise<void> {
    const adapter = AdapterConnection.start({
        adapterJar: ADAPTER_JAR,
        compilerPath,
        onStderr: (chunk) => process.stderr.write(chunk),
    });

    try {
        for (const fixture of fixtures) {
            const source = fs.readFileSync(path.join(FIXTURE_DIR, fixture), 'utf8');
            const result: AnalyzeResult = await adapter.analyze({ path: fixture, source });
            normalise(result);

            fs.writeFileSync(goldenPath(fixture), `${format(canonical(result))}\n`, 'utf8');
            process.stdout.write(
                `${fixture}: ${result.errorCount} errors, ${result.tokens.length} tokens, ` +
                    `${result.trace.length} trace entries` +
                    `${result.crash ? `, crashed with ${result.crash.exception}` : ''}\n`,
            );
        }
    } finally {
        await adapter.shutdown();
    }
}

async function main(): Promise<void> {
    for (const required of [ADAPTER_JAR, COMPILER_JAR, STUB_JAR]) {
        if (!fs.existsSync(required)) {
            throw new Error(`cannot record goldens: ${required} is missing`);
        }
    }
    fs.mkdirSync(GOLDEN_DIR, { recursive: true });

    await record(COMPILER_JAR, GOLDEN_FIXTURES);
    // Separate adapter process: one JVM per compiler, see docs/ARCHITECTURE.md "Adapter process model".
    await record(STUB_JAR, CRASH_FIXTURES);
}

main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
    process.exitCode = 1;
});
