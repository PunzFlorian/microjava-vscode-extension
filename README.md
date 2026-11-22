# MicroJava Support

VS Code language support for **MicroJava**, the teaching language used in the
compiler construction course at JKU Linz. Syntax highlighting, live diagnostics
from a real MicroJava compiler, completion, an outline, navigation and rename,
and a one-click compile-and-run for `.mj` files.

![The MicroJava views: milestones, tokens and the derivation tree beside a program](media/screenshots/overview.png)

## Features

The extension grows with your compiler. Without one it still highlights,
outlines, completes and reports syntax errors. Point it at your own build and
it analyses with *your* scanner, parser, symbol table and code generator,
turning on each feature once your compiler has the part it needs.

### Always available

- **Syntax highlighting** for `.mj` files.
- **Syntax errors** from a built-in parser of the official grammar, whenever no
  compiler of yours can answer. The status bar says which one is talking.
- **Outline**: the breadcrumb bar, the Outline view and `Ctrl+Shift+O`.
- **Completion** of the names declared in the file, plus the keywords.
- **Run button**: a CodeLens above `void main()` compiles the file and runs it
  on the MicroJava VM, with the output in the *MicroJava* output channel.

### Unlocked by your compiler

The status bar shows the milestone your classes reach. Click it for the
**Milestones** panel: every row, what it unlocks, and why the next one is not
reached yet.

| Milestone | Unlocks |
|---|---|
| `Scanner` | **Your lexical errors** as squiggles, and the **token view**: every token your scanner produces, with those errors in place |
| `+ Parser` | **Your compiler's errors** as squiggles, its **crashes** as diagnostics, the **derivation tree** |
| `+ Tab` | **Go to definition, references, hover, rename**, highlighting by declared kind, scoped completion |
| `+ Code` | **Bytecode view**: the code your compiler generated, beside the source |

The views live in the **MicroJava** activity bar, except the bytecode, which
opens from the *Show Bytecode* button in the editor title. All of them follow
the caret, and clicking an entry selects its source.

- **Token view**: kind, value and position of each token, and a note when your
  scanner stops advancing or never reaches the end of the file.
- **Derivation tree**: the rule methods your parser called, with the source
  each covered, the tokens it checked, its errors and recoveries. It also shows
  the errors your compiler suppressed because they came too close to the
  previous one, and where a crashing parser threw. The button in its title bar
  draws the same tree as a graph beside the source, like the course's
  `Visualizer`.
- **Bytecode view**: grouped by method, as your handout's `Decoder` lists it.
  Calls name the method they land in; Ctrl+click (Cmd+click) a method name to
  go to its declaration.
- **Crashes**: when your compiler throws, the exception and the line of your
  Java that threw show up on the MicroJava line that provoked it, with
  clickable stack frames.
- **Navigation and rename** use your compiler's own symbol table, so a local
  that shadows a global resolves to the local. Rename refuses rather than
  guesses when it cannot see every use.

![An error from your own compiler, shown inline](media/screenshots/diagnostic.png)

![A crash in your Parser, reported on the MicroJava line that caused it](media/screenshots/crash.png)

### Working with your build

- **Stubs don't count.** The course skeleton ships all four classes as stubs,
  so a class counts once it *does* something. The tooltip names the ones still
  stubs, and notes a parser that has no error recovery yet.
- **Stand-ins are flagged.** When the reference compiler has to fill in for a
  class you don't have, the status bar turns to the warning colour.
- **Rebuilds are picked up.** Rebuild in IntelliJ or with Maven and the open
  files are re-analysed, no window reload needed. If one is ever missed, run
  **MicroJava: Reload Compiler**.
- **Restricted Mode**: in an untrusted workspace only highlighting, outline,
  completion and syntax errors are on, since analysing and running execute
  code from the workspace.

## Installation

The extension is not on the Marketplace; it ships as a `.vsix` file. It needs
VS Code 1.136 or newer.

