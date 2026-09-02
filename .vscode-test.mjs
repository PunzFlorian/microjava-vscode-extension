import * as os from 'os';
import * as path from 'path';
import { defineConfig } from '@vscode/test-cli';

// VS Code opens a unix socket under --user-data-dir, and a socket path may not
// exceed ~104 bytes. The default is inside the repo, which is already too long
// for a checkout a few directories deep, so keep it short and out of the tree.
const userDataDir = path.join(os.homedir(), '.microjava-vscode-test');

export default defineConfig({
  files: 'out/test/integration/**/*.test.js',
  workspaceFolder: './test-fixtures',
  launchArgs: ['--user-data-dir', userDataDir],
  mocha: {
    ui: 'tdd',
    timeout: 60000
  }
});
