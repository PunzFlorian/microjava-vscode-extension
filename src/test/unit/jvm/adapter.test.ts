import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { AdapterConnection } from '../../../adapter/connection';
import {
    AnalyzeResult,
    DEADLINE_EXCEEDED,
    isProtocolCompatible,
    LogNotification,
    missingEssentials,
    PROTOCOL_VERSION,
    ProbeResult,
    StatusNotification,
    SymbolInfo,
} from '../../../adapter/protocol';
import { AdapterSupervisor, SupervisorEvent } from '../../../adapter/supervisor';
import { symtabOf } from '../support/analyzeResult';
import { fixture, REPO_ROOT } from '../support/files';
import { ADAPTER_JAR, COMPILER_JAR, javaIsPresent } from '../support/jvm';

/** The real adapter round trip; needs the JVM and the gitignored compiler jar, skips otherwise. */
const canRun = fs.existsSync(ADAPTER_JAR) && fs.existsSync(COMPILER_JAR) && javaIsPresent();

suite('mjlsp adapter', () => {
    let adapter: AdapterConnection | undefined;
    const logs: LogNotification[] = [];
    const stderr: string[] = [];

    suiteSetup(function () {
        if (!canRun) {
            this.skip();
        }
        this.timeout(20000);
        adapter = AdapterConnection.start({
            adapterJar: ADAPTER_JAR,
            compilerPath: COMPILER_JAR,
            onLog: (notification) => logs.push(notification),
            onStderr: (chunk) => stderr.push(chunk),
        });
    });

    suiteTeardown(async function () {
        this.timeout(10000);
        await adapter?.shutdown();
    });

    test('the adapter starts and answers a probe', async function () {
        this.timeout(20000);
        const probe = await adapter!.probe();

        assert.strictEqual(probe.adapter.protocol, PROTOCOL_VERSION);
        assert.ok(isProtocolCompatible(probe), 'the adapter should speak this protocol version');
        assert.ok(probe.java.version.length > 0, 'the probe should report a Java version');
    });

    test('the probe recognises the reference compiler', async function () {
        this.timeout(20000);
        const probe: ProbeResult = await adapter!.probe();

        assert.strictEqual(probe.compiler.kind, 'jar');
        assert.strictEqual(probe.compiler.present, true);
        assert.deepStrictEqual(missingEssentials(probe), []);
        assert.strictEqual(probe.libraries.javassist, true, 'javassist backs the tracing loader');
        assert.strictEqual(probe.libraries.gson, true, 'gson serialises the trace');
        assert.deepStrictEqual(probe.warnings, []);
    });

    test('the probe reports the two tracing checks as not yet measured', async function () {
        this.timeout(20000);
        const probe = await adapter!.probe();

        // Both need a real load and a real parse, which arrives with the pipeline.
        // They are null rather than false so that "unknown" cannot be mistaken for
        // "this compiler cannot trace".
        assert.strictEqual(probe.tracing.parserLoads, null);
        assert.strictEqual(probe.tracing.traceNonEmpty, null);
    });

    test('the adapter sends notifications of its own', async function () {
        this.timeout(20000);
        await adapter!.probe();

        assert.ok(logs.length > 0, 'expected at least one mj/log notification');
        assert.ok(
            logs.some((entry) => entry.message.includes('mjlsp')),
            'the startup log names the adapter',
        );
    });

    test('an unknown method is refused, and the adapter stays up', async function () {
        this.timeout(20000);
        await assert.rejects(
            () => adapter!.request('mj/nonsense'),
            (error: { code?: number }) => error.code === -32601,
            'expected JSON-RPC method-not-found',
        );

        const probe = await adapter!.probe();
        assert.strictEqual(probe.adapter.protocol, PROTOCOL_VERSION);
    });

    test('mj/analyze without a source is refused as bad parameters', async function () {
        this.timeout(20000);
        await assert.rejects(
            () => adapter!.request('mj/analyze', { path: 'x.mj' }),
            (error: { code?: number }) => error.code === -32602,
            'expected JSON-RPC invalid-params, not a crash and not an empty answer',
        );
    });

    test('a deep probe measures both tracing checks', async function () {
        this.timeout(20000);
        const probe = await adapter!.probe(true);

        // The reference compiler must pass both: the parser loads, and parsing a
        // known-good program actually yields trace entries.
        assert.strictEqual(probe.tracing.parserLoads, true, probe.tracing.detail);
        assert.strictEqual(probe.tracing.traceNonEmpty, true, probe.tracing.detail);
        assert.ok((probe.tracing.traceEntries ?? 0) > 0, 'expected a non-empty trace');
    });

    test('nothing is written to stderr in a clean session', function () {
        assert.deepStrictEqual(stderr, [], 'stdout is the transport; stderr means trouble');
    });
});

