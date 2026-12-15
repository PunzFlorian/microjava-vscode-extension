# Change Log

All notable changes to the "microjava-support" extension are documented in this
file, following [Keep a Changelog](http://keepachangelog.com/).

## [Unreleased]

### Added

- **Bytecode view.** From the `+ Code` row, _MicroJava: Show Bytecode_ (a
  button in the editor title) opens the code the student's own compiler
  generated, beside the source. It is listed as their handout's `Decoder`
  prints it, grouped by method. Calls name the method they land in, method
  names link to their declaration, and moving the caret in the source scrolls
  the listing to that method. When the compiler reported errors, the listing
  says the code is probably incomplete. Needs the rebuilt adapter
  (protocol 6).
- **Lexical errors from the student's scanner.** At the `Scanner` row the
  squiggles for lexical errors (`invalid symbol`, a bad char constant, ...)
  come from the student's own Scanner instead of the extension's grammar,
  which keeps the syntax errors until the Parser works. The status bar and
  the milestone panel say so.
- **Derivation tree as a graph.** _MicroJava: Show Derivation Tree as Graph_
  (a button in the Derivation Tree view's title) draws the tree top-down in a
  panel beside the source, like the course's `Visualizer`. Errors are red, the
  ones the compiler did not print dimmed; `+`/`−` opens and closes a rule,
  clicking a node selects its source, and the rule under the caret is
  highlighted. It follows the view's terminals toggle.
- **Stop Run.** _MicroJava: Stop Run_ stops a running program; it is in the
  editor context menu while a run is going. A program that prints more than
  1,000,000 characters is stopped instead of flooding the output panel, and a
  compile that takes more than 60 seconds is stopped too.

### Fixed

- After an edit, the derivation tree and its graph keep showing the last
  analysis, but clicking a node or moving the caret no longer selects by its
  old positions until the next analysis lands (#56).
- After a compiler change or rebuild, nothing is analysed until the compiler
  has been checked, so a compiler that turns out unusable no longer shows its
  diagnostics for a moment first (#55).
- A scan that an edit has made outdated is skipped instead of run. Before, a
  student's scanner stuck in a loop timed out once per keystroke while the token
  view was open, until the extension gave up on the compiler (#54).
- Switching between MicroJava tabs no longer recreates every compiler file
  watcher, so a rebuild finishing during the switch is no longer missed. They
  are recreated only when what to watch changes, and by *Reload Compiler*
  (#57).

## [0.6.0] — 2026-10-27

A derivation tree shows the calls the student's own parser made for the open
file, and every view now lives in its own activity-bar container. Eleven
fixes make the editor follow the buffer more closely and hold up on slow lab
machines, hanging parsers and first builds.

### Added

- **Derivation tree.** From the `+ Parser` row, a _Derivation Tree_ view shows
  the calls the student's own parser made for the open file: rule methods with
  their spans, the tokens each checked, errors and recoveries. Errors the
  compiler raised but kept off its output (`errDist`) are shown dimmed as
  "not printed", and after a crash the rules that never returned mark where it
  threw. A click selects the source, the caret selects the innermost rule, and
  a title-bar button hides the terminals.

### Fixed

- Definition, references, hover and rename find the name when the caret is
  right after it, where double-click and F2 leave it (#38).
- Definition, references and hover answer only from an analysis of the buffer
  as it is, not from older positions that can land on another name (#39).
- A `microjava.compilerPath` that points at nothing is reported, with only
  syntax checked, instead of silently using another compiler;
  `${workspaceFolder}` in it is expanded (#42).
- Overlapping reloads during a long build no longer leave the compiler ruled
  out while the status bar shows it in use (#41).
- The first probe after starting the JVM gets 20 s instead of 5 s, so a slow
  lab machine is not ruled out at startup (#33).
- Completion after `.` follows a variable's edited type rather than the one
  in the last good analysis (#43), and without the compiler's table offers
  the class's fields instead of every name (#40).
- While a hanging parse runs, the versions typed meanwhile are skipped rather
  than each timing out in turn, so a few pauses while typing no longer rule
  the compiler out (#34).
- A first build's output (`target/classes`, `out/production`) is picked up
  without switching editors, and a `mvn clean` is noticed (#35).
- An adapter that answers the version handshake with an error is reported
  instead of being used unverified (#36).
- The adapter stops when its output pipe breaks, and answers a deeply nested
  message with a parse error instead of dying (#44).

### Changed

- **All MicroJava views moved into their own activity-bar container**
  (Milestones, Tokens, Derivation Tree), out of the Explorer.

## [0.5.0] — 2026-10-18

The student's own compiler now drives more of the editor: completion offers
only what is visible at the caret, identifiers are coloured as their symbol
table declared them, and a token view shows what their Scanner makes of the
file. A milestone panel explains which row they are on and why.

### Added

- **Scoped completion from the student's own symbol table.** At the `+ Tab`
  row, completion offers only what is visible at the caret: the method's
  parameters and locals, then the globals, with types, constant values and
  method signatures from the compiler. After a `.` it offers the fields of the
  class or singleton before it (`list[i].`, `Cfg.`). Scopes come from the last
  analysis that produced a whole symbol table, so they survive a half-typed line
  or a crashing parser; names declared since then come from the editor's own
  parse. Below the row, completion stays the flat list it was.
- **Token view.** A _MicroJava Tokens_ view in the Explorer shows what _your_
  Scanner makes of the open file: each token's kind, value and position, with
  your Scanner's lexical errors in place. Clicking a row selects the token in the
  editor, and moving the caret selects its row. It works from the `Scanner` row
  on, before there is a parser to analyse with, and says so when the Scanner
  stops advancing, throws or never reaches the end of the file.
- **Milestone panel.** A _MicroJava Milestones_ view in the Explorer lists every
  milestone row, what each unlocks, and why the rows above are not reached (a
  skeleton stub, a class missing from the build). Clicking the status-bar item
  opens it; it also offers Reload Compiler and the MicroJava settings.
- **Semantic highlighting from the student's own symbol table.** At the `+ Tab`
  row, identifiers are coloured as the compiler declared them (class, method,
  field, parameter, constant, global or local variable). Below it, or while no
  analysis is available, the grammar's highlighting is left alone.
  Semantic highlighting is on by default for `.mj` files, even in themes that
  leave it off; the `editor.semanticHighlighting.enabled` setting still wins.
- **Restricted Mode support.** In an untrusted workspace the extension now
  declares limited support: highlighting, the outline, completion and syntax
  errors keep working, while the compiler tier and Run are off, since both
  execute code found in the workspace. Trusting the workspace turns them on.

### Fixed

- **Rename no longer captures a name from another scope** (#32). Renaming a
  local to the name of a global it uses, or a global to the name of a local in
  a method that uses it, would silently change which declaration those uses
  mean; renaming to an undeclared name in use would make the error vanish. All
  three are now refused, naming the use that would change.
- **Singleton fields (`Counter.count`) resolved to nothing**, so definition,
  references, highlighting and rename ignored them; renaming the field rewrote
  only its declaration. They now resolve, and renaming a field is refused while
  a same-named field use cannot be resolved (`m.next` with `m` undeclared).
- **A crashed or killed compiler process could leave the next request without
  its deadline.** The dead process's request failing late was taken for the
  new one's answer, so a hanging parse right after a crash was never stopped
  and two requests could run at once.
- **A Scanner or Parser constructor that throws** (the handout's Parser
  constructor builds `Tab` and `Code`) failed the whole analysis instead of
  being reported as a crash with the tokens kept.
- **Code after the program's closing `}`** (a stray `}`, a method pasted below)
  showed no syntax error before the student's own parser was in use.
- **The status-bar item opened the general settings page** instead of anything
  MicroJava-specific; it now opens the milestone panel.
- **Run on the course skeleton's stubs.** With `Code` still a stub, Run said
  "No errors." and then the VM reported a corrupted object file; with `Parser`
  still a stub it showed a Java stack trace. Run now refuses up front and names
  the classes that are still stubs.
- **Endless re-analysis after a failed analysis.** An analysis that failed
  without killing the adapter (a `-32803`) was retried on every diagnostics
  refresh, forever. Only timeouts, exits and desyncs are retried now, bounded
  by the restart budget.
- **Stale results after switching compiler.** A result, or a rule-out, from
  the previous compiler could answer for the newly selected one.
- **Reload Compiler and `microjava.javaPath` changes** could collide when
  triggered in quick succession; restarts are now serialised and their errors
  caught.
- **Run left the program's stdin open**, so a `read()` waited forever; it now
  gets end-of-file.

### Changed

- Internal cleanup: dead code removed, duplicated helpers shared, code comments
  cut to the essentials, and the architecture written up in
  `docs/ARCHITECTURE.md`.

## [0.4.0] — 2026-10-05

The editor now analyses with the **student's own compiler** as they build it,
and lights up only what their milestone supports.

Until now "the compiler" meant the reference `MicroJava.jar`. A student's
compiler is something else: the build output of the course's skeleton
project, where all four `ssw.mj.impl` classes exist as stubs from week one and
start working one exercise at a time. The extension now finds it, runs it, tells which course milestone it
has reached, follows it as it is rebuilt, and — once it has a symbol table —
answers goto-definition, references, hover and rename from it.

### Added

- **The student's build output is found and used.** With nothing configured,
  the extension looks in the project around the open `.mj` file and in every
  workspace folder for `target/classes` (Maven) or `out/production/*`
  (IntelliJ), before any `MicroJava.jar`. The course handout works as
  downloaded: its `.idea` folder marks the project, and the javassist and gson
  in its `lib/` complete the classpath, so no `MicroJava.jar` is needed. A
  class directory without them is paired with the reference jar behind it.
  `microjava.compilerPath` now also accepts a class directory.
- **Milestone gating.** The status bar names the row the compiler has reached —
  `Scanner`, `+ Parser`, `+ Tab`, `+ Code`. Because the handout ships every
  class as a stub, the row is decided by what the classes _do_: when the
  compiler loads and on every rebuild, the adapter checks whether the scanner
  reaches the end of a program, the parser parses one, the symbol table
  receives `main` and the code generator emits code. A class that has been
  started counts, finished or not - a half-written parser is the one its
  author is debugging. Stubs above the row are named in the tooltip as not
  started yet; below `+ Parser` the file goes back to the syntax tier with a
  message saying which class is not doing anything yet. A parser without error
  recovery is noted too, since it only ever shows the first syntax error.
  Where a class is missing rather than stubbed, the reference jar behind it
  answers instead: the item is tinted and the tooltip names those classes.
- **Rebuilds are noticed with the window open.** Every entry of the classpath
  is watched; one build's burst of file events becomes one reload, shown as a
  spinner in the status bar. Removing a class moves the row down, adding one
  moves it up, and a compiler that was ruled out is tried again — no setting
  has to be touched.
- **Goto-definition and find-references** at `+ Tab` and above, resolved
  through the scope chain from the student's own symbol table: a local that
  shadows a global resolves to the local, and `a.b` resolves `b` through the
  type of `a`.
- **Hover** shows the declaration as it was written (`int Func(int i)`,
  `final int const1 = 3`), highlighted on the name under the caret.
- **Rename**, built on the same complete use list, and refusing with a reason
  rather than guessing: a keyword, a name that is not an identifier, a name the
  same scope already declares, a predeclared name, or an analysis older than
  the buffer.
- **A compiler that crashes says where, in both languages.** One diagnostic on
  the construct that killed the parser, naming the exception, the line of the
  student's Java that threw and the rule and line of their MicroJava it was
  reading. When the compiler's sources sit beside its classes, the stack
  frames are listed as links into them.
- A GitHub Actions check on every pull request: `tsc`, `eslint`, the unit
  suite and the Java self-tests, on Linux. The runner cannot have
  `MicroJava.jar`, so the job asserts the exact number of tests that ran and
  skipped rather than trusting a green exit — a suite that silently stops
  running fails the check.

### Changed

- **Requires a JDK 21 or newer** (was 17). `mjlsp.jar` is now built with
  `--release 21`, which is what the reference `MicroJava.jar` itself targets,
  so nothing that could run the compiler loses the adapter.
- The adapter protocol is at version 4 (was 1): version 2 reports the four
  student classes separately from the institute's template classes, version 3
  answers a compiler crash as a result rather than an error, version 4 adds
  the behaviour checks and answers the handout's `Errors.PanicMode` as
  `panicked` rather than as a crash. `mjlsp.jar` ships inside the extension,
  so this only matters to anyone driving the adapter directly — see
  `mjlsp/PROTOCOL.md`.

### Fixed

- **A scanner that never reaches the end of the file made every keystroke
  slow**: its tokens were collected up to a cap of 200,000 - 14 MB and up to
  0.6 s per analysis on the handout's stub scanner. Collection now stops when
  the scanner stops advancing.
- **The analysis wrote class files into the student's project.** The
  handout's tracing class loader dumps every class it instruments into the
  working directory, which was the workspace folder. The adapter now runs in a
  temporary directory of its own.
- **The Run button could not run a class directory.** It invoked
  `java -jar` on the whole classpath and failed with `Unable to access
jarfile`. It now uses `-cp` with the main class, and no longer goes through
  a shell, so a path with a space in it works.
- **Two clicks on Run raced each other**, and closing the window left a running
  program behind. A new run now stops the previous one.
- **A file already open when the window opened got no diagnostics** until it was
  edited: its first diagnostics request arrived before the language server was
  up, and nothing asked again.
- **The outline failed or showed `<missing IDENT>`** while a declaration was
  half-written. Found by fuzzing every prefix of the course file.
- **A rebuilt parser was ignored** until VS Code was restarted, because
  javassist kept the previous build's instrumented class.
- **A `System.out.println` left in the student's compiler hung the editor.** It
  wrote into the adapter's protocol stream; the compiler's stdout now goes to
  stderr.
- **With no compiler at all, the status bar item never appeared.** Its first
  state was sent before the client could receive it.
- **A second project in the same window was analysed with the first project's
  compiler** — whether the two were sibling folders or two workspace folders.
  Resolution now follows the file being edited.
- A crash whose causes formed a cycle hung the adapter; an analysis could
  report `errorCount: 0` beside a list of errors; developer scripts were
  shipped in the package.

### Known limitations

- Whether the course handout ships the institute's template as source or as a
  dependency is not yet confirmed; both are handled, but only one has been
  seen.
- Completion is still flat, with no scope filtering.
- The compiler is not bundled. Keep `MicroJava.jar` in the workspace, or set
  `microjava.compilerPath`.

## [0.3.0] — 2026-09-05

No change to what the extension does. It is now built and typed against the
versions it actually runs on, rather than the ones the project scaffold picked
in its first commit.

### Changed

- **Requires VS Code 1.136 or newer** (was 1.98). This is the one change here a
  user can see: on an older VS Code the extension no longer installs, and 0.2.0
  remains the last version available there. The floor is measured rather than
  guessed — the extension host runs **Node 24.18.1 on Electron 42**, and the
  types now describe that host. Typing against the older Node hid APIs that
  exist; typing against a newer one would promise APIs the host does not have,
  which fails in a student's editor while `tsc` stays quiet.
- Upgraded the language-server stack to 10.x (`vscode-languageclient`,
  `vscode-languageserver`) and `vscode-jsonrpc` to 9.x. No call site changed —
  every LSP symbol this extension names kept its shape across the major.
- Brought the development toolchain current: eslint 10, mocha 12, TypeScript
  5.9, `@typescript-eslint` 8.69. TypeScript stops short of 7.x because
  `@typescript-eslint` does not support it yet; the code itself already
  typechecks clean under 7.0.2.

### Fixed

- The editor no longer reports errors the build does not. VS Code 1.136 bundles
  TypeScript 6.x, which stopped pulling in `node_modules/@types` packages on its
  own, so every file that imported `path`, `fs` or `child_process` was underlined
  in red while `tsc` reported nothing. The `@types` this project relies on are
  now named explicitly, and the editor, the build and the current compiler all
  agree.
- Dependency declarations are typechecked again. `skipLibCheck` was introduced
  and removed within this release; it had been masking both a missing
  `ESNext.Disposable` lib entry and a real declaration mismatch in
  `vscode-jsonrpc` 8.x that the 9.x upgrade resolves.

## [0.2.0] — 2026-09-05

Diagnostics while typing now come from the MicroJava compiler itself, rather
than from a grammar that only approximates it.

Until now the extension could tell a student that their program did not parse.
It could not tell them that a name was never declared, or that an `int` was
assigned to a `char`, because the ANTLR grammar it used has no symbol table and
no type checker. Those errors only appeared on running the file. They now
appear as you type, from the same compiler the work is graded by — which also
means the extension no longer has an opinion of its own about what is correct.

### Added

- **Semantic diagnostics off the buffer, while typing.** Undeclared names, type
  errors and lexical errors are underlined about 300 ms after the last
  keystroke, without saving and without running anything. Each carries the
  compiler's own `Errors.Message` code (`NOT_FOUND`, `INCOMP_TYPES`, …).
- **A status-bar item naming the tier that is answering.** `MicroJava: compiler`
  when the configured compiler is reporting, `MicroJava: syntax only` — warning
  coloured — when it is not, with the reason in the tooltip. The reason matters:
  "no compiler configured" and "the compiler was given up on" look identical
  otherwise.
- **`mjlsp`, a Java adapter process** that drives the compiler in-process
  through the institute's `TracingClassLoader`, and answers over JSON-RPC on
  stdio. It reports the errors, the token stream, the recorder's derivation
  trace and the resolved symbol table. The transport is deliberately not
  LSP-specific, so the same adapter can serve something other than an editor
  later.
- **The derivation trace and the symbol join**, computed and tested but not yet
  exposed: every declaration in the trace is resolved to its `Obj` in the symbol
  table, which is what goto-definition, hover and rename will need. No provider
  uses it yet.
- **`microjava.compilerPath` is honoured live.** Changing it re-points the
  running server at another compiler and re-probes it; no reload.

### Changed

- **Structure and correctness now come from different places.** The outline and
  completion are answered instantly from the ANTLR parse, because they must
  survive a half-written file and the absence of any compiler. Diagnostics come
  from the compiler when one is available. With no compiler, the ANTLR tier
  reports syntax errors exactly as before — nothing is lost, and the status bar
  says so.
- **The run command no longer publishes diagnostics while the compiler tier is
  live.** Both published under the same source, and VS Code merges by
  collection rather than by content, so every error was drawn twice.

### Fixed

- **A diagnostic could underline the wrong token.** The compiler reports an
  error at the parser's _current_ position, which is the lookahead token rather
  than the one the message names — `undefinedVar not found` is reported at the
  `;` after it. Diagnostics are now placed on the identifier the message names.
  The run command had the same defect from the first release.
- **A compiler stuck in a loop no longer freezes the editor.** Compiler work
  runs on a daemon worker thread rather than on the adapter's read loop, so the
  adapter still answers — including a request to shut down — while a parse is
  spinning. Java cannot abort an uncooperative thread, so the process is killed
  from the client side on a hard deadline and replaced; a compiler that hangs
  repeatedly is given up on and the editor falls back to syntax only rather
  than starting a JVM per keystroke.

### Known limitations

- Goto-definition, references, hover and rename are still not offered. The
  resolution they need is now measured but not wired up.
- Completion is still flat, with no scope filtering.
- The compiler is not bundled. Set `microjava.compilerPath`, or keep the jar in
  the workspace folder.

## [0.1.0] — 2026-09-02

First release that reports compilation results truthfully.

### Fixed

- **The run command claimed success unconditionally.** `ssw.mj.Compiler` exits 0
  even when compilation fails and writes its errors to stdout, so the exit code
  carried no information. Errors are now parsed out of stdout and reported as
  diagnostics on the offending line, and the program is not run.
- **A failed compile could run a stale program.** No `.obj` is written when
  compilation fails, so one left over from an earlier successful compile was run
  instead. The run now requires an `.obj` that exists _and_ postdates the start
  of this compile.
- **Block comments were reported as syntax errors.** The grammar had no comment
  rule. Block comments nest, matching the reference scanner.
- **`//` was presented as a comment** by the highlighting and the comment-toggle
  command, though the compiler rejects it. MicroJava has block comments only.
- **Multi-name declarations lost all but the first name** — `int a, b, c;`
  contributed only `a` to completion. Globals, constants, formal parameters and
  singleton names were not collected at all.
- **Lexical errors were discarded**, so an unrecognised character produced no
  diagnostic.
- **The extension did not start on opening a `.mj` file** — the language server
  and the Run CodeLens only came up after invoking the run command by hand.
- **The packaged extension could not load its parser.** `antlr4ts` was a
  development dependency and so was absent from the `.vsix`.
- **The Run CodeLens never appeared on the canonical `void main()` form**, which
  places a method's local declarations between the parameter list and the block.
- **The jar was loaded under the wrong filename**, which resolved on
  case-insensitive file systems and failed on Linux.
- **Compiler diagnostics persisted after editing**, pointing at lines that had
  since moved. They are cleared on the first edit.
- Every keystroke caused two full parses; there is now one analysis per document
  version, shared by diagnostics and completion.

### Added

- Compiler errors surfaced as editor diagnostics, not just output text.
- Completion for constants, globals, class fields, formal parameters and
  singleton names.
- A test suite: unit tests for the grammar, the symbol collector and the
  compiler output parser, plus integration tests that run in a real VS Code
  instance. Two programs from the course are included as fixtures.
- A README describing what the extension does, its requirements and its
  limitations.
