# Development

How this extension is worked on: setup, the cycle from change to merged PR,
and releases. For how the pieces work and why, read
[`ARCHITECTURE.md`](ARCHITECTURE.md); for the wire contract between the
language server and the Java adapter, [`../mjlsp/PROTOCOL.md`](../mjlsp/PROTOCOL.md).
[`../CHANGELOG.md`](../CHANGELOG.md) says what changed per release, and
[`../planning/`](../planning/) holds ideas for later and risks already
investigated.

## Setup

- Node and npm, and a JDK 21 or newer on `PATH`.
- `npm install`, then `npm run build:java` for `mjlsp/mjlsp.jar`.
- The course's files are not in the repository. Put them in place locally
  (all gitignored), then run `npm run build:fixtures`:
  - `MicroJava.jar` in the repository root, the compiler from the course. The
    stub compiler and the milestone rows are built from it locally and never
    committed; the goldens are its recorded output (JSON, no compiler code).
  - `mjlsp/skeleton/MicroJavaSkeleton.zip`, the course handout, and optionally
    your own graded submissions as `mjlsp/skeleton/submissions/P-<n>.zip` (the
    four `impl` files each). `build:skeleton` builds `week0` and one state per
    submission.

  Tests that need a missing input skip rather than fail, which is why CI
  checks the exact passing and pending counts.
- Press <kbd>F5</kbd> for an Extension Development Host.

## The work cycle

1. **Branch** from `main`: `feat/…` or `fix/…`, one feature or a group of
   related issues per branch.
2. **Plan first** for anything larger than a fix: protocol change, adapter,
   server, view, tests, docs.
3. **Build and test** as you go (commands below). `npm test` runs every unit
   suite, the JVM ones included; run `test:java` and `test:integration` too
   before pushing.
4. **Check the new tests can fail**: break the code they cover and watch them
   go red. Back up the source file and restore it afterwards. Never
   `git checkout` a test file that holds uncommitted work.
5. **Update the CI counts** in `.github/workflows/check.yml` when tests are
   added. CI runs without the course's files, so the local numbers don't
   match. Count by delta: a test that needs no JVM adds to `EXPECTED_PASSING`;
   one that starts the adapter adds to `EXPECTED_PENDING`. CI also runs
   `npx @vscode/vsce ls` and fails if `mjlsp/mjlsp.jar` is missing from the
   package or if tests, docs, sources, goldens, fixtures, `planning/` or
   `MicroJava.jar` are in it. A new top-level directory belongs in
   `.vscodeignore`.
6. **Docs in the same PR**: the section in `ARCHITECTURE.md`, the README
   when users see a difference, and an entry under `[Unreleased]` in the
   CHANGELOG.
7. **Open the PR** with one `Fixes #N` line per issue in the description.
   `(#N)` in a commit title closes nothing.

**A protocol change** (any change to what `mj/*` sends) bumps
`PROTOCOL_VERSION` in both `mjlsp/src/mjlsp/Main.java` and
`src/adapter/protocol.ts`, adds a row to the version history in
`PROTOCOL.md`, and needs `npm run build:java`. Forget the rebuild and the
stale jar is refused, which looks like a different bug.

## Releases

1. Move the `[Unreleased]` CHANGELOG entries under `[x.y.z] — <date>`, with a
   short summary on top, and set `version` in `package.json`.
2. Package: `npx @vscode/vsce package`. Packaging fails from a directory
   under `/private/tmp`; for an older tag, use a worktree next to the repo.
3. `npm run test:acceptance` against that `.vsix`. A new feature gets its own
   acceptance step in `tools/acceptance/suite/accept.test.js`. What the run
   cannot see, how the views, squiggles and hovers look, gets checked by eye.
4. Commit `release: x.y.z` on `main`, tag it `git tag -a vx.y.z -m vx.y.z`,
   push both, and wait for CI.
5. `gh release create vx.y.z microjava-support-x.y.z.vsix` with the CHANGELOG
   section as the notes.

## Commands

