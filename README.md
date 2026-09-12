# MicroJava Support

VS Code language support for **MicroJava**, the teaching language used in the
compiler construction course at JKU Linz. Syntax highlighting, live diagnostics
from a real MicroJava compiler, completion, an outline, navigation and rename,
and a one-click compile-and-run for `.mj` files.

## Features

- **Syntax highlighting** for `.mj` files (TextMate grammar).
- **Live syntax diagnostics** while typing, from an ANTLR parser generated from
  the official MicroJava EBNF.
- **Completion** for the classes, singletons, methods, globals, constants,
  fields, parameters and locals declared in the current file, plus the language
  keywords.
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
- **Compiler crashes as diagnostics** — when *your* compiler throws, the
  exception, the line of your Java that threw and the rule it was parsing are
  reported on the MicroJava line that provoked it, with the Java frames listed
  as clickable links when their sources are beside your classes.

## Requirements

A JDK 21 or newer on `PATH`, and a MicroJava compiler. Set
`microjava.compilerPath`, or put `MicroJava.jar` (the reference compiler and
MicroJava VM) in the workspace folder. Without one the extension still
highlights, outlines and completes, and reports syntax errors - the status bar
says so. The compiler is invoked as:

```sh
java -jar MicroJava.jar Program.mj      # compile: writes Program.obj
java -cp MicroJava.jar ssw.mj.Run Program.obj   # run
```

## Usage

Open a `.mj` file and either click **▶ Run MicroJava File** above `void main()`,
pick the same entry from the editor context menu, or run the
`microjava.runFile` command. The file is saved first, since the compiler reads
it from disk.

A failed compile reports the error count, places each reported error on its line
in the editor, and does **not** run the program.

## Language notes

MicroJava supports block comments (`/* … */`) only. `//` is *not* a comment and
is reported as a syntax error — this matches the reference compiler, so neither
the highlighting nor the comment-toggle command offers it.

## Known limitations

- With **no compiler available**, diagnostics are syntactic only: an ANTLR
  grammar cannot report an undeclared name or a type error. The status bar shows
  `MicroJava: syntax only` when this is the case.
- Completion is flat: every name declared anywhere in the file is offered, with
  no scope filtering.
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

## Development

```sh
npm install
npm run antlr4ts   # regenerate src/antlr/* from src/antlr/MicroJava.g4
npm run compile    # tsc -p ./  ->  out/
npm test           # eslint + mocha unit tests
npm run build:java # the mjlsp Java adapter -> mjlsp/mjlsp.jar
npm run test:java  # the adapter's own two suites
npm run test:all   # unit, Java and the VS Code integration tests
```

Press <kbd>F5</kbd> to launch an Extension Development Host.

### Layout

| Path | Contents |
|------|----------|
| `src/extension.ts` | Client activation, `microjava.runFile`, compiler invocation and output parsing |
| `src/server.ts` | Language server: diagnostics, completion and the outline, one analysis cached per document version |
| `src/compilerTier.ts` | Which tier answers a diagnostics pull, and the debounce in front of the compiler |
| `src/compilerDiagnostics.ts` | The compiler's errors as LSP diagnostics, placed on the token they are about |
| `src/tier.ts` | What the client and server say to each other about the active tier |
| `src/adapter/` | The client half of the `mjlsp` bridge: wire contract, one process, supervision, trace and symbol join |
| `mjlsp/` | The `mjlsp` Java adapter and its wire contract - see `mjlsp/PROTOCOL.md` |
| `src/compilerOutput.ts` | Parses errors out of the compiler's stdout, for the run command |
| `src/SymbolCollector.ts` | Collects declared names from the parse tree |
| `src/MicroJavaCodeLensProvider.ts` | The Run CodeLens |
| `src/antlr/MicroJava.g4` | MicroJava grammar, transcribed from the official EBNF |
| `syntaxes/microjava.tmLanguage.json` | TextMate highlighting grammar |
| `MicroJava.jar` | Reference compiler and MicroJava VM |

Note that `ssw.mj.Compiler` **exits 0 even when compilation fails** and writes
its errors to stdout, so the exit code cannot be used to detect failure — see
`src/compilerOutput.ts`.
