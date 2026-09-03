/**
 * Records real `mj/analyze` responses into `test-fixtures/adapter/`.
 *
 * The join and the trace rebuild are pure data transforms, so their tests
 * should not need a JVM or the gitignored compiler jar - but they must still be
 * tested against what the compiler actually produces, not against a shape
 * somebody imagined. Recording the real answers once and committing them gets
 * both: the goldens are evidence, and the suite stays runnable on a fresh
 * clone.
 *
 * Run with `npm run record:goldens`. It needs `MicroJava.jar` in the repository
 * root and a JDK on PATH, and it rewrites every golden - so re-record
 * deliberately, and read the diff.
 *
 * Three things about how it is written, all so that a re-record diff means
 * something and stays small enough to read:
 *
 * - **`timings` is zeroed.** It changes on every run, and leaving it real would
 *   bury a genuine change in wall-clock noise.
 * - **Object keys are sorted.** The `params` map of an `error` trace entry
 *   crosses the wire in whatever order the compiler's own map iterated, so
 *   `{type, message}` and `{message, type}` both occur - for the same parse of
 *   the same file. JSON key order carries no meaning, but it made every
 *   re-record produce a hundred-line diff with no change in it.
 * - **One array element per line.** A trace is thousands of small uniform
 *   records; giving each field its own line spent 88k lines on 1.3 MB and made
 *   a single changed entry read as a change buried in a 24-line block. One
 *   entry per line is 18x fewer lines and a one-line diff per changed entry.
 */
import * as fs from 'fs';
import * as path from 'path';

import { AdapterConnection } from '../adapter/connection';
import { AnalyzeResult } from '../adapter/protocol';

// out/tools/recordGoldens.js -> the repository root.
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const ADAPTER_JAR = path.join(REPO_ROOT, 'mjlsp', 'mjlsp.jar');
const COMPILER_JAR = path.join(REPO_ROOT, 'MicroJava.jar');
const FIXTURE_DIR = path.join(REPO_ROOT, 'test-fixtures');
const GOLDEN_DIR = path.join(FIXTURE_DIR, 'adapter');

/**
 * The five course and hand-written fixtures, plus three damaged ones.
 *
 * The damaged three are the point rather than a bonus: goto-definition has to
 * work while the file is being typed, so a join measured only on a clean parse
 * would prove nothing about the case it is actually used in.
 */
export const GOLDEN_FIXTURES = [
    'prims.mj',
    'test.mj',
    'Valid.mj',
    'SyntaxError.mj',
    'SemanticError.mj',
    'Garbage.mj',
    'HalfWritten.mj',
    'Panic.mj',
];

/** The golden for a fixture, by fixture file name. */
export function goldenPath(fixture: string): string {
    return path.join(GOLDEN_DIR, `${fixture.replace(/\.mj$/, '')}.json`);
}

/**
 * Pretty-prints, but keeps each array element on a single line.
 *
 * The goldens are mostly long arrays of small uniform records - trace entries
 * and tokens - so this is the format that makes a diff legible: one changed
 * entry is one changed line.
 */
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

/** Rebuilds a value with every object's keys in sorted order. */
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

async function main(): Promise<void> {
    for (const required of [ADAPTER_JAR, COMPILER_JAR]) {
        if (!fs.existsSync(required)) {
            throw new Error(`cannot record goldens: ${required} is missing`);
        }
    }
    fs.mkdirSync(GOLDEN_DIR, { recursive: true });

    const adapter = AdapterConnection.start({
        adapterJar: ADAPTER_JAR,
        compilerPath: COMPILER_JAR,
        onStderr: (chunk) => process.stderr.write(chunk),
    });

    try {
        for (const fixture of GOLDEN_FIXTURES) {
            const source = fs.readFileSync(path.join(FIXTURE_DIR, fixture), 'utf8');
            const result: AnalyzeResult = await adapter.analyze({ path: fixture, source });
            result.timings = { parseMs: 0, totalMs: 0 };

            fs.writeFileSync(goldenPath(fixture), `${format(canonical(result))}\n`, 'utf8');
            process.stdout.write(
                `${fixture}: ${result.errorCount} errors, ${result.tokens.length} tokens, ` +
                    `${result.trace.length} trace entries\n`,
            );
        }
    } finally {
        await adapter.shutdown();
    }
}

main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
    process.exitCode = 1;
});
