import * as assert from 'assert';
import * as path from 'path';

import { compileArgs, COMPILER_MAIN, javaExecutable, javaMajorVersion, runArgs, RUN_MAIN } from '../../../client/javaCommand';
import { JAR_NAME } from '../../../client/compilerPath';
import { joinEntries } from '../../../adapter/protocol';

const WORKSPACE = path.join(path.sep, 'work', 'course');
const CLASSES = path.join(WORKSPACE, 'target', 'classes');
const JAR = path.join(WORKSPACE, JAR_NAME);

suite('the java command the run button issues', () => {

  test('a student`s classpath is passed with -cp, not -jar', () => {
    // `java -jar` takes exactly one jar and reports `Unable to access jarfile
    // classes:/work/course/MicroJava.jar` for a list - so the Run button was
    // broken for exactly the students the multi-entry classpath exists for.
    const classpath = joinEntries([CLASSES, JAR]);

    assert.deepStrictEqual(
      compileArgs(classpath, path.join(WORKSPACE, 'Test.mj')),
      ['-cp', classpath, COMPILER_MAIN, path.join(WORKSPACE, 'Test.mj')]
    );
  });

  test('a lone reference jar is invoked exactly as -jar invoked it', () => {
    // The jar's manifest names `ssw.mj.Compiler` as its `Main-Class`, which is
    // what `-jar` was running, so nothing changes for a student who has only
    // the reference compiler.
    assert.deepStrictEqual(
      compileArgs(JAR, '/work/Test.mj'),
      ['-cp', JAR, 'ssw.mj.Compiler', '/work/Test.mj']
    );
  });

  test('the compiled object runs on the same classpath', () => {
    const classpath = joinEntries([CLASSES, JAR]);

    assert.deepStrictEqual(
      runArgs(classpath, '/work/Test.obj'),
      ['-cp', classpath, RUN_MAIN, '/work/Test.obj']
    );
  });

  test('nothing is quoted, because nothing is a shell command', () => {
    // Argv-shaped on purpose: a project path with a space in it used to be the
    // shell's business, and the quoting was the caller's to get right.
    const spaced = path.join(path.sep, 'work', 'my course', 'target', 'classes');
    const args = compileArgs(spaced, path.join(spaced, 'A file.mj'));

    assert.ok(args.every(argument => !argument.includes('"')), args.join(' '));
    assert.strictEqual(args[1], spaced, 'the classpath is one argument, spaces included');
  });
});

suite('javaMajorVersion', () => {
  test('reads the feature release from what java -version prints', () => {
    assert.strictEqual(javaMajorVersion('openjdk version "17.0.2" 2022-01-18\nOpenJDK Runtime'), 17);
    assert.strictEqual(javaMajorVersion('java version "21" 2023-09-19 LTS'), 21);
    assert.strictEqual(javaMajorVersion('openjdk version "25-ea" 2025-09-16'), 25);
  });

  test('a pre-9 release is 1.x, and x is the version', () => {
    assert.strictEqual(javaMajorVersion('java version "1.8.0_292"'), 8);
  });

  test('anything else is unknown rather than a guess', () => {
    assert.strictEqual(javaMajorVersion('Error: could not find libjava.dylib'), null);
  });
});

suite('javaExecutable', () => {
  test('the setting wins, and an empty one falls back to PATH', () => {
    assert.strictEqual(javaExecutable('/opt/jdk-21/bin/java'), '/opt/jdk-21/bin/java');
    assert.strictEqual(javaExecutable('  '), 'java');
    assert.strictEqual(javaExecutable(undefined), 'java');
  });
});
