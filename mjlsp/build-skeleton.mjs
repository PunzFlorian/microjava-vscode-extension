#!/usr/bin/env node
//
// Builds `mjlsp/skeleton/out/<state>/` - one class directory per point in a
// real student's semester, compiled from the course's own handout.
//
// The `milestones/` rows are cut out of a finished compiler by *deleting*
// classes. A real student never has a missing class: the skeleton ships all
// four `ssw.mj.impl` classes as compilable stubs, so their `target/classes`
// holds Scanner, Parser, Tab and Code from week one, and what changes from
// exercise to exercise is what those classes *do*. These states are that.
//
// Inputs, all under the gitignored `mjlsp/skeleton/` (the institute's code and
// one student's graded work - neither goes into git or the package):
//
//   MicroJavaSkeleton.zip       the handout as downloaded, which is `week0`
//   submissions/P-<n>.zip       the four impl files as submitted for exercise
//                               n, matched by basename wherever they sit
//
// Each `P-<n>` state is the skeleton with that submission's four files laid
// over `ssw/mj/impl` - the submissions are cumulative, so no state depends on
// another. Alongside the states, `lib/` holds the skeleton's own javassist and
// gson: a state plus those two jars is a student's classpath with no
// `MicroJava.jar` anywhere on it.
//
// Skips with status 0 when the skeleton zip is absent, the same contract as
// `build-milestones.mjs`: a fresh clone must not fail here. Submissions are
// optional; whichever are present get built.

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MJLSP = dirname(fileURLToPath(import.meta.url));
const SKELETON = join(MJLSP, 'skeleton');
const SKELETON_ZIP = join(SKELETON, 'MicroJavaSkeleton.zip');
const SUBMISSIONS = join(SKELETON, 'submissions');
const OUT = join(SKELETON, 'out');
const WORK = join(OUT, '.work');

const IMPL = ['Scanner', 'Parser', 'Tab', 'Code'];

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
  if (result.error) {
    console.error(`skeleton: cannot run ${command}: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`skeleton: ${command} failed:`);
    console.error(result.stdout + result.stderr);
    process.exit(1);
  }
  return result.stdout;
}

function javaSources(dir) {
  return readdirSync(dir, { recursive: true })
    .filter(entry => entry.endsWith('.java'))
    .map(entry => join(dir, entry));
}

if (!existsSync(SKELETON_ZIP)) {
  console.log('skeleton: MicroJavaSkeleton.zip is absent, skipping.');
  process.exit(0);
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(WORK, { recursive: true });

run('unzip', ['-q', '-o', SKELETON_ZIP, '-d', join(WORK, 'handout')], OUT);
// The zip's top folder is `MicroJavaSkeleton/`, and the sources sit under a
// folder with a space in its name. Found rather than hard-coded, so a handout
// that renames either still builds.
const handout = join(WORK, 'handout', readdirSync(join(WORK, 'handout')).find(name => !name.startsWith('__')));
const compilerDir = readdirSync(handout).map(name => join(handout, name))
  .find(dir => existsSync(join(dir, 'src', 'ssw', 'mj', 'impl')));
if (!compilerDir) {
  console.error('skeleton: no src/ssw/mj/impl in the handout - has its layout changed?');
  process.exit(1);
}
const handoutSrc = join(compilerDir, 'src');
const handoutLib = join(handout, 'lib');

cpSync(handoutLib, join(OUT, 'lib'), { recursive: true });
const classpath = readdirSync(handoutLib).filter(name => name.endsWith('.jar'))
  .map(name => join(handoutLib, name)).join(process.platform === 'win32' ? ';' : ':');

const states = [{ name: 'week0', zip: null }];
if (existsSync(SUBMISSIONS)) {
  for (const file of readdirSync(SUBMISSIONS).sort()) {
    const match = /^(P-\d+)\.zip$/.exec(file);
    if (match) {
      states.push({ name: match[1], zip: join(SUBMISSIONS, file) });
    }
  }
}

for (const { name, zip } of states) {
  const src = join(WORK, name);
  cpSync(handoutSrc, src, { recursive: true });

  if (zip) {
    // `-j` drops whatever folder the files were zipped in (one submission
    // came as `UE2/`), and naming the four entries means stray files in a
    // submission never reach the build.
    const impl = join(src, 'ssw', 'mj', 'impl');
    const listed = run('unzip', ['-Z1', zip], OUT).split('\n').filter(Boolean);
    const wanted = listed.filter(entry => IMPL.includes(basename(entry, '.java')) && entry.endsWith('.java'));
    const missing = IMPL.filter(cls => !wanted.some(entry => basename(entry) === `${cls}.java`));
    if (missing.length > 0) {
      console.error(`skeleton: ${basename(zip)} has no ${missing.join(', ')}.java`);
      process.exit(1);
    }
    run('unzip', ['-q', '-o', '-j', zip, ...wanted, '-d', impl], OUT);
  }

  const classes = join(OUT, name);
  mkdirSync(classes, { recursive: true });
  // No shell, so the space in `MicroJava Compiler` needs no quoting. --release
  // 21 is the JDK the course compiler targets, as in `build:java`.
  run('javac', ['--release', '21', '-encoding', 'UTF-8', '-nowarn', '-cp', classpath,
    '-d', classes, ...javaSources(src)], OUT);
  console.log(`skeleton: ${name.padEnd(6)} ${javaSources(src).length} sources`);
}

rmSync(WORK, { recursive: true, force: true });
console.log(`skeleton: ${OUT}`);
