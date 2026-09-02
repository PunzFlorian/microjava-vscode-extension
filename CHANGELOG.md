# Change Log

All notable changes to the "microjava-support" extension are documented in this
file, following [Keep a Changelog](http://keepachangelog.com/).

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
