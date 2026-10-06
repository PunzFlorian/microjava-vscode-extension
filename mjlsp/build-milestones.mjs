#!/usr/bin/env node
//
// Builds `mjlsp/milestones/<row>/` - one class directory per course milestone,
// structurally identical to a student's `target/classes`.
//
// Extract `ssw/*` out of `MicroJava.jar` and you have loose class files with no
// javassist and no gson, which is exactly the shape the adapter has to cope
// with. Then *delete* to make each row: no `ssw/mj/impl` at all is `nothing`,
// `Scanner.class` alone is `scanner`, and so on up. The jar is built from the
// author's own course submission, so the classes being deleted are a real
// student implementation rather than an institute reference - which is what
// makes the synthesis representative. Its limit is that it is *one* student's
// code, and the one every coupling in `Reflect` was developed against.
//
// The template classes are left in every row on purpose. Whether a student's
// build output contains them or picks them up from a dependency is not known
// and varies (open question 6 for the professor), and `Probe` looks for them
// across the whole classpath for that reason - so their presence here is not
// what any of these fixtures are testing.
//
// Skips with status 0 when `MicroJava.jar` is absent, the same contract as
// `build-stub.mjs` and `CompilerSelfTest`: the jar is gitignored, so a fresh
// clone must not fail here.

import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { COMPILER_JAR, IMPL, MJLSP, runner, skipUnless } from './build-common.mjs';

const MILESTONES = join(MJLSP, 'milestones');
const run = runner('milestones');

/**
 * Which of the student's four classes each row keeps.
 *
 * The rows are cumulative, in the order the course builds them. `Parser$1` and
 * the `Code$*` inner classes travel with their outer class: a row missing them
 * would fail to load for a reason that has nothing to do with the milestone.
 */
const ROWS = {
  nothing: [],
  scanner: ['Scanner'],
  parser: ['Scanner', 'Parser'],
  tab: ['Scanner', 'Parser', 'Tab'],
  code: ['Scanner', 'Parser', 'Tab', 'Code']
};

skipUnless(COMPILER_JAR, 'milestones');

rmSync(MILESTONES, { recursive: true, force: true });

// `unzip` writes the whole `ssw` tree; deleting afterwards is simpler than
// listing every entry to keep, and it is what makes the rows obviously
// cumulative rather than four independent extraction lists.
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
