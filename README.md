# MicroJava Support

VS Code language support for **MicroJava**, the teaching language used in the
compiler construction course at JKU Linz. Syntax highlighting, live diagnostics
from a real MicroJava compiler, completion, an outline, navigation and rename,
and a one-click compile-and-run for `.mj` files.

## Features

- **Syntax highlighting** for `.mj` files (TextMate grammar).
- **Two tiers.** With a compiler available, every diagnostic comes from *your*
  compiler (see below). Without one, a built-in ANTLR parser generated from the
  official MicroJava EBNF reports syntax errors instead. The status bar says
  which tier is talking.
- **Completion** for the classes, singletons, methods, globals, constants,
  fields, parameters and locals declared in the current file, plus the language
  keywords. From the `+ Tab` row on it is scoped: only what is visible at the
  caret, typed by your compiler, and the fields of a class or singleton after a `.`.
- **Outline** — the breadcrumb bar, the Outline view and `Ctrl+Shift+O` list
  classes and singletons with their fields, plus methods, globals and constants
  with their types.
- **Run button** — a CodeLens above `void main()` compiles the file and runs the
  resulting `.obj` on the MicroJava VM, streaming its output into the MicroJava
  output channel.
- **Compiler errors as diagnostics** — semantic errors the parser cannot see
  (undeclared identifiers, type mismatches, …) are placed on the reporting line.
- **Go to definition, references, hover and rename** — all four answer the same
  question, *which declaration does this name mean*, using your compiler's own
  symbol table rather than a guess: a local that shadows a global resolves to
  the local. Rename refuses rather than guesses whenever it cannot see every
  occurrence. They need a compiler that has a working `Tab`; the status bar
  names the milestone row yours reaches.
- **Token view** — from your first exercise on, the *Tokens* view in the
  MicroJava activity bar lists what your own Scanner makes of the open file: kind, value
  and position of every token, your lexical errors in place, and a note when it
  stops advancing or never reaches the end of the file. Click a row to jump to
  the token; move the caret and the row follows.
- **Derivation tree** — once your Parser parses, the *Derivation Tree* view
  shows the calls *your* parser made for the open file: every rule method with
  the source it covered, the tokens it checked, its errors and recoveries. It
  also shows the errors your compiler raised but did not print because they
  came too soon after the previous one, and where a crashing parser threw.
  Click a node to select its source; move the caret and the innermost rule
  around it is selected. The view's title-bar button hides the terminals.
- **Bytecode view** — once your code generator works (`+ Code`), the
  *Show Bytecode* button in the editor title opens the code *your* compiler
  generated for the file, beside it, grouped by method, as your handout's
  `Decoder` lists it. Calls name the method they land in; Ctrl+click
  (Cmd+click) a method name to go to its declaration; move the caret into a
  method and the listing scrolls to it. It updates as you type.
- **Highlighting from your symbol table** — with the same `Tab`, names are
  coloured by what your compiler declared them as: classes, methods, fields,
  parameters, constants, and globals apart from locals. Until then the
  grammar's highlighting stays.
- **Compiler crashes as diagnostics** — when *your* compiler throws, the
  exception, the line of your Java that threw and the rule it was parsing are
  reported on the MicroJava line that provoked it, with the Java frames listed
  as clickable links when their sources are beside your classes.
- **Your own compiler, as you build it** — point the extension at your build
  output and it analyses with *your* scanner, parser and symbol table. The
  status bar names the milestone your classes reach (`Scanner`, `+ Parser`,
  `+ Tab`, `+ Code`), and features that need a later milestone stay off
  until you get there. The course skeleton gives you all four classes as stubs
  from day one, so the row comes from what they *do*: a class counts once it
  does anything at all, and the tooltip names the ones still stubs. A parser
  without error recovery yet is noted too - it only ever shows the first
  syntax error. When the reference compiler has to stand in for a class that
  is missing altogether, the status bar turns to the warning colour and says
  which answers are not yours. Click the status bar for the **Milestones**
  panel in the MicroJava activity bar: every row, what it unlocks, and why the
  ones above you are not reached yet.
