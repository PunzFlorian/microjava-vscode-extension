// Finds a crashed frame's `.java` by walking up from each class directory and trying the usual
// source roots (Maven `target/classes`, IntelliJ `out/production/<module>`). Jars are skipped.
import { CrashFrame, splitEntries } from '../adapter/protocol';

/** Tried at each level, in order; `''` covers classes compiled in place. */
const SOURCE_ROOTS = ['src/main/java', 'src', 'src/java', ''];

/** `out/production/<module>` needs three; four keeps the walk inside the project. */
const MAX_ANCESTORS = 4;

/** Classpath directories only: a jar's source is not on disk, and a search could hit a same-named file. */
export function classDirectoriesOf(
    compilerPath: string | null,
    isDirectory: (path: string) => boolean
): string[] {
    return splitEntries(compilerPath ?? '').filter(isDirectory);
}

export interface JavaSourceDeps {
    exists(path: string): boolean;
    join(...segments: string[]): string;
    dirname(path: string): string;
}

/** Package path + the frame's file name (not the class name: `Parser$1` lives in `Parser.java`). */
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

/** The first matching `.java` under the class directories' ancestors, or null. */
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
