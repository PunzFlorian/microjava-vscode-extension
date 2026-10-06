import * as path from 'path';

export const JAR_NAME = 'MicroJava.jar';

/** Where a student's build tool leaves its class files, relative to a project root. */
const MAVEN_OUTPUT = path.join('target', 'classes');
const INTELLIJ_OUTPUT = path.join('out', 'production');

/**
 * What marks a directory as the root of a MicroJava project.
 *
 * `.idea` because the course handout is an IntelliJ project with no build file
 * at all [2026-10-03]: its `.mj` files sit in `MicroJava Compiler/`, and
 * without this the walk up from one never finds the project above it.
 */
const PROJECT_MARKERS = ['pom.xml', 'target', 'build.gradle', 'build.gradle.kts', '.idea'];

/** Where the course handout keeps the jars its tracing infrastructure needs. */
const LIBRARIES = 'lib';

interface CompilerPathOptions {
  /** The `microjava.compilerPath` setting, if the user set one. */
  configured?: string;
  /** Open workspace folders, in order. */
  workspaceRoots?: readonly string[];
  /** Where the extension itself is installed. */
  extensionPath?: string;
  /** The `.mj` file being edited, if any. Used to find a project it sits inside. */
  activeFile?: string;
  /**
   * Injected so this module stays pure and unit-testable without a filesystem.
   * Both default to "nothing is there", which yields the same candidates a
   * caller would get from an empty disk.
   */
  exists?: (candidate: string) => boolean;
  readDirectory?: (directory: string) => readonly string[];
}

/**
 * Where to look for a MicroJava compiler, most specific first.
 *
 * Two kinds of thing can be a compiler here, and the difference is the whole
 * point of Phase 2. `MicroJava.jar` is the reference compiler, self-contained.
 * A *student's* compiler is a directory of loose `.class` files left by Maven
 * or IntelliJ, holding their `ssw.mj.impl.*` and nothing else - no javassist,
 * no gson, no template, because those are dependencies rather than output. The
 * caller pairs such a directory with the reference jar (see `supportEntries`
 * in the adapter) so the two together make a working classpath.
 *
 * A student's own compiler wins over the reference jar wherever both are
 * found: analysing with the reference while the student thinks they are
 * looking at their own work is the failure this ordering exists to prevent.
 *
 * The jar is not ours to redistribute, so it is excluded from the `.vsix`
 * (see `.vscodeignore`). A packaged install therefore has to find it in the
 * workspace or be pointed at it with `microjava.compilerPath`; the extension
 * directory stays last so a development checkout, where the jar does sit next
 * to the sources, keeps working unchanged.
 *
 * Whether the `.mj` files live inside the student's Maven project is not
 * something this extension gets to decide, so it does not ask: it looks under
 * every workspace folder *and* walks up from the file being edited, the walk
 * first. First hit wins, and nothing found means the ANTLR tier, exactly as
 * before.
 */
