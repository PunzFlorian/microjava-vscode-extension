// Shared by the build-*.mjs fixture scripts.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MJLSP = dirname(fileURLToPath(import.meta.url));
export const ROOT = dirname(MJLSP);
export const COMPILER_JAR = join(ROOT, 'MicroJava.jar');
/** The student's four classes, in course order. */
export const IMPL = ['Scanner', 'Parser', 'Tab', 'Code'];

/** A runner that fails loudly with the tool's own output, prefixed for the log. */
export function runner(prefix) {
  return (command, args, cwd = ROOT) => {
    const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
    if (result.error) {
      console.error(`${prefix}: cannot run ${command}: ${result.error.message}`);
      process.exit(1);
    }
    if (result.status !== 0) {
      console.error(`${prefix}: ${command} failed:`);
      console.error(result.stdout + result.stderr);
      process.exit(1);
    }
    return result.stdout;
  };
}

/** Exits 0 when a gitignored input is absent, so a fresh clone does not fail. */
export function skipUnless(file, prefix) {
  if (!existsSync(file)) {
    console.log(`${prefix}: ${file.slice(ROOT.length + 1)} is absent, skipping.`);
    process.exit(0);
  }
}
