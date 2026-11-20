import * as assert from 'assert';
import { ChildProcess, spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { CompletionItem } from 'vscode-languageserver';
import {
    createMessageConnection,
    MessageConnection,
    StreamMessageReader,
    StreamMessageWriter,
} from 'vscode-jsonrpc/node';

import { joinEntries } from '../../../adapter/protocol';
import {
    ANALYSED_NOTIFICATION,
    BYTECODE_REQUEST,
    BytecodeResponse,
    DERIVATION_REQUEST,
    DerivationResponse,
    TIER_NOTIFICATION,
    TierState,
    TOKENS_REQUEST,
    TokensResponse,
} from '../../../shared/tier';
import { REPO_ROOT } from '../support/files';
import { ADAPTER_JAR, COMPILER_JAR, javaIsPresent } from '../support/jvm';

const SCANNER_ROW = path.join(REPO_ROOT, 'mjlsp', 'milestones', 'scanner');
const PARSER_ROW = path.join(REPO_ROOT, 'mjlsp', 'milestones', 'parser');
const TAB_ROW = path.join(REPO_ROOT, 'mjlsp', 'milestones', 'tab');
const CODE_ROW = path.join(REPO_ROOT, 'mjlsp', 'milestones', 'code');

function canRun(row: string): boolean {
    return fs.existsSync(ADAPTER_JAR) && fs.existsSync(COMPILER_JAR) && fs.existsSync(row) && javaIsPresent();
}

/** The server process over stdio, the supervisor and a real adapter; resolves once the probe has put the compiler at `row`. */
async function startServer(
    compilerPath: string,
    row: string,
): Promise<{ server: ChildProcess; connection: MessageConnection; tiers: TierState[] }> {
    const server = spawn(process.execPath, [path.join(__dirname, '..', '..', '..', 'server', 'server.js'), '--stdio']);
    const connection = createMessageConnection(
        new StreamMessageReader(server.stdout!),
        new StreamMessageWriter(server.stdin!),
    );
    const tiers: TierState[] = [];
    connection.onNotification(TIER_NOTIFICATION, (state: TierState) => {
        tiers.push(state);
    });
    // The server asks the client to re-pull; this client has nothing to re-pull.
    connection.onRequest(() => null);
    connection.listen();

    await connection.sendRequest('initialize', {
        processId: process.pid,
        rootUri: null,
        capabilities: {},
        initializationOptions: { adapterJar: ADAPTER_JAR, compilerPath },
    });
    await connection.sendNotification('initialized', {});
    const deadline = Date.now() + 20000;
    while (!tiers.some((state) => state.milestone === row) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.strictEqual(tiers.at(-1)?.milestone, row);
    return { server, connection, tiers };
}

/**
 * `microjava/tokens` end to end, on a compiler at the Scanner row - the case the token view
 * exists for, where diagnostics stay ANTLR's.
 */
suite('the token request', () => {
    let server: ChildProcess | undefined;
    let connection: MessageConnection | undefined;

    suiteSetup(function () {
        if (!canRun(SCANNER_ROW)) {
            this.skip();
        }
    });

    teardown(() => {
        connection?.dispose();
        server?.kill();
    });

    test("at the Scanner row the server answers with the student's tokens", async function () {
        this.timeout(30000);
        let tiers: TierState[];
        ({ server, connection, tiers } = await startServer(joinEntries([SCANNER_ROW, COMPILER_JAR]), 'scanner'));
        const uri = 'file:///w/P.mj';
        await connection.sendNotification('textDocument/didOpen', {
            textDocument: { uri, languageId: 'microjava', version: 3, text: 'program P # { }' },
        });
        assert.strictEqual(tiers.at(-1)?.tier, 'antlr', 'diagnostics stay with the grammar');

        const response = await connection.sendRequest<TokensResponse>(TOKENS_REQUEST, { uri });
        assert.ok('scan' in response, `expected tokens, got ${JSON.stringify(response)}`);
        assert.strictEqual(response.version, 3);
        assert.deepStrictEqual(
            response.scan.tokens.map((token) => token.kind),
            ['program', 'ident', 'none', 'lbrace', 'rbrace', 'eof'],
            'the rejected # is a none token, beside its error',
        );
        assert.deepStrictEqual(
            response.scan.errors.map((error) => error.code),
            ['INVALID_CHAR'],
        );

        const closed = await connection.sendRequest<TokensResponse>(TOKENS_REQUEST, { uri: 'file:///w/Other.mj' });
        assert.ok('unavailable' in closed);
    });
});

/** `microjava/derivation` end to end at the `parser` row, the lowest that has a tree. */
suite('the derivation request', () => {
    let server: ChildProcess | undefined;
    let connection: MessageConnection | undefined;

    suiteSetup(function () {
        if (!canRun(PARSER_ROW)) {
            this.skip();
        }
    });

    teardown(() => {
        connection?.dispose();
        server?.kill();
    });

    test("pending until the analysis lands, announced, then the student's parser calls", async function () {
        this.timeout(30000);
        ({ server, connection } = await startServer(joinEntries([PARSER_ROW, COMPILER_JAR]), 'parser'));
        const analysed = new Promise<string>((resolve) =>
            connection!.onNotification(ANALYSED_NOTIFICATION, (notification: { uri: string }) =>
                resolve(notification.uri),
            ),
        );
        const uri = 'file:///w/P.mj';
        await connection.sendNotification('textDocument/didOpen', {
            textDocument: { uri, languageId: 'microjava', version: 1, text: 'program P { void main () { } }' },
        });

        assert.deepStrictEqual(await connection.sendRequest<DerivationResponse>(DERIVATION_REQUEST, { uri }), {
            pending: true,
        });
        // A diagnostics pull is what schedules the analysis.
        await connection.sendRequest('textDocument/diagnostic', { textDocument: { uri } });
        assert.strictEqual(await analysed, uri);

        const response = await connection.sendRequest<DerivationResponse>(DERIVATION_REQUEST, { uri });
        assert.ok('analysis' in response, `expected a tree, got ${JSON.stringify(response)}`);
        assert.strictEqual(response.version, 1);
        const rules = response.analysis.trace.filter((entry) => entry.type === 'custom' && entry.operation === 'enter');
        assert.deepStrictEqual(rules.map((entry) => entry.name.split('$')[0]).slice(0, 2), ['Program', 'MethodDecl']);
    });
});

/** `microjava/bytecode` end to end at the `code` row: the student's code, methods joined to their names in the source. */
suite('the bytecode request', () => {
    let server: ChildProcess | undefined;
    let connection: MessageConnection | undefined;

    suiteSetup(function () {
        if (!canRun(CODE_ROW)) {
            this.skip();
        }
    });

    teardown(() => {
        connection?.dispose();
        server?.kill();
    });

    test("each method's start address, its name in the source, and the decoded instructions", async function () {
        this.timeout(30000);
        ({ server, connection } = await startServer(joinEntries([CODE_ROW, COMPILER_JAR]), 'code'));
        const analysed = new Promise<string>((resolve) =>
            connection!.onNotification(ANALYSED_NOTIFICATION, (notification: { uri: string }) =>
                resolve(notification.uri),
            ),
        );
        const uri = 'file:///w/P.mj';
        const text = 'program P\n{\n  void foo () { }\n  void main () { foo(); }\n}';
        await connection.sendNotification('textDocument/didOpen', {
            textDocument: { uri, languageId: 'microjava', version: 1, text },
        });
        await connection.sendRequest('textDocument/diagnostic', { textDocument: { uri } });
        assert.strictEqual(await analysed, uri);

        const response = await connection.sendRequest<BytecodeResponse>(BYTECODE_REQUEST, { uri });
        assert.ok('code' in response && !('error' in response.code), `expected code, got ${JSON.stringify(response)}`);
        assert.deepStrictEqual(
            response.methods.map((method) => [method.name, method.at]),
            [
                ['foo', { line: 2, character: 7 }],
                ['main', { line: 3, character: 7 }],
            ],
        );
        const main = response.methods[1].adr;
        assert.strictEqual(main, response.code.mainpc);
        // main's first call is the static initialiser's; foo's comes after.
        const calls = response.code.instructions.filter(
            (instruction) => instruction.adr > main && instruction.text.startsWith('call'),
        );
        assert.ok(
            calls.some((call) => call.text.endsWith(`(=${response.methods[0].adr})`)),
            `main calls foo: ${JSON.stringify(calls)}`,
        );

        // Edited but not analysed yet: the code stays, the source positions do not.
        await connection.sendNotification('textDocument/didChange', {
            textDocument: { uri, version: 2 },
            contentChanges: [{ text: `\n${text}` }],
        });
        const stale = await connection.sendRequest<BytecodeResponse>(BYTECODE_REQUEST, { uri });
        assert.ok('code' in stale);
        assert.deepStrictEqual(
            stale.methods.map((method) => method.at),
            [null, null],
        );
    });
});

/** Scoped completion end to end at the `tab` row: scopes from the compiler, kept across a broken edit. */
suite('completion over the compiler', () => {
    let server: ChildProcess | undefined;
    let connection: MessageConnection | undefined;

    suiteSetup(function () {
        if (!canRun(TAB_ROW)) {
            this.skip();
        }
    });

    teardown(() => {
        connection?.dispose();
        server?.kill();
    });

    test('fields of a class and of a singleton, from the last good analysis while the buffer is broken', async function () {
        this.timeout(30000);
        ({ server, connection } = await startServer(joinEntries([TAB_ROW, COMPILER_JAR]), 'tab'));
        const uri = 'file:///w/P.mj';
        const lines = [
            'program P',
            '  class Node { int val; Node next; }',
            '  singleton Cfg { int width; }',
            '  Node head;',
            '{',
            '  void main () int i; {',
            '    ',
            '  }',
            '}',
        ];
        await connection.sendNotification('textDocument/didOpen', {
            textDocument: { uri, languageId: 'microjava', version: 1, text: lines.join('\n') },
        });

        // A diagnostics pull is what schedules the analysis; keep pulling until completion answers from it.
        const complete = (character: number) =>
            connection!.sendRequest<CompletionItem[]>('textDocument/completion', {
                textDocument: { uri },
                position: { line: 6, character },
            });
        const deadline = Date.now() + 20000;
        let items: CompletionItem[] = [];
        while (Date.now() < deadline) {
            await connection.sendRequest('textDocument/diagnostic', { textDocument: { uri } });
            items = await complete(4);
            if (items.find((item) => item.label === 'head')?.detail === 'Node') {
                break;
            }
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        assert.strictEqual(
            items.find((item) => item.label === 'head')?.detail,
            'Node',
            'the global, typed by the compiler',
        );
        assert.strictEqual(items.find((item) => item.label === 'i')?.detail, 'int');

        const edit = async (version: number, text: string) => {
            await connection!.sendNotification('textDocument/didChange', {
                textDocument: { uri, version },
                contentChanges: [{ text: lines.map((line, i) => (i === 6 ? `    ${text}` : line)).join('\n') }],
            });
            await connection!.sendRequest('textDocument/diagnostic', { textDocument: { uri } });
            return (await complete(4 + text.length)).map((item) => item.label).sort();
        };
        assert.deepStrictEqual(await edit(2, 'head.'), ['next', 'val']);
        assert.deepStrictEqual(
            await edit(3, 'Cfg.'),
            ['width'],
            "the singleton's fields, which only the adapter's members carry",
        );
    });
});

/** Definition, references and hover end to end at the `tab` row: only from an analysis of the buffer as it is (#39). */
suite('resolution over the compiler', () => {
    let server: ChildProcess | undefined;
    let connection: MessageConnection | undefined;

    suiteSetup(function () {
        if (!canRun(TAB_ROW)) {
            this.skip();
        }
    });

    teardown(() => {
        connection?.dispose();
        server?.kill();
    });

    test('an edit the compiler has not analysed yet gives no answer rather than one from old positions', async function () {
        this.timeout(30000);
        ({ server, connection } = await startServer(joinEntries([TAB_ROW, COMPILER_JAR]), 'tab'));
        const uri = 'file:///w/P.mj';
        const text = 'program P\n  int a, b;\n{\n  void main () { a = b; }\n}';
        await connection.sendNotification('textDocument/didOpen', {
            textDocument: { uri, languageId: 'microjava', version: 1, text },
        });

        // `b` in `a = b;` is 4:22.
        const ask = (method: string) =>
            connection!.sendRequest<unknown>(method, {
                textDocument: { uri },
                position: { line: 3, character: 21 },
                context: { includeDeclaration: true },
            });
        const deadline = Date.now() + 20000;
        let definition: unknown = null;
        while (!definition && Date.now() < deadline) {
            await connection.sendRequest('textDocument/diagnostic', { textDocument: { uri } });
            definition = await ask('textDocument/definition');
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        assert.deepStrictEqual((definition as { range: { start: unknown } } | null)?.range.start, {
            line: 1,
            character: 9,
        });

        // Swapped declarations: with version 1's positions, 4:22 would still answer `b` at 2:10, now wrong.
        await connection.sendNotification('textDocument/didChange', {
            textDocument: { uri, version: 2 },
            contentChanges: [{ text: 'program P\n  int bb, a;\n{\n  void main () { a = bb; }\n}' }],
        });
        assert.strictEqual(await ask('textDocument/definition'), null);
        assert.deepStrictEqual(await ask('textDocument/references'), []);
        assert.strictEqual(await ask('textDocument/hover'), null);
    });
});
