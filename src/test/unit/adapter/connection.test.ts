import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AdapterConnection } from '../../../adapter/connection';

suite('AdapterConnection', () => {
    let dir: string;

    suiteSetup(function () {
        if (process.platform === 'win32') {
            return this.skip();
        }
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mjlsp-fake-'));
    });

    suiteTeardown(() => {
        if (dir) {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    /** A stand-in `java` that reads nothing and answers nothing, like a JVM whose read loop is stuck. */
    function silentJava(): string {
        const script = path.join(dir, 'silent-java');
        fs.writeFileSync(script, '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 });
        return script;
    }

    test('shutdown kills a process that never answers', async function () {
        this.timeout(5000);
        const adapter = AdapterConnection.start({
            adapterJar: path.join(dir, 'mjlsp.jar'),
            compilerPath: path.join(dir, 'MicroJava.jar'),
            javaExecutable: silentJava(),
        });

        await adapter.shutdown(200);

        assert.strictEqual(adapter.hasExited, true);
    });
});
