import * as path from 'path';

export const JAR_NAME = 'MicroJava.jar';

export interface CompilerPathOptions {
  /** The `microjava.compilerPath` setting, if the user set one. */
  configured?: string;
  /** Open workspace folders, in order. */
  workspaceRoots?: readonly string[];
  /** Where the extension itself is installed. */
  extensionPath?: string;
}

/**
 * Where to look for the MicroJava compiler, most specific first.
 *
 * The jar is not ours to redistribute, so it is excluded from the `.vsix`
 * (see `.vscodeignore`). A packaged install therefore has to find it in the
 * workspace or be pointed at it with `microjava.compilerPath`; the extension
 * directory stays last so a development checkout, where the jar does sit next
 * to the sources, keeps working unchanged.
 *
 * A configured path may name the jar itself or a directory containing it, and a
 * relative one resolves against the first workspace folder - an absolute path
 * to someone else's machine is not a useful thing to commit to settings.json.
 */
export function compilerJarCandidates(options: CompilerPathOptions): string[] {
  const { configured, workspaceRoots = [], extensionPath } = options;
  const candidates: string[] = [];

  const trimmed = configured?.trim();
  if (trimmed) {
    const base = path.isAbsolute(trimmed)
      ? trimmed
      : path.join(workspaceRoots[0] ?? '', trimmed);
    // Accept a directory as well as the jar, so pointing the setting at a
    // folder does not silently look for `<folder>` as if it were a file.
    candidates.push(base.toLowerCase().endsWith('.jar') ? base : path.join(base, JAR_NAME));
  }

  for (const root of workspaceRoots) {
    candidates.push(path.join(root, JAR_NAME));
  }

  if (extensionPath) {
    candidates.push(path.join(extensionPath, JAR_NAME));
  }

  return candidates.filter((candidate, index) => candidates.indexOf(candidate) === index);
}
