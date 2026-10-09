#!/usr/bin/env node
// Builds `mjlsp/stub-compiler.jar`: a copy of MicroJava.jar whose Parser is replaced by `mjlsp/stub/src`,
// which hangs or crashes on demand. Skips (exit 0) when the gitignored jar is absent.

import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { COMPILER_JAR, MJLSP, runner, skipUnless } from './build-common.mjs';

const STUB_SRC = join(MJLSP, 'stub', 'src', 'ssw', 'mj', 'impl', 'Parser.java');
const STUB_OUT = join(MJLSP, 'stub', 'out');
const STUB_JAR = join(MJLSP, 'stub-compiler.jar');
const run = runner('stub compiler');

skipUnless(COMPILER_JAR, 'stub compiler');

rmSync(STUB_OUT, { recursive: true, force: true });
mkdirSync(STUB_OUT, { recursive: true });

// The stub uses the real Scanner, Tab, Token and Errors.
run('javac', [
  '--release', '21',
  '-encoding', 'UTF-8',
  '-classpath', COMPILER_JAR,
  '-d', STUB_OUT,
  STUB_SRC
]);

// `jar --update` replaces the Parser entry.
copyFileSync(COMPILER_JAR, STUB_JAR);
run('jar', ['--update', '--file', STUB_JAR, '-C', STUB_OUT, 'ssw/mj/impl/Parser.class']);

// `jar` can't delete entries; drop the reference parser's leftover inner classes.
run('zip', ['--quiet', '--delete', STUB_JAR, 'ssw/mj/impl/Parser$*.class']);

console.log(`stub compiler: ${STUB_JAR}`);
