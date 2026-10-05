/**
 * Records real `mj/analyze` responses into `goldens/`.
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
 * - **A crash's non-compiler frame lines are zeroed**, for exactly the reason
 *   `timings` is. Those frames are the adapter's own - `Pipeline.analyze`,
 *   `Worker.submit` - so editing any file in `mjlsp/` would otherwise rewrite
 *   the golden and bury a real change. The frames themselves stay, because
 *   which ones are the compiler's is the thing under test; only their line
 *   numbers go, and those are the adapter's business rather than the
 *   student's.
 *
 * **The crash fixtures are recorded against `mjlsp/stub-compiler.jar`**, not
 * the reference compiler, because the reference parser cannot be made to
 * throw. That is the only reason a second compiler appears here, and it is
 * still a real recording: a real parser, really instrumented, really throwing.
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

/**
 * Fixtures recorded against the stub compiler, which throws on `crash`.
 *
 * Separate from the list above because they need a different compiler, and a
 * different one because the reference parser recovers from everything rather
 * than throwing - so there is no way to record a crash from it.
 */
export const CRASH_FIXTURES = [
    'Crashes.mj',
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

/**
 * Removes what changes between runs without the compiler having said anything
 * different: wall-clock timings, and the line numbers of the adapter's own
 * stack frames.
 */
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
    // A second process, because one JVM serves exactly one compiler: javassist's
    // ClassPool is a static singleton and the second `ssw.mj.impl.Parser` loaded
    // into a JVM silently inherits the first one's instrumented bytecode.
    await record(STUB_JAR, CRASH_FIXTURES);
}

main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
    process.exitCode = 1;
});
