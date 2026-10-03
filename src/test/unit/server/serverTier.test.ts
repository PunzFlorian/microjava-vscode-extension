import * as assert from 'assert';
import { ChildProcess, spawn } from 'child_process';
import * as path from 'path';
import { createMessageConnection, MessageConnection, StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node';
import { COMPILER_PATH_NOTIFICATION, TIER_NOTIFICATION, TierState } from '../../../shared/tier';

/**
 * The language server as its own process, spoken to the way the client does.
 *
 * `compilerTier.test.ts` pins what the tier publishes; this pins that the
 * publication reaches anyone. Found by the acceptance run: with no compiler,
 * the only `microjava/tier` the server ever sent went out *during*
 * `initialize`, before the client could receive it, and the client's own
 * `compilerPath` notification right after carried the same answer, so
 * `publish` dropped it as unchanged. The status bar item never appeared - for
 * exactly the student with no compiler, the one it exists for.
 */
suite('the language server process', () => {

  let server: ChildProcess | undefined;
  let connection: MessageConnection | undefined;

  teardown(() => {
    connection?.dispose();
    server?.kill();
    server = undefined;
    connection = undefined;
  });

  test('with no compiler, the tier is announced after initialize', async function () {
    this.timeout(15000);

    server = spawn(process.execPath, [path.join(__dirname, '..', '..', '..', 'server', 'server.js'), '--stdio']);
    connection = createMessageConnection(
      new StreamMessageReader(server.stdout!),
      new StreamMessageWriter(server.stdin!)
    );

    let initialized = false;
    const afterInitialize: TierState[] = [];
    connection.onNotification(TIER_NOTIFICATION, (state: TierState) => {
      if (initialized) {
        afterInitialize.push(state);
      }
    });
    connection.listen();

    const searched = [path.join(path.sep, 'nowhere', 'MicroJava.jar')];
    // The adapter is started lazily, on the first probe, and with no compiler
    // there is none - so a path that does not exist is never touched.
    await connection.sendRequest('initialize', {
      processId: process.pid,
      rootUri: null,
      capabilities: {},
      initializationOptions: { adapterJar: path.join(path.sep, 'nowhere', 'mjlsp.jar'), compilerPath: null, searched }
    });
    initialized = true;
    await connection.sendNotification('initialized', {});
    // What the client sends straight after starting, with the same answer.
    await connection.sendNotification(COMPILER_PATH_NOTIFICATION, { compilerPath: null, searched });

    const deadline = Date.now() + 5000;
    while (afterInitialize.length === 0 && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }

    assert.ok(afterInitialize.length > 0, 'no microjava/tier reached the client after initialize');
    const state = afterInitialize[afterInitialize.length - 1];
    assert.strictEqual(state.tier, 'antlr');
    assert.match(state.detail, /looked in .*MicroJava\.jar/);
  });
});
