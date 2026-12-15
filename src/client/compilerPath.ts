import * as path from 'path';

export const JAR_NAME = 'MicroJava.jar';

/** Where a student's build tool leaves its class files, relative to a project root. */
const MAVEN_OUTPUT = path.join('target', 'classes');
const INTELLIJ_OUTPUT = path.join('out', 'production');

/** Marks a project root. `.idea` because the course handout is an IntelliJ project with no build file. */
const PROJECT_MARKERS = ['pom.xml', 'target', 'build.gradle', 'build.gradle.kts', '.idea'];

/** The handout's folder of dependency jars (javassist, gson). */
const LIBRARIES = 'lib';

interface CompilerPathOptions {
    /** The `microjava.compilerPath` setting. */
    configured?: string;
    workspaceRoots?: readonly string[];
    extensionPath?: string;
    /** The `.mj` file being edited; its enclosing project is searched first. */
    activeFile?: string;
    /** Both default to "nothing is there". */
    exists?: (candidate: string) => boolean;
    readDirectory?: (directory: string) => readonly string[];
}

/**
 * Where to look for a compiler, most specific first; a student's build output always
 * beats the reference jar. See docs/ARCHITECTURE.md "Compiler resolution & classpath".
 */
export function compilerCandidates(options: CompilerPathOptions): string[] {
    const {
        configured,
        workspaceRoots = [],
        extensionPath,
        activeFile,
        exists = () => false,
        readDirectory = () => [],
    } = options;

    const candidates = configuredCandidates(configured, workspaceRoots);

    // The edited file's project first: with two projects open, folder order would pick the wrong compiler.
    for (const root of projectRootsAbove(activeFile, workspaceRoots, exists)) {
        candidates.push(...buildOutputs(root, readDirectory));
    }

    const roots = activeRootFirst(workspaceRoots, activeFile);
    for (const root of roots) {
        candidates.push(...buildOutputs(root, readDirectory));
    }

    for (const root of roots) {
        candidates.push(path.join(root, JAR_NAME));
    }

    if (extensionPath) {
        candidates.push(path.join(extensionPath, JAR_NAME));
    }

    return candidates.filter((candidate, index) => candidates.indexOf(candidate) === index);
}

/**
 * Where the `microjava.compilerPath` setting points; empty when it is not set. VS Code does not
 * expand variables in settings, so `${workspaceFolder}` (copied from a launch config) is done here.
 */
function configuredCandidates(configured: string | undefined, workspaceRoots: readonly string[]): string[] {
    const trimmed = configured?.trim().replace(/\$\{workspaceFolder\}/g, workspaceRoots[0] ?? '');
    if (!trimmed) {
        return [];
    }
    const base = path.isAbsolute(trimmed) ? trimmed : path.join(workspaceRoots[0] ?? '', trimmed);
    // A directory may hold the jar or be the class output itself; offer both, jar first.
    return base.toLowerCase().endsWith('.jar') ? [base] : [path.join(base, JAR_NAME), base];
}

/**
 * The first candidate that exists. A set `configured` that does not exist is not fallen through:
 * another compiler would be used while the student believes theirs is.
 */
export function findCompiler(
    options: CompilerPathOptions,
): { found: string; candidates: string[] } | { searched: string[]; configuredMissing?: true } {
    const exists = options.exists ?? (() => false);
    const configured = configuredCandidates(options.configured, options.workspaceRoots ?? []);
    if (configured.length > 0 && !configured.some(exists)) {
        return { searched: configured, configuredMissing: true };
    }
    const candidates = compilerCandidates(options);
    const found = candidates.find(exists);
    return found ? { found, candidates } : { searched: candidates };
}

/** The class output a student's build tool would have written under `root`. */
function buildOutputs(root: string, readDirectory: (directory: string) => readonly string[]): string[] {
    const outputs = [path.join(root, MAVEN_OUTPUT)];

    // IntelliJ names the directory after the module, so list it.
    const intellij = path.join(root, INTELLIJ_OUTPUT);
    for (const module of readDirectory(intellij)) {
        outputs.push(path.join(intellij, module));
    }

    return outputs;
}

/** Workspace folders with the one holding the edited file first (it may lack a project marker). */
function activeRootFirst(workspaceRoots: readonly string[], activeFile: string | undefined): string[] {
    const holding = activeFile
        ? workspaceRoots.find((root) => activeFile.startsWith(root.endsWith(path.sep) ? root : root + path.sep))
        : undefined;
    return holding ? [holding, ...workspaceRoots.filter((root) => root !== holding)] : [...workspaceRoots];
}

