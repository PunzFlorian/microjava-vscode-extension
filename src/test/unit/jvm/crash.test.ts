import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';

import { AdapterConnection } from '../../../adapter/connection';
import { AnalyzeResult } from '../../../adapter/protocol';
import { buildTraceTree } from '../../../adapter/trace';
import { AdapterSupervisor } from '../../../adapter/supervisor';
import { crashDiagnostic } from '../../../server/crashDiagnostic';
import { classDirectoriesOf, findJavaSource } from '../../../server/javaSource';
import { ADAPTER_JAR, javaIsPresent, STUB_JAR } from '../support/jvm';

/**
 * Crash handling against a parser that really throws: the stack survives javassist, the
 * unbalanced trace still shows the dying rule, and a crash is a resolved `mj/analyze` answer.
 * Skips when the gitignored stub jar is absent.
 */
const canRun = fs.existsSync(ADAPTER_JAR) && fs.existsSync(STUB_JAR) && javaIsPresent();

/** The stub throws one rule deep on seeing `crash`. Line 3, column 15. */
const CRASHES = 'program Boom {\n  void main() {\n    crash;\n  }\n}';
/** The same compiler, on a program it parses to the end. */
const TERMINATES = 'program Fine { void main() { } }';

suite('a compiler that throws', () => {
    let adapter: AdapterConnection | undefined;

    suiteSetup(function () {
        if (!canRun) {
            this.skip();
            return;
        }
        this.timeout(20000);
        adapter = AdapterConnection.start({ adapterJar: ADAPTER_JAR, compilerPath: STUB_JAR });
    });

    suiteTeardown(async function () {
        this.timeout(10000);
        await adapter?.shutdown();
    });

    async function crashed(): Promise<AnalyzeResult> {
        const result = await adapter!.analyze({ path: '/Boom.mj', source: CRASHES });
        assert.ok(result.crash, 'the stub did not throw; it is built to throw on `crash`');
        return result;
    }

    test('answers the request rather than rejecting it', async function () {
        this.timeout(20000);
        const result = await crashed();
        assert.strictEqual(result.crash?.exception, 'java.lang.NullPointerException');
    });

    /** A wrong or missing line would send the student to the wrong line of their Java. */
    test('reports the real line of the compiler class that threw', async function () {
        this.timeout(20000);
        const result = await crashed();
        const top = result.crash!.frames[0];

        assert.strictEqual(top.className, 'ssw.mj.impl.Parser');
        assert.strictEqual(top.methodName, 'Statement');
        assert.strictEqual(top.fileName, 'Parser.java');
        assert.ok(typeof top.line === 'number' && top.line > 0, `no line number: ${top.line}`);
        assert.strictEqual(top.compiler, true);
    });

    test("marks the adapter's own frames as not the compiler's", async function () {
        this.timeout(20000);
        const result = await crashed();
        const adapterFrames = result.crash!.frames.filter((frame) => frame.className.startsWith('mjlsp.'));
        assert.ok(adapterFrames.length > 0, 'the adapter is on the stack; it called the parser');
        assert.ok(
            adapterFrames.every((frame) => !frame.compiler),
            'an adapter frame was claimed as compiler code',
        );
    });

    /**
     * Not incidental: the whole reason a crash is a result. Nothing here
     * survives a rejected request.
     */
    test('still reports the token stream, which an independent scan produced', async function () {
        this.timeout(20000);
        const result = await crashed();
        assert.ok(result.tokens.length > 0, 'the tokens came from a scanner pass of their own');
    });

    test('still reports a trace, unbalanced where the exception unwound', async function () {
        this.timeout(20000);
        const result = await crashed();
        const tree = buildTraceTree(result.trace);

        assert.ok(result.trace.length > 0, 'the trace was readable after the throw');
        assert.strictEqual(tree.balanced, false, 'a rule that threw cannot have recorded its exit');
        assert.ok(tree.unclosed.length > 0);
    });

    /**
     * End to end, on the real thing: the sentence the student reads.
     */
    test('becomes a diagnostic naming the rule and the line of the .mj file', async function () {
        this.timeout(20000);
        const diagnostic = crashDiagnostic(await crashed());
        assert.ok(diagnostic);
        const headline = String(diagnostic.message).split('\n')[0];

        assert.match(
            headline,
            /^NullPointerException at Parser\.java:\d+ while parsing Statement \(Boom\.mj:3\)$/,
            headline,
        );
        // `crash` is the third line's first token, at column 5.
        assert.deepStrictEqual(diagnostic.range.start, { line: 2, character: 4 });
    });

    /** The crashing frame resolves to a real `.java` beside a real `target/classes` layout. */
    test('resolves the crashing frame to a real .java file beside the classes', async function () {
        this.timeout(20000);
        const result = await crashed();

        const project = fs.mkdtempSync(path.join(os.tmpdir(), 'mj-crash-'));
        try {
            const classes = path.join(project, 'target', 'classes');
            const sources = path.join(project, 'src', 'main', 'java', 'ssw', 'mj', 'impl');
            fs.mkdirSync(classes, { recursive: true });
            fs.mkdirSync(sources, { recursive: true });
            const parserSource = path.join(sources, 'Parser.java');
            fs.writeFileSync(parserSource, 'package ssw.mj.impl;\n');

            // The classpath the student would actually have: their own classes, the
            // reference jar behind them. Only the first can hold sources.
            const classpath = [classes, STUB_JAR].join(path.delimiter);
            const directories = classDirectoriesOf(classpath, (entry) => fs.statSync(entry).isDirectory());
            assert.deepStrictEqual(directories, [classes], 'the jar was searched for sources');

            const diagnostic = crashDiagnostic(result, {
                sourceUriOf: (frame) => {
                    const found = findJavaSource(frame, directories, {
                        exists: fs.existsSync,
                        join: path.join,
                        dirname: path.dirname,
                    });
                    return found ? pathToFileURL(found).toString() : null;
                },
            });

            const linked = diagnostic?.relatedInformation ?? [];
            assert.ok(linked.length > 0, 'the crashing frame did not resolve to a file');
            assert.strictEqual(linked[0].location.uri, pathToFileURL(parserSource).toString());
            // The frame's own line, zero-based, is where the student lands.
            assert.strictEqual(linked[0].location.range.start.line, result.crash!.frames[0].line! - 1);
        } finally {
            fs.rmSync(project, { recursive: true, force: true });
        }
    });

    /**
     * A compiler that crashed on one program is not a broken compiler: the next
     * keystroke may well fix it, and a process replaced on every throw would cost
     * a JVM start per keystroke for exactly the student debugging a crash.
     */
    test('is still usable for the next program', async function () {
        this.timeout(20000);
        await crashed();
        const after = await adapter!.analyze({ path: '/Fine.mj', source: TERMINATES });

        assert.strictEqual(after.crash, undefined);
        assert.deepStrictEqual(
            after.errors.map((error) => error.code),
            ['MAIN_NOT_FOUND'],
        );
    });

    /** A handout Parser constructor builds Tab and Code: the student's code, so it can throw too. */
    test('a constructor that throws is a crash answer too, with the tokens', async function () {
        this.timeout(20000);
        const result = await adapter!.analyze({ path: '/Explode.mj', source: 'explode' });

        assert.strictEqual(result.crash?.exception, 'java.lang.IllegalStateException');
        assert.strictEqual(result.crash.frames[0].methodName, '<init>');
        assert.strictEqual(result.symtab, null);
        assert.deepStrictEqual(
            result.tokens.map((token) => token.kind),
            ['ident', 'eof'],
        );
    });

    /**
     * stdout is the protocol's transport, and a student's compiler runs in the
     * same JVM. A leftover `System.out.println` in their parser - the most
     * ordinary debugging there is - must land on stderr, not inside a frame.
     */
    test('a parser that prints to stdout does not corrupt the channel', async function () {
        this.timeout(20000);
        let stderr = '';
        const shouting = AdapterConnection.start({
            adapterJar: ADAPTER_JAR,
            compilerPath: STUB_JAR,
            onStderr: (chunk) => {
                stderr += chunk;
            },
        });
        try {
            const result = await shouting.analyze({
                path: '/Shout.mj',
                source: 'program Shout { void main() { shout; } }',
            });
            assert.deepStrictEqual(
                result.errors.map((error) => error.code),
                ['MAIN_NOT_FOUND'],
            );
            const after = await shouting.analyze({ path: '/Fine.mj', source: TERMINATES });
            assert.strictEqual(after.crash, undefined, 'and the next request is still framed');
            assert.match(stderr, /debug: saw shout/, 'the output went to stderr');
        } finally {
            await shouting.shutdown().catch(() => {});
        }
    });

    /**
     * Through the supervisor, which is the path the editor actually takes. It
     * recycles the class loader after an unbalanced trace - a crash leaves one by
     * construction - and that must not turn into a failure the tier sees.
     */
    suite('through the supervisor', () => {
        test('resolves, and the compiler keeps answering afterwards', async function () {
            this.timeout(40000);
            const supervisor = new AdapterSupervisor({ adapterJar: ADAPTER_JAR });
            try {
                const result = await supervisor.analyze(STUB_JAR, { path: '/Boom.mj', source: CRASHES });
                assert.ok(result.crash, 'the crash came back as a result');

                const after = await supervisor.analyze(STUB_JAR, { path: '/Fine.mj', source: TERMINATES });
                assert.strictEqual(after.crash, undefined);
            } finally {
                await supervisor.dispose();
            }
        });
    });
});
