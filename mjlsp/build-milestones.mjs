#!/usr/bin/env node
// Builds `mjlsp/milestones/<row>/`: MicroJava.jar's `ssw/*` classes, with impl classes deleted per
// course milestone, mimicking a student's `target/classes`. Skips (exit 0) when the gitignored jar is absent.

import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { COMPILER_JAR, IMPL, MJLSP, runner, skipUnless } from './build-common.mjs';

const MILESTONES = join(MJLSP, 'milestones');
const run = runner('milestones');

/** Which of the four impl classes each (cumulative) row keeps; inner classes go with their outer. */
const ROWS = {
  nothing: [],
  scanner: ['Scanner'],
  parser: ['Scanner', 'Parser'],
  tab: ['Scanner', 'Parser', 'Tab'],
  code: ['Scanner', 'Parser', 'Tab', 'Code']
};

skipUnless(COMPILER_JAR, 'milestones');

rmSync(MILESTONES, { recursive: true, force: true });

for (const [row, keep] of Object.entries(ROWS)) {
  const dir = join(MILESTONES, row);
  mkdirSync(dir, { recursive: true });
  run('unzip', ['-q', '-o', COMPILER_JAR, 'ssw/*'], dir);

  // Inner classes (`Parser$1`, `Code$OpCode`) go with their outer class.
  const impl = join(dir, 'ssw', 'mj', 'impl');
  const drop = IMPL.filter(name => !keep.includes(name));
  for (const file of readdirSync(impl)) {
    if (drop.some(name => file === `${name}.class` || file.startsWith(`${name}$`))) {
      rmSync(join(impl, file));
    }
  }
  const remaining = readdirSync(impl).join(' ');
  console.log(`milestones: ${row.padEnd(8)} ${remaining || '(no impl classes)'}`);
}

console.log(`milestones: ${MILESTONES}`);