- **Rebuild detection** — rebuild your compiler in IntelliJ or with Maven and
  the extension notices, reloads it (the status-bar icon spins meanwhile) and
  re-analyses the open files. No window reload needed. If a rebuild is ever
  missed (e.g. on a network home directory), run **MicroJava: Reload
  Compiler** (`microjava.reloadCompiler`).
- **Restricted Mode** — in an untrusted workspace only highlighting, the
  outline, completion and syntax errors are available. Analysing with a
  compiler and Run are off, since both execute code found in the workspace;
  trust the workspace to turn them on.

## Requirements

A JDK 21 or newer on `PATH` (or set `microjava.javaPath` to the `java`
executable; changing it restarts the language server), and either the course's skeleton project (which
carries everything your compiler needs to run) or `MicroJava.jar` (the
reference compiler and MicroJava VM, supplied by the course - neither is part
of this repository). Without a compiler the extension still highlights,
outlines and completes, and reports syntax errors - the status bar says so.

Which compiler answers is found in this order, first hit wins:

1. `microjava.compilerPath` - `MicroJava.jar` itself, the folder it is in, or
   your class output directory. A relative path resolves against the first
   workspace folder.
2. Your own build output: `target/classes` (Maven) or `out/production/*`
   (IntelliJ) in the nearest project root above the open `.mj` file (a folder
   with `pom.xml`, `target`, `build.gradle` or `.idea` - the course skeleton is
   an IntelliJ project), then in the workspace folders, the one holding the
   open file first.
3. `MicroJava.jar` in a workspace folder, then next to the extension.

Your own classes always win over the reference jar. The jars in your
project's `lib/` (the skeleton's javassist and gson) go right behind them; then
`MicroJava.jar`, if there is one, to supply whatever is still missing. The
compiler is invoked as:

```sh
java -cp <your classes>:lib/*.jar:MicroJava.jar ssw.mj.Compiler Program.mj   # compile: writes Program.obj
java -cp <your classes>:lib/*.jar:MicroJava.jar ssw.mj.Run Program.obj       # run
```

(`;` instead of `:` on Windows; each part is there only when it exists - with
the reference jar alone the classpath is just `MicroJava.jar`.)

## Usage

Open a `.mj` file and either click **▶ Run MicroJava File** above `void main()`,
pick the same entry from the editor context menu, or run the
`microjava.runFile` command. The file is saved first, since the compiler reads
it from disk.

A failed compile reports the error count, places each reported error on its line
in the editor, and does **not** run the program. Starting a new run stops the
previous one if it is still going.

## Language notes

MicroJava supports block comments (`/* … */`) only. `//` is *not* a comment and
is reported as a syntax error — this matches the reference compiler, so neither
the highlighting nor the comment-toggle command offers it.

## Known limitations

- With **no compiler available**, diagnostics are syntactic only: an ANTLR
  grammar cannot report an undeclared name or a type error. The status bar shows
  `MicroJava: syntax only` when this is the case.
- Below the `+ Tab` row completion is flat: every name declared anywhere in the
  file is offered, with no scope filtering.
- **Go-to-definition, references, hover and rename need a compiler with a
  working `Tab`**, and are withheld below that milestone row. Resolving a name
  to one particular declaration is the compiler's job - the syntax tier
  deliberately asserts nothing about meaning, and without scope resolution a
  jump would silently land on the wrong declaration whenever a local shadows a
  global.
- The predeclared names (`int`, `char`, `null`, `chr`, `ord`, `len`) have no
  declaration site anywhere in the file, so they can be written but never
  jumped to, hovered or renamed.
- Single-file: there is no cross-file resolution.

## License

MIT — see [LICENSE](LICENSE).

## For developers

