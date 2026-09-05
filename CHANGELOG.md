# Change Log

All notable changes to the "microjava-support" extension are documented in this
file, following [Keep a Changelog](http://keepachangelog.com/).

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
  error at the parser's *current* position, which is the lookahead token rather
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
  instead. The run now requires an `.obj` that exists *and* postdates the start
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