suite('mjlsp adapter, misconfigured', () => {
    test('the JVM runs in a scratch directory of its own, removed when it exits', async function () {
        // The handout's TracingClassLoader writes every class it instruments into
        // the working directory, which would otherwise be the student's workspace
        // folder. Needs no compiler, so it runs wherever the adapter is built.
        if (!fs.existsSync(ADAPTER_JAR) || !javaIsPresent()) {
            this.skip();
        }
        this.timeout(20000);

        const adapter = AdapterConnection.start({
            adapterJar: ADAPTER_JAR,
            compilerPath: path.join(REPO_ROOT, 'NoSuchCompiler.jar'),
        });
        const scratch = adapter.workingDirectory;
        try {
            await adapter.probe();
            assert.notStrictEqual(scratch, process.cwd());
            assert.strictEqual(path.dirname(scratch), os.tmpdir());
            assert.ok(fs.statSync(scratch).isDirectory(), 'it exists while the JVM runs');
        } finally {
            await adapter.shutdown();
        }
        assert.strictEqual(fs.existsSync(scratch), false, 'and is gone once it has exited');
    });

    test('a compiler path that does not exist is reported, not thrown', async function () {
        if (!canRun) {
            this.skip();
        }
        this.timeout(20000);

        const adapter = AdapterConnection.start({
            adapterJar: ADAPTER_JAR,
            compilerPath: path.join(REPO_ROOT, 'NoSuchCompiler.jar'),
        });
        try {
            const probe = await adapter.probe();
            assert.strictEqual(probe.compiler.kind, 'missing');
            assert.strictEqual(probe.compiler.present, false);
            assert.ok(probe.warnings.length > 0, 'a missing compiler should warn');
            assert.deepStrictEqual(probe.classes, {}, 'nothing can be inspected without a compiler');
        } finally {
            await adapter.shutdown();
        }
    });
});