export function compilerCandidates(options: CompilerPathOptions): string[] {
  const {
    configured,
    workspaceRoots = [],
    extensionPath,
    activeFile,
    exists = () => false,
    readDirectory = () => []
  } = options;

  const candidates: string[] = [];

  const trimmed = configured?.trim();
  if (trimmed) {
    const base = path.isAbsolute(trimmed)
      ? trimmed
      : path.join(workspaceRoots[0] ?? '', trimmed);
    if (base.toLowerCase().endsWith('.jar')) {
      candidates.push(base);
    } else {
      // A directory may be either: the folder a jar sits in, or the class
      // output itself. Offer both rather than guessing, jar first so an
      // explicit setting keeps meaning what it did before Phase 2.
      candidates.push(path.join(base, JAR_NAME));
      candidates.push(base);
    }
  }

  // The project holding the file being edited comes before every workspace
  // folder. It need not be inside one, or be one - and when the window holds
  // two student projects as two folders, searching the folders first would
  // answer the second project's file with the first project's compiler.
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

/** The class output a student's build tool would have written under `root`. */
function buildOutputs(root: string, readDirectory: (directory: string) => readonly string[]): string[] {
  const outputs = [path.join(root, MAVEN_OUTPUT)];

  // IntelliJ names the directory after the module, so it has to be listed
  // rather than guessed. A missing directory reads as empty.
  const intellij = path.join(root, INTELLIJ_OUTPUT);
  for (const module of readDirectory(intellij)) {
    outputs.push(path.join(intellij, module));
  }

  return outputs;
}

/**
 * The workspace folders, with the one holding the edited file moved to the
 * front. A folder can be a project without carrying a marker - an IntelliJ
 * `out/production` has none - and its jar should back its own classes rather
 * than another folder's.
 */
function activeRootFirst(workspaceRoots: readonly string[], activeFile: string | undefined): string[] {
  const holding = activeFile
    ? workspaceRoots.find(root => activeFile.startsWith(root.endsWith(path.sep) ? root : root + path.sep))
    : undefined;
  return holding ? [holding, ...workspaceRoots.filter(root => root !== holding)] : [...workspaceRoots];
}

/**
 * Every project root at or above the file being edited, nearest first.
 *
 * Stops at a workspace folder or the filesystem root, so a stray `target`
 * directory in a parent of the whole workspace cannot pull the search out of
 * the project the student is actually working in.
 */
function projectRootsAbove(
  activeFile: string | undefined,
  workspaceRoots: readonly string[],
  exists: (candidate: string) => boolean
): string[] {
  if (!activeFile) {
    return [];
  }

  const roots: string[] = [];
  let directory = path.dirname(activeFile);

  for (;;) {
    if (PROJECT_MARKERS.some(marker => exists(path.join(directory, marker)))) {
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
 * The classpath one resolved compiler needs, primary entry first.
 *
 * A jar stands alone: the reference compiler carries javassist, gson and the
 * institute's template inside it. A *directory* does not - it is a student's
 * build output, holding their `ssw.mj.impl.*` and nothing else - so the
 * reference jar goes behind it, and the two together make a working compiler.
 *
 * Order is not a detail. The student's entry must come first or their parser
 * loses to the reference one and the extension quietly analyses a solution
 * they did not write; the M0 self-test measures that `TracingClassLoader`
 * honours it.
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

  // [2026-10-03] The course handout compiles the institute's template into the
  // student's own output and ships javassist and gson as `lib/*.jar` beside
  // it, so a handout project is complete with no `MicroJava.jar` anywhere -
  // and without these it was ruled out for "missing javassist, gson". After
  // the student's classes, before any reference jar.
  const root = projectRootOf(found);
  const libraries = root
    ? [...listFiles(path.join(root, LIBRARIES))]
      .filter(name => name.toLowerCase().endsWith('.jar'))
      .sort()
      .map(name => path.join(root, LIBRARIES, name))
    : [];

  const referenceJar = candidates.find(
    candidate =>
      candidate !== found && candidate.toLowerCase().endsWith('.jar') && exists(candidate)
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

/** One thing to watch: a folder, and what inside it counts as the compiler. */
interface CompilerWatchTarget {
  /** The folder a watcher is rooted at. */
  base: string;
  /** A glob, relative to {@link base}. */
  pattern: string;
}

/**
 * What to watch so a rebuild of the configured compiler is noticed.
 *
 * A student rebuilds far more often than they touch a setting, and until the
 * loader is dropped the editor keeps answering out of the compiler they had ten
 * minutes ago. So every entry of the resolved classpath is watched, not just
 * the student's own: replacing `MicroJava.jar` is the same event one level up,
 * and a class directory that gains a `Tab.class` is a new milestone row.
 *
 * The two entry kinds are watched differently because the file system is:
 *
 * - A **directory** is a build output, and one `javac` run rewrites many files
 *   at any depth in it - so the whole tree of `.class` files is the unit, and
 *   the tier coalesces the burst.
 * - A **jar** is one file, and watching its folder for exactly that name is
 *   what catches the atomic replace a build performs (write a temporary, rename
 *   over the target), which a watcher on the file itself can miss.
 *
 * Duplicate bases are not collapsed: two entries can share a folder and want
 * different patterns, and a watcher per target is what keeps the mapping
 * obvious. Nothing here touches the disk, so it is unit-testable.
 */
export function compilerWatchTargets(
  entries: readonly string[],
  isDirectory: (candidate: string) => boolean
): CompilerWatchTarget[] {
  // Forward slashes even on Windows: this is a glob, not a path, and
  // `path.join` would produce a backslash that VS Code reads as an escape.
  return entries.map(entry => isDirectory(entry)
    ? { base: entry, pattern: '**/*.class' }
    : { base: path.dirname(entry), pattern: path.basename(entry) });
}

/** A resolved compiler, or the list of places that were looked in. */
export type ResolvedCompiler = { classpath: string; entries: string[] } | { searched: string[] };
