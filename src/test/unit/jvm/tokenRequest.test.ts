import * as assert from 'assert';
import { ChildProcess, spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { createMessageConnection, MessageConnection, StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node';

import { joinEntries } from '../../../adapter/protocol';
import { TIER_NOTIFICATION, TierState, TOKENS_REQUEST, TokensResponse } from '../../../shared/tier';
import { REPO_ROOT } from '../support/files';
import { ADAPTER_JAR, COMPILER_JAR, javaIsPresent } from '../support/jvm';

const SCANNER_ROW = path.join(REPO_ROOT, 'mjlsp', 'milestones', 'scanner');

const canRun = fs.existsSync(ADAPTER_JAR) && fs.existsSync(COMPILER_JAR) && fs.existsSync(SCANNER_ROW) && javaIsPresent();

/**
 * `microjava/tokens` end to end: the server process, the supervisor and a real adapter, on a
 * compiler at the Scanner row - the case the token view exists for, where diagnostics stay ANTLR's.
 */
suite('the token request', () => {

  let server: ChildProcess | undefined;
  let connection: MessageConnection | undefined;

  suiteSetup(function () {
    if (!canRun) {
      this.skip();
    }
  });

  teardown(() => {
    connection?.dispose();
    server?.kill();
  });

  test('at the Scanner row the server answers with the student\'s tokens', async function () {
    this.timeout(30000);
    server = spawn(process.execPath, [path.join(__dirname, '..', '..', '..', 'server', 'server.js'), '--stdio']);
    connection = createMessageConnection(new StreamMessageReader(server.stdout!), new StreamMessageWriter(server.stdin!));
    const tiers: TierState[] = [];
    connection.onNotification(TIER_NOTIFICATION, (state: TierState) => { tiers.push(state); });
    // The server asks the client to re-pull; this client has nothing to re-pull.
    connection.onRequest(() => null);
    connection.listen();

    const compilerPath = joinEntries([SCANNER_ROW, COMPILER_JAR]);
    await connection.sendRequest('initialize', {
      processId: process.pid,
      rootUri: null,
      capabilities: {},
      initializationOptions: { adapterJar: ADAPTER_JAR, compilerPath }
    });
    await connection.sendNotification('initialized', {});
    const uri = 'file:///w/P.mj';
    await connection.sendNotification('textDocument/didOpen', {
      textDocument: { uri, languageId: 'microjava', version: 3, text: 'program P # { }' }
    });

    const deadline = Date.now() + 20000;
    while (!tiers.some(state => state.milestone === 'scanner') && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.strictEqual(tiers.at(-1)?.milestone, 'scanner');
    assert.strictEqual(tiers.at(-1)?.tier, 'antlr', 'diagnostics stay with the grammar');

    const response = await connection.sendRequest<TokensResponse>(TOKENS_REQUEST, { uri });
    assert.ok('scan' in response, `expected tokens, got ${JSON.stringify(response)}`);
    assert.strictEqual(response.version, 3);
    assert.deepStrictEqual(response.scan.tokens.map(token => token.kind), ['program', 'ident', 'none', 'lbrace', 'rbrace', 'eof'], 'the rejected # is a none token, beside its error');
    assert.deepStrictEqual(response.scan.errors.map(error => error.code), ['INVALID_CHAR']);

    const closed = await connection.sendRequest<TokensResponse>(TOKENS_REQUEST, { uri: 'file:///w/Other.mj' });
    assert.ok('unavailable' in closed);
  });
});
