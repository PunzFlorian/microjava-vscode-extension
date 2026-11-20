/**
 * `java` argv for compiling/running MicroJava. Uses `-cp` + main class, not `-jar`,
 * because the compiler may be a multi-entry classpath (student classes + reference jar).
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

/** Feature release from `java -version` output, or null. Pre-9 `"1.8.0_292"` means 8. */
export function javaMajorVersion(versionOutput: string): number | null {
    const match = /version "(\d+)(?:\.(\d+))?/.exec(versionOutput);
    if (!match) {
        return null;
    }
    const first = Number(match[1]);
    return first === 1 && match[2] ? Number(match[2]) : first;
}
