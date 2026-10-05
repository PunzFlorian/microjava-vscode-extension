/**
 * Where a compiler class's `.java` file is, so a crash can be clicked through.
 *
 * A stack frame names a class and a file (`ssw.mj.impl.Parser`,
 * `Parser.java`), which is enough to jump to only if the source is findable.
 * The one thing known about where it might be is where the *classes* are - the
 * configured compiler - and a class directory sits at a fixed offset from a
 * source root in every layout a student is likely to have: `target/classes`
 * next to `src/main/java` under Maven, `out/production/<module>` next to `src`
 * under IntelliJ.
 *
 * So this walks up from each class directory and tries the usual source roots
 * at each level, exactly as `compilerPath.ts` walks up looking for a project
 * marker. Same reason, too: which layout a student has is not the author's
 * decision, and asking them is worse than trying the four that exist.
 *
 * **A jar contributes nothing**, deliberately. The reference compiler's
 * classes are in one, and their source is not on the student's disk at all -
 * offering a jump that lands nowhere is worse than offering none.
 *
 * Pure: the filesystem is injected, so the candidate order is unit-tested
 * rather than inspected. `vscode`-free and LSP-free for the same reason
 * `diagnostics.ts` is.
 */
import { CrashFrame, splitEntries } from '../adapter/protocol';

/**
 * The source roots tried at each level, in order.
 *
 * Maven's `src/main/java` first because `target/classes` is the layout the
 * course handout most likely ships; a bare `src` covers IntelliJ and a
 * hand-rolled `javac -d`. `''` is last and covers the case where the classes
 * were compiled in place, so the package tree is its own source root.
 */
const SOURCE_ROOTS = ['src/main/java', 'src', 'src/java', ''];

/**
 * How far up from a class directory to look.
 *
 * `target/classes` needs two, `out/production/<module>` needs three. Four is
 * one more than any layout seen, and it bounds a walk that would otherwise
 * climb out of the project and start guessing at the filesystem root.
 */
const MAX_ANCESTORS = 4;

/**
 * The entries of a compiler's classpath that could have sources beside them.
 *
 * A jar is dropped, and that is the point rather than a simplification: the
 * reference compiler is a jar and its source is not on the student's disk, so
 * every frame inside it would otherwise start a search that can only fail -
 * and, worse, could succeed against a coincidentally-named file somewhere up
 * the tree.
 */
export function classDirectoriesOf(
    compilerPath: string | null,
    isDirectory: (path: string) => boolean
): string[] {
    return splitEntries(compilerPath ?? '').filter(isDirectory);
}

export interface JavaSourceDeps {
    /** Whether a file exists and is readable. */
    exists(path: string): boolean;
    /** Path separator and joining, so tests are not platform-dependent. */
    join(...segments: string[]): string;
    dirname(path: string): string;
}

/**
 * The path within a source root that a frame's file would have.
 *
 * Built from the class's *package* plus the frame's own file name rather than
 * from the class name: a nested or anonymous class (`Parser$1`) lives in its
 * outer class's file, and the frame already says which that is.
 */
export function sourcePathOf(frame: CrashFrame, join: JavaSourceDeps['join']): string | null {
    if (!frame.fileName) {
        return null;
    }
    const lastDot = frame.className.lastIndexOf('.');
    if (lastDot < 0) {
        return frame.fileName; // the default package
    }
    const segments = frame.className.slice(0, lastDot).split('.');
    return join(...segments, frame.fileName);
}

/**
 * Finds a frame's `.java` file under one of the compiler's class directories.
 *
 * Returns the first hit, or null when nothing matched - which is the ordinary
 * outcome for the reference jar and for a template that ships compiled.
 */
export function findJavaSource(
    frame: CrashFrame,
    classDirectories: readonly string[],
    deps: JavaSourceDeps
): string | null {
    const relative = sourcePathOf(frame, deps.join);
    if (!relative) {
        return null;
    }
    for (const directory of classDirectories) {
        let ancestor = directory;
        for (let level = 0; level <= MAX_ANCESTORS; level++) {
            for (const root of SOURCE_ROOTS) {
                const candidate = root
                    ? deps.join(ancestor, root, relative)
                    : deps.join(ancestor, relative);
                if (deps.exists(candidate)) {
                    return candidate;
                }
            }
            const parent = deps.dirname(ancestor);
            if (parent === ancestor) {
                break; // the filesystem root
            }
            ancestor = parent;
        }
    }
    return null;
}