1. Download `microjava-support-<version>.vsix` from the
   [latest release](https://github.com/PunzFlorian/microjava-vscode-extension/releases/latest).
2. In VS Code, open the Extensions view, click **⋯** at its top right and pick
   **Install from VSIX…**, then choose the file. Or from a terminal:

   ```sh
   code --install-extension microjava-support-<version>.vsix
   ```
3. Open your course project (or any folder with a `.mj` file) and open a
   `.mj` file. The status bar shows which compiler the extension found; see
   Requirements below if it says `syntax only`.

To update, install the newer `.vsix` the same way; it replaces the old one.

## Requirements

- A JDK 21 or newer on `PATH`, or `microjava.javaPath` set to the `java`
  executable (changing it restarts the language server).
- A compiler: the course's skeleton project, which carries everything your
  compiler needs to run, or `MicroJava.jar`, the reference compiler and
  MicroJava VM. The course supplies both; neither is in this repository.

Without a compiler the extension still highlights, outlines, completes and
reports syntax errors, and the status bar says so.

Which compiler answers is found in this order, first hit wins:

1. `microjava.compilerPath`: `MicroJava.jar` itself, the folder it is in, or
   your class output directory. A relative path, or `${workspaceFolder}`,
   resolves against the first workspace folder. If nothing is there, the
   extension checks syntax only instead of falling back to another compiler.
2. Your own build output: `target/classes` (Maven) or `out/production/*`
   (IntelliJ) in each project root above the open `.mj` file, nearest first,
   then in the workspace folders, the one holding the open file first. A
   project root is a folder with `pom.xml`, `target`, `build.gradle(.kts)` or
   `.idea`; the course skeleton is an IntelliJ project.
3. `MicroJava.jar` in a workspace folder, then next to the extension.

Your own classes always win over the reference jar. The jars in your
project's `lib/` (the skeleton's javassist and gson) go right behind them; then
`MicroJava.jar`, if there is one, to supply whatever is still missing. The
compiler is invoked as:

```sh
java -cp <your classes>:lib/*.jar:MicroJava.jar ssw.mj.Compiler Program.mj   # compile: writes Program.obj
java -cp <your classes>:lib/*.jar:MicroJava.jar ssw.mj.Run Program.obj       # run
```

(`;` instead of `:` on Windows. Each part is there only when it exists, so
with the reference jar alone the classpath is just `MicroJava.jar`.)

## Usage

Open a `.mj` file and either click **▶ Run MicroJava File** above `void main()`,
pick the same entry from the editor context menu, or run the
`microjava.runFile` command. The file is saved first, since the compiler reads
it from disk.

A failed compile reports the error count, places each reported error on its line
in the editor, and does **not** run the program. Starting a new run stops the
previous one if it is still going. *MicroJava: Stop Run* (also in the editor
context menu while a run is going) stops it by hand. A program that prints more
than 1,000,000 characters is stopped, and a compile that takes more than 60
seconds is stopped too.

## Language notes

MicroJava has block comments (`/* … */`) only. `//` is *not* a comment: the
reference compiler reports it as a syntax error, so neither the highlighting
nor the comment-toggle command offers it.

## Known limitations

- With **no compiler available**, diagnostics are syntactic only: an ANTLR
  grammar cannot report an undeclared name or a type error. The status bar shows
  `MicroJava: syntax only` when this is the case.
- Below the `+ Tab` row completion is flat: every name declared anywhere in the
  file is offered, with no scope filtering.
- Navigation and rename are withheld below `+ Tab`: without your compiler's
  scopes, a jump would land on the wrong declaration whenever a local shadows
  a global.
- The predeclared names (`int`, `char`, `null`, `chr`, `ord`, `len`) have no
  declaration site anywhere in the file, so they can be written but never
  jumped to, hovered or renamed.
- Single-file: there is no cross-file resolution.

## Development

How the extension is built, tested and released: [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md).

## License

MIT — see [LICENSE](LICENSE).