/** Project roots at or above the edited file, nearest first; stops at a workspace folder or `/`. */
function projectRootsAbove(
    activeFile: string | undefined,
    workspaceRoots: readonly string[],
    exists: (candidate: string) => boolean,
): string[] {
    if (!activeFile) {
        return [];
    }

    const roots: string[] = [];
    let directory = path.dirname(activeFile);

    for (;;) {
        if (PROJECT_MARKERS.some((marker) => exists(path.join(directory, marker)))) {
            roots.push(directory);
        }

        const parent = path.dirname(directory);
        if (parent === directory || workspaceRoots.includes(directory)) {
            return roots;
        }
        directory = parent;
    }
}

/**
 * Classpath for a resolved compiler: a jar stands alone; a build-output directory gets
 * `lib/*.jar` and the reference jar behind it. Order matters: student classes must win.
 */
export function compilerClasspath(options: {
    found: string;
    candidates: readonly string[];
    isDirectory: (candidate: string) => boolean;
    exists?: (candidate: string) => boolean;
    /** The *files* in a directory - not `readDirectory`, which lists subdirectories. */
    listFiles?: (directory: string) => readonly string[];
}): string[] {
    const { found, candidates, isDirectory, exists = () => true, listFiles = () => [] } = options;
    if (!isDirectory(found)) {
        return [found];
    }

    // The handout ships javassist and gson as `lib/*.jar`, so it is complete without any MicroJava.jar.
    const root = projectRootOf(found);
    const libraries = root
        ? [...listFiles(path.join(root, LIBRARIES))]
              .filter((name) => name.toLowerCase().endsWith('.jar'))
              .sort()
              .map((name) => path.join(root, LIBRARIES, name))
        : [];

    const referenceJar = candidates.find(
        (candidate) => candidate !== found && candidate.toLowerCase().endsWith('.jar') && exists(candidate),
    );

    return [found, ...libraries, ...(referenceJar ? [referenceJar] : [])];
}

/** The project a build output belongs to, or undefined for any other directory. */
function projectRootOf(output: string): string | undefined {
    const normalised = path.normalize(output).replace(/[\\/]+$/, '');
    if (normalised.endsWith(path.sep + MAVEN_OUTPUT)) {
        return normalised.slice(0, -(MAVEN_OUTPUT.length + 1));
    }
    const parent = path.dirname(normalised);
    if (parent.endsWith(path.sep + INTELLIJ_OUTPUT)) {
        return parent.slice(0, -(INTELLIJ_OUTPUT.length + 1));
    }
    return undefined;
}

export interface CompilerWatchTarget {
    base: string;
    /** Glob relative to `base`. */
    pattern: string;
}

/**
 * What to watch so any classpath entry's rebuild is noticed. Directories: every `.class`
 * below. Jars: the parent folder for that name, which catches atomic rename-over replaces.
 */
export function compilerWatchTargets(
    entries: readonly string[],
    isDirectory: (candidate: string) => boolean,
): CompilerWatchTarget[] {
    // Forward slashes: a glob, and VS Code reads a backslash as an escape.
    return entries.map((entry) =>
        isDirectory(entry)
            ? { base: entry, pattern: '**/*.class' }
            : { base: path.dirname(entry), pattern: path.basename(entry) },
    );
}

/**
 * Where a first build, or a `mvn clean`, would change which compiler is found: the project
 * root of every searched build output. The root, because the output itself may not exist yet.
 */
export function compilerSearchWatchTargets(searched: readonly string[]): CompilerWatchTarget[] {
    const suffix = path.sep + MAVEN_OUTPUT;
    // Directories and the jar only: a rebuild of the output in use is `compilerWatchTargets`' job.
    const pattern = `{target,target/classes,out,out/production,out/production/*,${JAR_NAME}}`;
    return searched
        .filter((candidate) => candidate.endsWith(suffix))
        .map((candidate) => ({ base: candidate.slice(0, -suffix.length), pattern }));
}

/** Identifies the watcher set for a resolution: equal keys watch the same things, so it need not be rebuilt. */
export function compilerWatchKey(
    entries: readonly string[],
    searched: readonly string[],
    isDirectory: (candidate: string) => boolean,
): string {
    return JSON.stringify([compilerWatchTargets(entries, isDirectory), compilerSearchWatchTargets(searched)]);
}

/** A resolved compiler (with every candidate considered), or the list of places that were looked in. */
export type ResolvedCompiler = { classpath: string; entries: string[]; candidates: string[] } | { searched: string[] };