suite('mjlsp analyze', () => {
    let adapter: AdapterConnection | undefined;

    suiteSetup(function () {
        if (!canRun) {
            this.skip();
        }
        this.timeout(20000);
        adapter = AdapterConnection.start({
            adapterJar: ADAPTER_JAR,
            compilerPath: COMPILER_JAR,
        });
    });

    suiteTeardown(async function () {
        this.timeout(10000);
        await adapter?.shutdown();
    });

    test('a valid course program analyses clean, with a trace and a symbol table', async function () {
        this.timeout(20000);
        const result: AnalyzeResult = await adapter!.analyze({
            path: 'test.mj',
            source: fixture('test.mj'),
        });

        assert.deepStrictEqual(result.errors, []);
        assert.strictEqual(result.errorCount, 0);
        assert.ok(result.tokens.length > 100, `expected a token stream, got ${result.tokens.length}`);
        assert.ok(result.trace.length > 100, `expected a trace, got ${result.trace.length}`);
        assert.strictEqual(symtabOf(result).program?.kind, 'Prog');
        assert.deepStrictEqual(result.messageWarnings, []);
    });

    test('the trace arrives as structured entries linked by `in`, not by a parent pointer', async function () {
        this.timeout(20000);
        const result = await adapter!.analyze({ path: 'Valid.mj', source: fixture('Valid.mj') });

        const byName = new Map(result.trace.map((entry) => [entry.name, entry]));
        const roots = result.trace.filter((entry) => entry.in === null || entry.in === undefined);
        assert.ok(roots.length > 0, 'expected at least one entry with no enclosing rule');

        // Every `in` must name an entry that is actually present, or the tree
        // cannot be rebuilt on this side - which is the whole point of using `in`.
        const dangling = result.trace.filter((entry) => entry.in && !byName.has(entry.in));
        assert.deepStrictEqual(
            dangling.map((entry) => entry.name),
            [],
        );

        // Enter and exit come in pairs on a parse the reference compiler completes.
        const enters = result.trace.filter((entry) => entry.operation === 'enter').length;
        const exits = result.trace.filter((entry) => entry.operation === 'exit').length;
        assert.strictEqual(enters, exits, 'expected a balanced trace on a clean parse');
    });

    test('a semantic error is reported with its enum code and position', async function () {
        this.timeout(20000);
        const result = await adapter!.analyze({
            path: 'SemanticError.mj',
            source: fixture('SemanticError.mj'),
        });

        assert.strictEqual(result.errorCount, 1);
        const [error] = result.errors;
        assert.strictEqual(error.code, 'NOT_FOUND');
        assert.strictEqual(error.argument, 'undefinedVar');
        assert.strictEqual(error.line, 6);
        assert.ok(error.message.includes('undefinedVar'), error.message);
    });

    test('a syntax error is reported, and the trace still describes the parse', async function () {
        this.timeout(20000);
        const result = await adapter!.analyze({
            path: 'SyntaxError.mj',
            source: fixture('SyntaxError.mj'),
        });

        assert.ok(result.errorCount > 0, 'a missing semicolon must be reported');
        assert.ok(
            result.errors.some((error) => error.code === 'TOKEN_EXPECTED'),
            JSON.stringify(result.errors),
        );
        assert.ok(result.trace.length > 0, 'a failed parse still produces a trace');
    });

    test('a lexical error is reported, which the trace alone could never show', async function () {
        this.timeout(20000);
        const result = await adapter!.analyze({
            path: 'Lexical.mj',
            // Only ssw.mj.impl.Parser is instrumented, so Scanner.error never
            // reaches the trace. This is why diagnostics come from Errors.
            source: 'program P int i; { void main ( ) { i = 99999999999; } }',
        });

        assert.ok(
            result.errors.some((error) => error.code === 'BIG_NUM'),
            JSON.stringify(result.errors),
        );
    });

    test('the symbol table nests fields, parameters and locals, and hides <clinit>', async function () {
        this.timeout(20000);
        const result = await adapter!.analyze({ path: 'test.mj', source: fixture('test.mj') });

        const globals = symtabOf(result).program?.members ?? [];
        const names = globals.map((symbol) => symbol.name);
        assert.ok(!names.includes('<clinit>'), 'the synthetic initialiser must not be a symbol');
        assert.ok(symtabOf(result).predeclared.includes('int'), symtabOf(result).predeclared.join(', '));

        const inner = globals.find((symbol) => symbol.name === 'Inner');
        assert.strictEqual(inner?.kind, 'Type');
        const fieldTypes = (inner?.members ?? []).map((field) => `${field.name}: ${field.type}`);
        assert.deepStrictEqual(fieldTypes, ['i: int', 'a: char[]', 'ch: char']);

        // A method carries its parameters and its locals in one list, parameters
        // first, because MicroJava has no block-level scope.
        const method = globals.find(
            (symbol): symbol is SymbolInfo => symbol.kind === 'Meth' && (symbol.parameterCount ?? 0) > 0,
        );
        if (method) {
            const parameters = (method.members ?? []).filter((member) => member.parameter === true);
            assert.strictEqual(parameters.length, method.parameterCount);
        }
    });

    test('a self-referential class does not take the adapter down', async function () {
        this.timeout(20000);
        // Struct.toString() recurses forever on this shape, so the adapter must
        // never call it. It is the canonical linked list.
        const result = await adapter!.analyze({
            path: 'SelfRef.mj',
            source: 'program P class Node { int val; Node next; } { void main ( ) { } }',
        });

        const node = (symtabOf(result).program?.members ?? []).find((symbol) => symbol.name === 'Node');
        const next = (node?.members ?? []).find((field) => field.name === 'next');
        assert.strictEqual(next?.type, 'Node');
    });

    test('the same adapter answers repeatedly, with no state carried between parses', async function () {
        this.timeout(20000);
        const first = await adapter!.analyze({ path: 'prims.mj', source: fixture('prims.mj') });
        const second = await adapter!.analyze({ path: 'test.mj', source: fixture('test.mj') });
        const third = await adapter!.analyze({ path: 'prims.mj', source: fixture('prims.mj') });

        assert.strictEqual(first.errorCount, 0);
        assert.strictEqual(second.errorCount, 0);
        assert.strictEqual(third.errorCount, 0);
        // Recorder.reset() is injected into parse(), so an interleaved compile
        // must reproduce the first trace exactly rather than accumulate.
        assert.strictEqual(third.trace.length, first.trace.length);
        assert.notStrictEqual(second.trace.length, first.trace.length);
    });

    test('recycling the class loader leaves the adapter usable', async function () {
        this.timeout(20000);
        const before = await adapter!.analyze({ path: 'Valid.mj', source: fixture('Valid.mj') });
        await adapter!.recycle();
        const after = await adapter!.analyze({ path: 'Valid.mj', source: fixture('Valid.mj') });

        assert.strictEqual(after.errorCount, before.errorCount);
        assert.strictEqual(after.trace.length, before.trace.length);
    });

    test('a shallow probe is answered while an analysis is in flight', async function () {
        this.timeout(20000);
        // Work runs on a worker thread, so the read loop stays answerable. Order is not asserted (flaky).
        const [analysis, probe] = await Promise.all([
            adapter!.analyze({ path: 'test.mj', source: fixture('test.mj') }),
            adapter!.probe(),
        ]);

        assert.strictEqual(analysis.errorCount, 0);
        assert.strictEqual(probe.adapter.protocol, PROTOCOL_VERSION);
    });

    test('a soft deadline is reported, and the analysis still answers', async function () {
        this.timeout(20000);
        // The adapter cannot abort a parse, so the deadline is a notification and
        // nothing else - this is the wire evidence for that. A fresh process is
        // used because the first analysis also builds the reflected message map,
        // which is the slowest one there is.
        const reports: StatusNotification[] = [];
        const slow = AdapterConnection.start({
            adapterJar: ADAPTER_JAR,
            compilerPath: COMPILER_JAR,
            onStatus: (notification) => reports.push(notification),
        });
        try {
            const result = await slow.analyze({
                path: 'test.mj',
                source: fixture('test.mj'),
                deadlineMs: 1,
            });

            assert.strictEqual(result.errorCount, 0, 'the deadline must not cancel the analysis');
            if (result.timings.totalMs <= 1) {
                this.skip(); // it genuinely beat its deadline; nothing to report
            }
            const exceeded = reports.filter((report) => report.state === DEADLINE_EXCEEDED);
            assert.strictEqual(exceeded.length, 1, JSON.stringify(reports));
            assert.strictEqual(exceeded[0].method, 'mj/analyze');
            assert.ok((exceeded[0].elapsedMs ?? 0) >= 1, JSON.stringify(exceeded[0]));
            assert.match(exceeded[0].detail ?? '', /cannot abort it/);
        } finally {
            await slow.shutdown();
        }
    });
});