```sh
npm run compile           # tsc -p ./  ->  out/
npm run lint              # eslint src
npm test                  # compile, lint, build:java, build:fixtures, then all mocha unit tests (JVM suites included)
npm run test:jvm          # only the suites that start a real adapter JVM
npm run test:java         # the adapter's own four self-test suites
npm run test:integration  # the VS Code integration tests
npm run test:all          # unit, Java and integration
npm run test:acceptance   # the acceptance protocol against the newest packaged .vsix
npm run build:java        # the mjlsp Java adapter -> mjlsp/mjlsp.jar
npm run build:fixtures    # build:stub + build:milestones + build:skeleton
npm run build:stub        # a compiler whose parser hangs, crashes or prints on demand
npm run build:milestones  # mjlsp/milestones/<row>/, one class directory per milestone
npm run build:skeleton    # mjlsp/skeleton/out/<state>/, the course handout week by week
npm run record:goldens    # re-record goldens/ from the reference compiler
npm run antlr4ts          # regenerate src/grammar/generated/ from src/grammar/MicroJava.g4
```

`test:acceptance` installs the newest `microjava-support-*.vsix` in the
repository root into an isolated profile (`~/.mj-accept-ext`, never your own
VS Code) and drives it through four workspace layouts, five when the course
handout is in place. Results land in
`tools/acceptance/results/`.

## Things that bite

- `tsc` does not delete stale files from `out/`. After switching branches,
  delete `out/` before trusting a test failure.
- `npm run antlr4ts` writes to `src/grammar/generated/src/grammar/`: move the
  files up one level and delete the nested `src/`.
- `goldens/Crashes.json` is older than the current stub parser, and
  `crashDiagnostic.test.ts` hard-codes its line numbers. Re-record and update
  the test together.
- `ssw.mj.Compiler` exits 0 even when compilation fails and writes its errors
  to stdout, so the Run command reads the output, not the exit code (see
  `src/client/runOutput.ts`).

## Source files

| Path | Contents |
|------|----------|
| `src/client/extension.ts` | Client activation, the status bar, the compiler watchers, `microjava.reloadCompiler` |
| `src/client/run.ts` | `microjava.runFile`: compile and run the open file |
| `src/client/compilerPath.ts` | Which compiler to use: the setting, the student's build output, the reference jar |
| `src/client/javaCommand.ts` | The `java` command lines for compiling and running |
| `src/client/runOutput.ts` | Parses errors out of the compiler's stdout, for the run command |
| `src/client/codeLens.ts` | The Run CodeLens |
| `src/client/milestones.ts` | The milestone panel's rows |
| `src/client/tokenView.ts`, `tokenTree.ts` | The token view: its rows, and the view that asks for them and follows the caret |
| `src/client/derivationView.ts`, `derivationTree.ts`, `derivationGraph.ts` | The derivation tree: its nodes from the parser trace, the view that asks for them and follows the caret, and the same tree drawn as a graph |
| `src/client/bytecodeView.ts`, `bytecodeDocument.ts` | The bytecode view: the listing grouped by method, and the document beside the source that links back and follows the caret |
| `src/server/server.ts` | Language server: diagnostics, completion, outline, definition, references, hover, rename, semantic tokens, and the requests behind the three views |
| `src/server/compilerTier.ts` | Which tier answers, the debounce in front of the compiler, reloads on rebuild |
| `src/server/diagnostics.ts` | The compiler's errors as LSP diagnostics, placed on the token they are about |
| `src/server/crashDiagnostic.ts` | A crashing compiler as a diagnostic on the `.mj` line that provoked it |
| `src/server/javaSource.ts` | Finds the student's `.java` file for a stack frame |
| `src/server/resolution.ts` | Definition, references, hover, rename and semantic tokens over the compiler's symbol table |
| `src/server/symbols.ts` | The outline, and the names completion offers (`SymbolCollector`) |
| `src/server/completions.ts` | Completion items |
| `src/shared/tier.ts` | What the client and server say to each other: the active tier and milestone, and the view requests |
| `src/adapter/` | The client half of the `mjlsp` bridge: wire contract, one process, supervision, trace and symbol join, milestone capabilities, use resolution |
| `src/grammar/MicroJava.g4` | MicroJava grammar, transcribed from the official EBNF |
| `src/tools/` | Developer scripts: `recordGoldens.ts` re-records `goldens/` |
| `tools/acceptance/` | The acceptance protocol, automated against a packaged `.vsix` |
| `mjlsp/` | The `mjlsp` Java adapter and its wire contract |
| `syntaxes/` | TextMate grammars for MicroJava and its bytecode listing |
| `planning/` | Ideas for later, and risks already investigated |
