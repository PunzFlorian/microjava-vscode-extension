#!/usr/bin/env node
// Builds `mjlsp/skeleton/out/<state>/`: the course handout (`week0`) and each `submissions/P-<n>.zip`
// laid over its stubs, plus the handout's `lib/` jars. Inputs are gitignored; skips (exit 0) when absent.

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { basename, delimiter, join } from 'node:path';

import { IMPL, MJLSP, runner, skipUnless } from './build-common.mjs';

const SKELETON = join(MJLSP, 'skeleton');
const SKELETON_ZIP = join(SKELETON, 'MicroJavaSkeleton.zip');
const SUBMISSIONS = join(SKELETON, 'submissions');
const OUT = join(SKELETON, 'out');
const WORK = join(OUT, '.work');
const run = runner('skeleton');

function javaSources(dir) {
  return readdirSync(dir, { recursive: true })
    .filter(entry => entry.endsWith('.java'))
    .map(entry => join(dir, entry));
}

skipUnless(SKELETON_ZIP, 'skeleton');

rmSync(OUT, { recursive: true, force: true });
mkdirSync(WORK, { recursive: true });

run('unzip', ['-q', '-o', SKELETON_ZIP, '-d', join(WORK, 'handout')], OUT);
// Folder names are discovered, not hard-coded (one contains a space).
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
  .map(name => join(handoutLib, name)).join(delimiter);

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
    // `-j` flattens zip folders; naming the four entries keeps stray files out.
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
  // --release 21 matches the course compiler and `build:java`.
  run('javac', ['--release', '21', '-encoding', 'UTF-8', '-nowarn', '-cp', classpath,
    '-d', classes, ...javaSources(src)], OUT);
  console.log(`skeleton: ${name.padEnd(6)} ${javaSources(src).length} sources`);
}

rmSync(WORK, { recursive: true, force: true });
console.log(`skeleton: ${OUT}`);
