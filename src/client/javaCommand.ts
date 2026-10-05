/**
 * How the run command invokes a MicroJava compiler that may be more than a jar.
 *
 * `java -jar` takes exactly one jar, and since a student's compiler became a
 * *classpath* - their `target/classes` first, the reference jar behind it for
 * javassist, gson and the institute's template - `-jar` cannot express it. It
 * does not fail subtly either: `java -jar "classes:/opt/MicroJava.jar"` reports
 * `Unable to access jarfile classes:/opt/MicroJava.jar`, so the Run button was
 * broken for precisely the students the multi-entry classpath was built for.
 *
 * `-cp` plus the main class is the same invocation for a lone jar - the
 * reference jar's manifest names `ssw.mj.Compiler` as its `Main-Class`, which
 * is what `-jar` was running - and the right one for a list.
 *
 * Free of `vscode` and of `child_process` so it can be unit-tested, and
 * argv-shaped rather than a command string so nothing has to be quoted: a
 * student's project path with a space in it is not this file's problem.
 */

/** The reference jar's `Main-Class`, and the compiler's only entry point. */
export const COMPILER_MAIN = 'ssw.mj.Compiler';

/** The interpreter for a compiled `.obj`. */
export const RUN_MAIN = 'ssw.mj.Run';

/** `java` arguments that compile one `.mj` file with the configured compiler. */
export function compileArgs(classpath: string, filePath: string): string[] {
  return ['-cp', classpath, COMPILER_MAIN, filePath];
}

/** `java` arguments that run one compiled `.obj` on the configured compiler's VM. */
export function runArgs(classpath: string, objPath: string): string[] {
  return ['-cp', classpath, RUN_MAIN, objPath];
}

/** `mjlsp.jar` is built with `--release 21`, and the course compiler targets 21. */
export const MIN_JAVA = 21;

/** The `java` to start: the `microjava.javaPath` setting, or whatever `PATH` finds. */
export function javaExecutable(configured: string | undefined): string {
  return configured?.trim() || 'java';
}

/**
 * The feature release `java -version` reports, or null when it reports none.
 *
 * It prints to stderr, as `openjdk version "17.0.2"` or `java version "21"`,
 * and pre-9 releases spell themselves `"1.8.0_292"` - which is Java 8, not 1.
 */
export function javaMajorVersion(versionOutput: string): number | null {
  const match = /version "(\d+)(?:\.(\d+))?/.exec(versionOutput);
  if (!match) {
    return null;
  }
  const first = Number(match[1]);
  return first === 1 && match[2] ? Number(match[2]) : first;
}