Start with [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (processes, source
layout, how each piece works and why), and
[`mjlsp/PROTOCOL.md`](mjlsp/PROTOCOL.md) for the wire contract between the
language server and the Java adapter.

```sh
npm install
npm run antlr4ts          # regenerate src/grammar/generated/ from src/grammar/MicroJava.g4
npm run compile           # tsc -p ./  ->  out/
npm test                  # eslint + mocha unit tests (builds the Java side first)
npm run test:jvm          # only the suites that start a real adapter JVM
npm run build:java        # the mjlsp Java adapter -> mjlsp/mjlsp.jar
npm run build:stub        # a compiler whose parser hangs, crashes or prints on demand
npm run build:milestones  # mjlsp/milestones/<row>/, one class directory per milestone
npm run build:skeleton    # mjlsp/skeleton/out/<state>/, the course handout week by week
npm run test:java         # the adapter's own four self-test suites
npm run test:integration  # the VS Code integration tests
npm run test:all          # unit, Java and integration
npm run record:goldens    # re-record goldens/ from the reference compiler
npm run test:acceptance   # the acceptance protocol against the newest packaged .vsix
```

`test:acceptance` installs the newest `microjava-support-*.vsix` into an
isolated profile (`~/.mj-accept-ext`, never your own VS Code) and drives it
through four workspace layouts; package first with `npx @vscode/vsce package`.
What it cannot see - how the status bar, squiggles and hovers actually look -
still needs a person. See `tools/acceptance/run.js`.

The stub, the milestone rows and the goldens are cut from `MicroJava.jar`, so
they and the tests that need them skip on a checkout without it.

`build:skeleton` compiles the course's own handout, which ships every
`ssw.mj.impl` class as a stub: put `MicroJavaSkeleton.zip` in `mjlsp/skeleton/`
and, optionally, graded exercise submissions as
`mjlsp/skeleton/submissions/P-<n>.zip` (the four `impl` files each). It builds
`week0` and one state per submission. All of `mjlsp/skeleton/` is gitignored and
kept out of the package - it is the institute's code and a student's work - and
`jvm/skeleton.test.ts` and acceptance phase `S` skip without it.

Press <kbd>F5</kbd> to launch an Extension Development Host.

### Layout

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
| `src/client/derivationView.ts`, `derivationTree.ts` | The derivation tree: its nodes from the parser trace, and the view that asks for them and follows the caret |
| `src/client/bytecodeView.ts`, `bytecodeDocument.ts` | The bytecode view: the listing grouped by method, and the document beside the source that links back and follows the caret |
| `src/server/server.ts` | Language server: diagnostics, completion, outline, definition, references, hover, rename, semantic tokens, the token view's `microjava/tokens`, the derivation tree's `microjava/derivation`, the bytecode view's `microjava/bytecode` |
| `src/server/compilerTier.ts` | Which tier answers, the debounce in front of the compiler, reloads on rebuild |
| `src/server/diagnostics.ts` | The compiler's errors as LSP diagnostics, placed on the token they are about |
| `src/server/crashDiagnostic.ts` | A crashing compiler as a diagnostic on the `.mj` line that provoked it |
| `src/server/javaSource.ts` | Finds the student's `.java` file for a stack frame |
| `src/server/resolution.ts` | Definition, references, hover, rename and semantic tokens over the compiler's symbol table |
| `src/server/symbols.ts` | The outline, and the names completion offers (`SymbolCollector`) |
| `src/server/completions.ts` | Completion items |
| `src/shared/tier.ts` | What the client and server say to each other about the active tier and milestone |
| `src/adapter/` | The client half of the `mjlsp` bridge: wire contract, one process, supervision, trace and symbol join, milestone capabilities, use resolution |
| `src/grammar/MicroJava.g4` | MicroJava grammar, transcribed from the official EBNF |
| `src/tools/` | Developer scripts: golden recording, spikes |
| `tools/acceptance/` | The acceptance protocol, automated against a packaged `.vsix` |
| `mjlsp/` | The `mjlsp` Java adapter and its wire contract - see `mjlsp/PROTOCOL.md` |
| `docs/ARCHITECTURE.md` | How the pieces fit together, and why |
| `syntaxes/microjava.tmLanguage.json` | TextMate highlighting grammar |
| `planning/` | Ideas for later, and risks already investigated |

Note that `ssw.mj.Compiler` **exits 0 even when compilation fails** and writes
its errors to stdout, so the exit code cannot be used to detect failure — see
`src/client/runOutput.ts`.
