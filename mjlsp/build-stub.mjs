#!/usr/bin/env node
//
// Builds `mjlsp/stub-compiler.jar` - the reference compiler with its parser
// replaced by the one in `mjlsp/stub/src`, which hangs or crashes on demand.
//
// Why a copy of the whole jar rather than a jar of its own: the adapter puts
// exactly one compiler entry on the JVM's classpath
// (`AdapterConnection.start`), and `TracingClassLoader` needs the institute's
// `Recorder`, `Errors`, `Scanner`, `Tab` and the bundled gson and javassist
// beside the parser it instruments. Layering two entries would mean changing
// the adapter's shape to test it. Replacing one class in a copy is what a
// student's own compiler looks like from the adapter's side anyway.
//
// Skips with status 0 when `MicroJava.jar` is absent, the same contract as
// `CompilerSelfTest`: the jar is gitignored, so a fresh clone must not fail
// here.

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

// Compiled against the reference jar, because the stub parser uses the real
// Scanner, Tab, Token and Errors - only the parsing is fake.
run('javac', [
  '--release', '21',
  '-encoding', 'UTF-8',
  '-classpath', COMPILER_JAR,
  '-d', STUB_OUT,
  STUB_SRC
]);

// `jar --update` replaces the entry rather than adding a second one, so the
// stub parser is the only ssw.mj.impl.Parser in the archive.
copyFileSync(COMPILER_JAR, STUB_JAR);
run('jar', ['--update', '--file', STUB_JAR, '-C', STUB_OUT, 'ssw/mj/impl/Parser.class']);

// The reference parser's inner class survives the update, because `jar` can
// replace an entry but not remove one. Nothing references it once its outer
// class is gone, but a leftover `Parser$1` in a jar whose `Parser` is a stub
// is a false lead the next person does not need. `zip -d` is the only tool
// here that deletes from an archive.
run('zip', ['--quiet', '--delete', STUB_JAR, 'ssw/mj/impl/Parser$*.class']);

console.log(`stub compiler: ${STUB_JAR}`);