suite('adapter supervision, against a real JVM', () => {
    let supervisor: AdapterSupervisor | undefined;
    const events: SupervisorEvent[] = [];

    suiteSetup(function () {
        if (!canRun) {
            this.skip();
        }
        supervisor = new AdapterSupervisor({
            adapterJar: ADAPTER_JAR,
            onEvent: (event) => events.push(event),
        });
    });

    suiteTeardown(async function () {
        this.timeout(20000);
        await supervisor?.dispose();
    });

    test('the supervisor answers through a process it started itself', async function () {
        this.timeout(30000);
        const result = await supervisor!.analyze(COMPILER_JAR, {
            path: 'test.mj',
            source: fixture('test.mj'),
        });

        assert.strictEqual(result.errorCount, 0);
        assert.ok(result.trace.length > 100);
        assert.strictEqual(supervisor!.runningCount, 1);
        assert.strictEqual(supervisor!.unavailableReason(COMPILER_JAR), null);
    });

    test('a queue of analyses comes back in order, through one process', async function () {
        this.timeout(30000);
        const paths = ['Valid.mj', 'prims.mj', 'test.mj', 'Valid.mj'];
        const results = await Promise.all(
            paths.map((name) => supervisor!.analyze(COMPILER_JAR, { path: name, source: fixture(name) })),
        );

        assert.deepStrictEqual(
            results.map((result) => result.path),
            paths,
        );
        // One class loader, one recorder: the same source has to give the same
        // trace whatever ran between the two.
        assert.strictEqual(results[3].trace.length, results[0].trace.length);
        assert.strictEqual(supervisor!.runningCount, 1, 'one compiler, one JVM');
    });

    test('two compiler paths get two JVMs', async function () {
        this.timeout(30000);
        // REPO_ROOT is a directory with no compiler classes in it, which is enough
        // to prove the keying: the process starts and the handshake passes, the
        // probe simply reports nothing useful in it.
        const probe = await supervisor!.probe(REPO_ROOT);

        assert.strictEqual(probe.compiler.kind, 'directory');
        assert.strictEqual(supervisor!.runningCount, 2, 'ClassPool.getDefault() is a static singleton');
    });

    test('the supervisor recycles the class loader on request', async function () {
        this.timeout(30000);
        const before = await supervisor!.analyze(COMPILER_JAR, {
            path: 'Valid.mj',
            source: fixture('Valid.mj'),
        });
        await supervisor!.recycle(COMPILER_JAR, 'the test asked');
        const after = await supervisor!.analyze(COMPILER_JAR, {
            path: 'Valid.mj',
            source: fixture('Valid.mj'),
        });

        assert.strictEqual(after.trace.length, before.trace.length);
        assert.ok(
            events.some((event) => event.kind === 'recycled' && /the test asked/.test(event.detail)),
            JSON.stringify(events.filter((event) => event.kind === 'recycled')),
        );
    });

    test('nothing was restarted or given up on along the way', function () {
        const trouble = events.filter(
            (event) => event.kind === 'restarted' || event.kind === 'unavailable' || event.kind === 'stderr',
        );
        assert.deepStrictEqual(trouble, [], 'the reference compiler should never need a restart');
    });
});
