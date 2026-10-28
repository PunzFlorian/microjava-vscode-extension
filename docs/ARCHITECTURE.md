# Architecture

MicroJava Support is a VS Code extension, a language server, and a small Java
adapter called `mjlsp`. The adapter loads the **student's own MicroJava
compiler** (their build output, or the reference `MicroJava.jar`) and answers
questions about a `.mj` buffer with it: errors, tokens, the parser's call
trace, and the symbol table.

The core idea: diagnostics and symbols come from whatever compiler is
configured, not from a grammar the extension maintains. The course changes the
MicroJava spec a little every year; the student's compiler follows that change
and the extension follows the compiler, so no extension update is needed. A
bundled ANTLR grammar covers only what must work without a compiler (outline,
fallback completion, and syntax errors when no compiler is available).

The wire contract between the language server and `mjlsp` is documented in
[`mjlsp/PROTOCOL.md`](../mjlsp/PROTOCOL.md).

## Processes

```mermaid
flowchart LR
    subgraph host["VS Code extension host"]
        client["Client<br/>src/client<br/>status bar, Run, watchers,<br/>compiler resolution"]
    end
    subgraph ls["Language server (Node)"]
        server["Server<br/>src/server<br/>tiers, diagnostics,<br/>resolution, outline"]
        sup["AdapterSupervisor<br/>src/adapter<br/>one CompilerHost per compiler"]
    end
    subgraph jvmA["JVM: mjlsp (compiler A)"]
        mjA["mjlsp/src<br/>read loop + worker"]
        tclA["TracingClassLoader<br/>student's ssw.mj.impl.*"]
    end
    subgraph jvmB["JVM: mjlsp (compiler B)"]
        mjB["mjlsp/src"]
        tclB["TracingClassLoader"]
    end
    client -- "LSP over IPC<br/>+ microjava/* notifications" --> server
    server --> sup
    sup -- "JSON-RPC over stdio" --> mjA
    sup -- "JSON-RPC over stdio" --> mjB
    mjA -- reflection --> tclA
    mjB -- reflection --> tclB
```

The client decides *which* compiler to use and tells the server. The server
owns all language features and asks the supervisor for analyses. The supervisor
keeps one `mjlsp` JVM per distinct compiler classpath and starts it lazily on
the first request. Inside the JVM, the compiler's classes are loaded through the
course handout's `TracingClassLoader`, which instruments the parser so every
rule call is recorded.

### One edit, end to end

```mermaid
sequenceDiagram
    participant E as Editor (client)
    participant S as Language server
    participant A as AdapterSupervisor
    participant J as mjlsp JVM
    E->>S: didChange (version n)
    E->>S: pull diagnostics
    S-->>E: unchanged (previous resultId)
    Note over S: debounce ~300 ms after last edit
    S->>A: analyze(path, source)
    A->>J: mj/analyze (FIFO queue)
    J-->>A: errors, tokens, trace, symtab
    A-->>S: AnalyzeResult
    Note over S: discard if a newer version superseded it
    S->>E: workspace/diagnostic/refresh
    E->>S: pull diagnostics
    S-->>E: full report (compiler errors)
```

## Source layout

| Path | What lives there |
|---|---|
| `src/client/` | Extension host: activation, compiler resolution, watchers, status bar, Run command and CodeLens |
| `src/server/` | Language server: tier policy (`compilerTier.ts`), diagnostics, crash diagnostic, resolution (goto/refs/hover/rename), outline and completion |
| `src/adapter/` | Node side of `mjlsp`: wire types (`protocol.ts`), one process (`connection.ts`), supervision (`supervisor.ts`), milestone model (`capabilities.ts`), trace tree, symtab join, use resolution |
| `src/shared/` | `tier.ts`: the notifications, the `microjava/tokens`, `microjava/derivation` and `microjava/bytecode` requests and `TierState` that client and server agree on |
| `src/grammar/` | `MicroJava.g4` and the generated ANTLR parser (ANTLR tier) |
| `src/tools/` | Developer scripts (`recordGoldens.ts`) |
| `mjlsp/src/` | The Java adapter: `Main`, `Rpc`, `Json`, `Worker`; `compiler/` holds everything that touches the compiler reflectively |
| `mjlsp/test/` | Java self-tests (`npm run test:java`) |
| `mjlsp/stub/` | Source of the stub compiler whose parser hangs or crashes on demand |
| `mjlsp/build-*.mjs` | Build test compilers from local, gitignored inputs: `build-stub` (hang/crash parser), `build-milestones` (one class dir per row), `build-skeleton` (the course handout and graded submissions laid over it) |
| `goldens/` | Recorded `mj/analyze` responses, so pure transforms are tested on real compiler output without a JVM |
| `test-fixtures/` | `.mj` programs used by goldens and tests (valid, broken, crashing, hanging, shadowing) |
| `src/test/unit/` | Mocha unit tests per layer (`adapter/`, `client/`, `server/`); `unit/jvm/` holds the suites that start a real adapter JVM (`npm run test:jvm`) |
| `src/test/integration/` | VS Code integration tests (`npm run test:integration`) |
| `tools/acceptance/` | Acceptance run against a packaged `.vsix` |

Inputs cut from `MicroJava.jar` or the course handout are gitignored; the
scripts and tests that need them skip with exit 0, and CI asserts the exact
passing/pending counts so a silently skipped suite fails the check.

### Layering rule

ESLint (`eslint.config.mjs`) enforces the process boundaries:

- `src/server` may not import `vscode` (the language server has no such module).
- `src/client` may not import `vscode-languageserver` (it talks to the server
  through `vscode-languageclient`).
- `src/adapter` and `src/shared` import neither `vscode` nor any LSP package.

The last rule is what makes the adapter and the tier vocabulary unit-testable
in plain Node, and it keeps the adapter usable by a client that is not an
editor. For the same reason `server.ts` (which opens a connection on load)
holds only wiring; policy lives in pure modules with clock, adapter and
filesystem injected.

## Two tiers & the hard rule

The split is **structure vs resolution**, not syntax vs semantics.

- **ANTLR tier**: outline, breadcrumbs and fallback completion, from the parse
  tree, on every keystroke. It must survive half-written files and the absence
  of any compiler, so it is never gated.
- **Compiler tier**: correctness diagnostics and everything that needs a name
  resolved to one declaration (goto-definition, references, hover, rename,
  semantic tokens).
  It is the compiler the student is graded by.

**Hard rule: the ANTLR tier emits no diagnostics while a compiler is
available.** The grammar is best effort; when the spec changes, it may
under-report but must never flag valid code. Unscoped, the rule would remove
the only feedback for a student with no compiler, so:

- Configured but not yet probed counts as *available*: the server publishes
  the compiler tier optimistically ("checking ..."), so valid code never
  flashes ANTLR errors. The same holds during a reload.
- *Ruled out* (missing infrastructure, row below `parser`, probe threw,
  supervisor gave up) counts as unavailable, and the ANTLR tier speaks again.
  "Below `parser`" is the one rule-out that leaves the compiler usable: its
  scanner still answers the token view (see "Token view").
- One failed analysis (timeout, crash) does **not** rule out: the next version
  may be fine. The tier stays and the reason goes into the status detail.

Diagnostics use the pull model. While a compiler answer is pending, the server
returns `unchanged` with the previous `resultId` (no flicker); when the answer
lands it calls `diagnostics.refresh()`. A newer document version supersedes a
pending analysis: a parse already running is not cancelled (it is milliseconds),
its result is discarded; one still queued is withdrawn (`wanted`) and never runs,
so behind a hanging parse only the newest version spends the restart budget. Timeouts, exits and desyncs drop the pending entry so
the next pull retries, bounded by the supervisor's restart budget; any other
failure leaves the JVM up and is not retried, since retrying would loop.

The status bar shows tier and milestone row (`TierState` in
`src/shared/tier.ts`); the tooltip flags backfilled classes, missing error
recovery, and classes still at handout stubs. Notifications sent before the
initialize response are lost, so `onInitialized` re-sends the tier state.

In an untrusted workspace (Restricted Mode) the client resolves no compiler,
so only the ANTLR tier runs, and Run refuses: both would execute code found in
the workspace.

## Token view

The first feature the `scanner` row gets. `Pipeline.analyze` drives `parse()`,
so it needs a parser; `mj/scan` runs the student's scanner alone (`Tokens`, the
same pass `analyze` uses for `tokens`) and, unlike `analyze`, keeps the
scanner's own lexical errors. It is capped at 10,000 tokens (a scanner that
advances but never returns `eof` would otherwise produce 200,000) and says why
it ended early: `limit`, `stalled` (the same token at the same position twice,
the handout's stub) or `null`.

`CompilerTier.scan` asks only when `scannable`: a probe passed with a row of at
least `scanner` and no missing infrastructure. The "below `parser`" rule-out
keeps it; a supervisor that gave up clears it. Otherwise the answer is the
status-bar detail, which already explains the gap in the student's terms.

The server answers `microjava/tokens` from the open buffer, uncached. The client
(`src/client/tokenTree.ts`) asks only while the view is visible: on editor
switch, 300 ms after an edit, and on every tier notification (the row decides
whether there are tokens). An answer for an older request or document version
is dropped. A row's click is a command (`microjava.revealToken`), not a
selection listener, so selecting the caret's row (`tokenIndexAt`) cannot jump
the editor back. Between an edit and the next answer the caret's row can be a
few characters off.

## Derivation tree

The first feature the `parser` row gets beyond diagnostics: the student's own
`Parser`'s calls for the open buffer, rebuilt from the recorder trace every
`mj/analyze` already carries (see "Trace model"). No protocol change and no
extra JVM call.

The server answers `microjava/derivation` from `CompilerTier.derivation`: the
last analysis of the document (version-blind, like `analysisFor`), `pending`
while none exists, or why there is none - below `parser` (gate
`derivationTree` in `capabilities.ts`), ruled out, or no compiler. It never
schedules an analysis; the diagnostics pull does. When an analysis lands or
fails, `onReady` also sends `microjava/analysed {uri}`, so the view re-asks
once per analysis instead of per keystroke.

The model (`src/client/derivationView.ts`, no `vscode` import) builds the tree
with `buildTraceTree`:

- Rule nodes carry the student's method name and span; `scan` entries are
  dropped; `check` leaves are shown unless the view's toggle hides them, in
  which case their errors move up to the calling rule.
- Each printed error claims the first trace error with the same position
  (the lookahead token) and message, in emission order. The rest are the
  errors `errDist` kept off the printed list, shown dimmed as "not printed"
  (`Garbage.mj`: 6 printed, 21 not).
- Unclosed nodes read "never returned": an exception skipped their exit entry
  (crash or panic mode). A crash adds a node naming the exception.
- Roots and the path down to every error and unclosed node start expanded.
  Tree item ids are the trace's uniquified names, so what the student opened
  stays open across analyses.
- A click selects the node's span with the width of its last token, from the
  analysis's token list (trace tokens carry no label to measure). The caret
  selects `deepestRuleAt`.

The client (`src/client/derivationTree.ts`) asks while the view is visible: on
editor switch, on `microjava/analysed` for the active file, and on every tier
notification. A `pending` answer keeps the tree already shown for that file.

## Bytecode view

The `code` row's feature: the code the student's own `Code` generated for the
open buffer, listed by their handout `ssw.mj.codegen.Decoder` and shown as a
read-only document beside the source (`microjava.showBytecode`, an editor
title button). The Decoder is in every student build, so no reference jar is
needed.

`mj/analyze` carries `code` (protocol 6): `Code.pc`, `Code.mainpc` and the
Decoder's `adr: instruction` lines, split into pairs; `{error}` when the
student's `Code` or the Decoder throws; null after a crash or panic. Methods
carry `adr` in the symtab, their start address.

The server answers `microjava/bytecode` from `CompilerTier.bytecode`, the same
last-analysis lookup as the derivation tree but gated at `code` (gate
`bytecode` in `capabilities.ts`: below it the reference jar's `Code`
generates). It joins each `Meth` to its ANTLR declaration by name (MicroJava
has no overloading), and only when the analysis is of the current version: an
older version's lines can point at another method.

The model (`src/client/bytecodeView.ts`, no `vscode` import) groups the
instructions by method start, in code order, with whatever precedes the first
method as the synthetic `<clinit>` (the symtab filters it out). A `call` names
the method it lands in. Methods that share an address each get a header, so
an `adr` never set shows as empty methods rather than vanishing. Compile
errors add a "probably incomplete" line.

`src/client/bytecodeDocument.ts` serves the `microjava-bytecode:` documents
(language `microjava-bytecode`, a small TextMate grammar), re-asks on
`microjava/analysed` for their source and on every tier notification, and keeps
the last listing over a `pending` answer. Method names are document links to
the declaration (`#L<line>,<col>`); the source caret scrolls a visible listing
to its method, once per method entered.

**The mapping is per method, not per statement.** `Code` keeps no line table,
and the trace comes from the course's `Recorder`, which never sees `code.pc`.
Per-statement mapping would mean patching course classes in javassist's pool,
the area of the stale-parser bug (see "Rebuild/recycle flow").

## Scoped completion

Completion merges the two tiers rather than choosing one, because it fires
while the line is half typed: exactly when a student's parser is weakest.

- **Where the caret is** comes from ANTLR on the current buffer
  (`SymbolCollector.methodScopes`). MicroJava methods are global and follow one
  another, so the caret's method is the last one that starts before it.
- **What is visible** comes from the compiler: that method's members, then the
  program's, the chain `Tab.find` walks. Fields are not in scope inside a
  method; they are offered only after a `.`, by walking the designator's
  types (`a[i].b.`). A singleton is a `Var` of an unnamed class, so the adapter
  sends its fields as `members`.
- **Names the compiler has not seen yet** (typed since its last good analysis)
  are added from ANTLR, after the compiler's own and never over them. The
  one exception is a variable whose type was edited since (`Node n;` to
  `Tree n;`): ANTLR's declaration replaces the compiled one, or `n.` would
  keep offering `Node`'s fields until a clean analysis lands. Singletons are
  left alone (their compiled type is not written in the source).

The table is `CompilerTier.goodAnalysisFor`: the newest analysis with a symbol
table that neither crashed nor panicked. It is not version-checked, on purpose:
everything is matched by name, never by offset, so a stale table can at worst
offer a name just deleted. Rename and semantic tokens, which place edits and
colours at offsets, cannot make that trade. It is gated at `tab` like
resolution; below it, or with no good analysis yet, the flat ANTLR list answers,
except after a `.`: there the same field walk runs over ANTLR's declarations
alone (`fallbackCompletions`), since every name but a field is wrong there.

## Milestone detection

The course builds the compiler one class per exercise. Rows, in course order:

| Row | Adds class |
|---|---|
| `nothing` | (configured compiler, nothing started yet) |
| `scanner` | `ssw.mj.impl.Scanner` |
| `parser` | `ssw.mj.impl.Parser` |
| `tab` | `ssw.mj.impl.Tab` |
| `code` | `ssw.mj.impl.Code` |

The row is the **lower of two ladders** (`src/adapter/capabilities.ts`):

- **Presence**: which of the four classes are in the student's *primary*
  classpath entry (`probe.classes`), walked from the bottom and stopping at the
  first gap. The reference jar behind the student is never counted: it carries
  a complete `ssw.mj.impl`. The shallow probe only reads class entries and never
  loads a class, because loading the parser instruments and freezes it.
- **Behaviour**: the course handout ships all four classes as compilable stubs,
  so presence alone puts week one at `code`. A deep probe runs one check per
  exercise over adapter-owned fixtures (scanner reaches `eof` with a real
  token; the smallest program parses and leaves a trace; `main` reaches the
  symbol table; `pc`/`mainpc` moved). Stubs are first on the classpath, so
  they shadow the reference jar and their behaviour is observable.

Neither ladder works alone. Behaviour is blind to a *deleted* class: the
reference jar backfills it, so every row (even an empty directory) parses
identically. Presence is blind to stubs.

Derived flags:

- `backfilled`: classes above the presence row that the reference jar answers
  for. Stated explicitly, because a `parser`-row student otherwise sees semantic
  errors from a `Tab` they did not write.
- `unfinished`: classes present but still stubs, named so the student knows
  what to fill in next.
- `recovers`: whether the parser reports more than the first syntax error. A
  flag, not a milestone; nothing is gated on it.
- `missingInfrastructure`: template classes, javassist or gson absent from the
  whole classpath. A classpath defect, ruled out with a fix-the-classpath
  message rather than shown as a low row.

**Gating.** `supports(row, feature)` says what a row is *allowed* to offer,
independent of what is implemented, so a later feature cannot light up on the
wrong row by accident. Diagnostics need `parser`; resolution features need
`tab` (below it the jar's `Tab` would answer, and a confidently wrong jump is
worse than none). Below `parser` the compiler is ruled out and the message
names the stub that blocks.

Run is not gated by row. It refuses while any class is in `unfinished`: a stub
compiles, and a stub `Code` reports "No errors." and writes an empty `.obj`
that the VM calls corrupted. A class the reference jar stands in for runs.

The client shows all of this in the **milestone panel** (`src/client/milestones.ts`,
a view in the MicroJava activity-bar container, which the status-bar item opens): every row, what it unlocks, and why
the rows above are not reached. It renders the `TierState` the status bar already
receives, so there is no extra notification.

The server probes deep once per load and per rebuild, never per keystroke. The
milestone is held separately from the tier state and survives an analysis
failure; it is `null` while unprobed (distinct from `nothing`) and reset on a
compiler change.

## Compiler resolution & classpath

Two kinds of compiler exist: the self-contained reference `MicroJava.jar`
(javassist, gson and the institute template inside), and a student's build
output directory holding only `ssw.mj.impl.*`. The jar is not part of the
repository or the `.vsix`; it is located at run time.

Candidate order (`compilerCandidates` in `src/client/compilerPath.ts`), first
existing wins:

1. `microjava.compilerPath` (a directory yields `<dir>/MicroJava.jar`, then
   `<dir>` itself; `${workspaceFolder}` is expanded, VS Code does not do it).
   If it is set and neither exists, `findCompiler` stops there: the ANTLR
   tier, and a warning naming the setting. Falling through would analyse with
   another compiler while the student believes theirs is in use.
2. Build outputs of project roots walking up from the active `.mj` file
   (markers: `pom.xml`, `target`, `build.gradle(.kts)`, `.idea`; the walk
   stops at a workspace folder or `/`).
3. Build outputs of workspace folders, the one holding the active file first.
4. `MicroJava.jar` in workspace folders, then in the extension directory.

Nothing found means the ANTLR tier. A student's output always beats the
reference jar: analysing with the reference while the student believes it is
their own work is the failure this order prevents.

The classpath (`compilerClasspath`): a jar stands alone. A directory gets
itself, then the project's `lib/*.jar` (the handout ships javassist and gson
there), then the first existing reference jar. The student's entry must come
first or the reference parser shadows theirs.

**A compiler is one classpath string**, entries joined with `path.delimiter`,
primary first. It stays a single string because it identifies a JVM: the
supervisor keys one process per string. Use `joinEntries`, `splitEntries` and
`primaryOf` from `src/adapter/protocol.ts`; never split by hand. User-facing
text names the primary entry only.

Resolution depends on the active editor (student projects need not be
workspace folders), so it reruns on editor change, but republishes to the
server only when the answer changes: republishing drops the class loader and
re-probes. Granting workspace trust republishes too.

## Rebuild/recycle flow

A student rebuilds in IntelliJ or Maven while the editor stays open, and the
milestone may move.

**Client.** Every classpath entry is watched: a directory via `**/*.class`
below it, a jar via its parent folder for that file name (catches
write-temp-then-rename). Create, change and delete all count (deleting
`Tab.class` moves the row down). The root of every searched project is watched
too, for its build output directories and `MicroJava.jar` appearing or going
(`compilerSearchWatchTargets`): the output of a first build does not exist yet,
and `mvn clean` deletes it. Such an event re-resolves, and republishes only if
the answer changed. Watchers are re-armed on every resolution, also one whose
answer did not change, so they always watch what was last searched. The
client sends only a thin notification:

- `microjava/compilerPath`: a different compiler. The server drops all
  analyses, the row and any rule-out.
- `microjava/compilerChanged`: same path, rebuilt contents.

**Server** (`CompilerTier`), on `compilerChanged`, debounced ~500 ms after the
last event because probing mid-build reads half old, half new classes:

1. Clear rule-out, backfill and pending analyses.
2. Publish `reloading` (optimistic compiler tier, spinning icon).
3. `clearFailures`: reset the supervisor's restart budget, so a compiler that
   kept failing is tried again.
4. `recycle`: queued in the supervisor, behind any in-flight analysis.
5. Clear `reloading`, probe deep, re-pull diagnostics.

A build that outlasts the debounce starts a second reload while the first is
still recycling or probing. Every reload and compiler change bumps
`generation`; a reload or probe that finds it moved on drops its result, so
the newest probe decides, not the one that answers last.

A rebuild is the only event besides a config change that can undo a rule-out.

**Adapter.** `mjlsp` reuses one class loader across requests: `Recorder.reset()`
is injected into `parse()` and the parser's statics are constants, while a new
loader per compile would leak classes. `mj/recycle` drops it. A new loader
alone is not enough: javassist's JVM-wide `ClassPool` caches the instrumented
`Parser` frozen with its old bytecode, so recycle also detaches it from the
pool.

**Recycle after damage.** An unbalanced trace means a rule method threw on the
way out, leaving compiler state mid-flight (e.g. `Tab` inside an unclosed
scope). The result in hand is kept (it is the evidence) and the supervisor
queues a recycle in front of the *next* request. Not done for `panicked`: the
handout keeps `Tab`/`Code` per `Parser` instance, so the next parse starts
clean, and recycling would reload on every keystroke with a syntax error.

**Full restart.** `microjava.reloadCompiler` and a `microjava.javaPath` change
restart the whole language server (new JVMs, fresh resolution and watchers).
This is the escape hatch for watchers that miss events on network homes, or an
adapter that exhausted its restart budget. Restarts are serialised, because
stop/start on a client mid-transition throws.

## Adapter process model

**One JVM per compiler.** javassist's `ClassPool.getDefault()` is a JVM-wide
singleton and `TracingClassLoader` instruments a class only while it is
unfrozen, so a second, different `ssw.mj.impl.Parser` in the same JVM silently
gets the first one's bytecode. Comparing two compilers therefore needs two
processes. The JVM is long-lived because starting one costs ~200 ms, too much
per keystroke.

**Node side.** `AdapterConnection` owns exactly one process:

- Spawns `java -cp <mjlsp.jar>:<entries> mjlsp.Main --compiler <entries>` with
  absolute entries and a fresh temp directory as cwd, removed on exit (the
  handout's `TracingClassLoader` calls `debugWriteFile()`, which would
  otherwise write `ssw/mj/...class` into the student's workspace).
- stdout is the JSON-RPC transport; stderr carries crashes and framing
  complaints.
- A `java` that cannot be spawned surfaces as `onSpawnError` (Node emits only
  `error`, possibly never `exit`).
- `shutdown` sends `mj/shutdown`, waits, then kills.

`AdapterSupervisor` keys one `CompilerHost` (one process, one FIFO queue) per
classpath string:

- **Handshake**: on each process start an `mj/probe` job goes to the front of
  the queue. A protocol mismatch, or an error answer to the handshake, gives up
  for good, since a stale `mjlsp.jar` reproduces it on every restart. A
  handshake that times out or dies is an ordinary restart.
- **Serialised, no coalescing**: matches the adapter's single worker. The
  server already debounces; a queue that silently drops requests is wrong for
  a non-editor client. A caller may withdraw its own queued analysis: `wanted()`
  is asked when the job reaches the front, and `false` rejects it with
  `AdapterSupersededError` without running it.
- **Deadlines**: soft (2 s) is only reported by the adapter (`mj/status
  deadline-exceeded`) and passed on, never acted on; hard is enforced by
  killing the process: 5 s for analyses and scans, 20 s for the handshake and
  the probe, which follow a cold JVM start (slow on NFS lab machines). Soft
  must be below both (checked in the constructor).
  Timed-out requests are not retried: the same source would hang again.
- **Restart budget**: timeouts, unexpected exits (any code) and desyncs kill
  the process and count a failure; more than 3 within 60 s gives up
  (`AdapterUnavailableError`) until `clearFailures`. Restarts are lazy. An
  unspawnable `java` gives up immediately, since no restart can fix it.
- **`-32803` is an answer**, not a broken process: the adapter caught a
  `Throwable` and stayed up, so it is handed to the caller without a restart.
- **Generation stamping**: every started process gets a number, and callbacks
  from a superseded generation are ignored. A killed JVM's `exit` arrives after
  its replacement started; read as a fresh crash it would charge a second
  failure and leak a JVM.

**Java side** (`mjlsp/src/mjlsp`; details in PROTOCOL.md "Threading"):

- `System.out` is redirected to stderr at startup, so a debugging `println` in
  the student's compiler cannot corrupt a frame. The channel writes to the raw
  stdout descriptor, not a `PrintStream`, so a broken pipe is an `IOException`
  that stops the adapter.
- The read loop answers shallow `mj/probe` and `mj/shutdown` (so shutdown works
  during a hung parse) and rejects bad parameters at once. Deep probe,
  `mj/analyze` and `mj/recycle` run on one daemon worker thread. Java cannot
  abort a non-cooperating thread, so a looping parser can only be reported and
  then killed by the client.

## Reflection boundary

Nothing in `mjlsp` is compiled against the MicroJava compiler.
`TracingClassLoader` intercepts every `ssw*` class name and defines it itself
instead of delegating, so those classes live in a namespace that is not
assignment-compatible with the adapter's. The compiler is therefore reached
only by reflection (`mjlsp/src/mjlsp/compiler/Reflect.java`), and a bare JDK is
the whole build dependency, which is also why `mjlsp.jar` can ship inside the
`.vsix`.

## Trace model

The handout's `Recorder`, injected by `TracingClassLoader` into
`ssw.mj.impl.Parser`, logs an enter/exit entry for every rule method (any method
whose name starts upper-case), `check`, `scan`, error and recovery. That flat
list is the derivation tree, taken from the student's own parser rather than a
grammar, so it follows their compiler and the yearly spec automatically.

### Trace tree (`src/adapter/trace.ts`)

- The tree link is `in`, the enclosing entry's uniquified `name`
  (`Statement$7`); `parent` is transient and does not survive Gson. Root
  entries have no `in`.
- A rule's span runs from its enter entry's `laToken` (first token of the
  production) to its exit entry's `token` (last consumed). Exit `laToken`
  would overshoot by one token.
- `token` is the last token consumed *anywhere*, so a rule that matches nothing
  ends before it starts (`CheckInc` on `i++`). Such nodes get no span and
  `matchedNothing = true`; this is normal.
- javassist `insertAfter` is not `asFinally`: an exception escaping a rule
  skips its exit entry, so a tree can be unbalanced (`unclosed`, `unmatched`,
  `dangling`). Imbalance is reported, not assumed away.
- Children stay in source order at every level; the join depends on it.

### Symtab join (`src/adapter/join.ts`)

`ssw.mj.symtab.Obj` has no source position. The trace has structure but no
resolution, `Tab` has resolution but no positions; joining them gives both.

- A declaration site is a `check(ident)` whose immediate enclosing rule is in
  `DECLARATION_RULES` (Program, ConstDecl, GlobalVarDecl, VarDecl, ClassDecl,
  SingletonDecl, MethodDecl, FormPars). The name is looked up in the container
  the trace nesting implies.
- Scope comes from rule nesting, not from `Tab.openScope()/closeScope()`, which
  leave no trace entries (only `Parser` is instrumented).
- Single pass in source order: a `MethodDecl`'s name binds in the program,
  its parameters and locals after it in the method. MicroJava has no block
  scope, so the chain is at most `[method, program]`.
- `unresolved` (site without symbol) and `unpositioned` (symbol without site)
  are normally empty; measured 100 % in both directions on eight fixtures,
  three of them damaged. A null symtab (crash) gives an empty join.
- Rule names are the reference parser's; a student who renames one loses the
  join for it.

### Use resolution (`src/adapter/useResolution.ts`)

Needed because of shadowing (`test.mj`: `arr` is a global `int[]` and a local
`Inner[]`). Built on the join's bindings so the two cannot drift; symbols are
compared by identity, so both directions share one `Symtab` graph.

- Use rules: `Designator` (base through the scope chain, then each `.field` in
  the previous ident's type, or in a singleton's own fields), `Type` and
  `Factor` (type names).
- `predeclared` (`int`, `len`, `ord`, ...) is an answer: no declaration site
  exists.
- Every identifier token is either a declaration or a use (measured 109/109
  uses resolved on every accepted fixture). That completeness is what makes
  references complete and rename safe.

### Resolution and rename safety (`src/server/resolution.ts`)

Definition, references, hover and rename answer one question: which
declaration does the name under the caret mean. One trace tree and one join per
request; declarations are checked first, then uses. Definition and hover
return null off an identifier, for unresolved names, and for predeclared ones.

Rename refuses rather than guesses, because a missed occurrence still compiles
and means something else. It refuses when:

- the analysis is not of the current document version;
- **any scanner `ident` token with that name is unclaimed**, i.e. neither a
  declaration nor a use (a student rule not in `DECLARATION_RULES`/`USE_RULES`
  consumed it, or it was never reached); the message names the consuming rule;
- the target is not an identifier, is a keyword or predeclared, or the new
  name collides in the same container;
- **the new name would change what a use means** through shadowing across the
  scope chain: a use of another symbol (or an unresolved use) with the new name
  that the renamed symbol would now be found first for, or a use of the renamed
  symbol that an inner declaration of the new name would now hide. Shadowing
  that changes no use stays allowed;
- the target is a field and a `.field` use of the same name is unresolved
  (`m.next` with `m` undeclared): it may be this field, and nothing says which.

Refusals are LSP `InvalidRequest` errors, raised from `prepareRename` where
possible so they appear before a name is typed. The row gate (`tab` or above)
is applied in `server.ts`.

## Crash vs PanicMode

A student's compiler throwing is a normal outcome, not an RPC error: the dead
parse still reported errors, the independent scanner pass still produced
tokens, and the unbalanced trace says which rule it died in. `mj/analyze`
answers with a `crash` object (see PROTOCOL.md "Crash and panic").

- **Crash**: the root cause is reported (`wrappedBy` names the wrapper), frames
  in `ssw.*` count as compiler code, capped at 32. On the crash path each
  collection step (errors, symtab, tokens, trace) may fail independently.
- **PanicMode**: `Errors.PanicMode` is the handout parser's own way of stopping
  at the first error before the error-recovery exercise. It is answered as
  `panicked: true`, its error is already in `errors`, and no recycle follows.

`src/server/crashDiagnostic.ts` turns a crash into one diagnostic (source
`microjava`, code `compiler-crash`), placed first so the student debugs their
Java, not their MicroJava:

- **Java location**: instrumentation keeps the line-number table, so the top
  `ssw.*` frame is the student's real `Parser.java:N`. Up to 8 compiler frames
  become `relatedInformation` links; adapter and JDK frames never do.
- **MicroJava location**: the deepest unclosed *rule* node in the trace (ties to
  the later one; `scan`/`check` nodes skipped); its enter `laToken` is where
  the construct began. Falls back to 1:1.
- **Message**: `NullPointerException at Parser.java:143 while parsing Statement (Crash.mj:4)`.
- **Source lookup** (`javaSource.ts`): the `.java` file is searched only near
  classpath directories (`src/main/java`, `src`, ... up to 4 ancestors up).

## Position conventions

| Source | Line | Column |
|---|---|---|
| Compiler (`mjlsp`, trace, tokens) | 1-based | 1-based, inclusive; a name at col 9 spans `9 .. 9+len-1` |
| LSP | 0-based | 0-based, half-open |
| ANTLR | 1-based | 0-based |

`compilerRange` in `src/server/ranges.ts` converts.

- The compiler reports a point; the width comes from the same analysis's token
  stream (`widthOf`; punctuation `val` is `"none"`, so the label is measured;
  `eof` is one character).
- Errors are reported at the lookahead (`x = undefinedVar;` reports at the
  `;`). If the message has an argument and the preceding token's `val` equals
  it, the squiggle moves there. `TOKEN_EXPECTED` never moves, so it stays where
  the fix goes.
- `errorCount` and the reported errors should match; a difference is surfaced
  (`unreportedErrorCount`), not asserted away.
- ANTLR outline: recovery-synthesised `<missing IDENT>` tokens are dropped, and
  `range` is widened to contain `selectionRange`, since VS Code otherwise fails
  the whole `documentSymbol` request.

## Design decisions

| Decision | Why |
|---|---|
| Two tiers: ANTLR for structure, the compiler for correctness | Structure must always be available, imperfect is fine; diagnostics must be correct, wrong is harmful. The usual split (rust-analyzer, clangd, TypeScript). |
| The ANTLR tier emits no diagnostics while a compiler is available | Neutralises the yearly spec change: the grammar may degrade to best effort without ever flagging valid code. Scoped so a student without a compiler still gets syntax errors. |
| The ANTLR tier may under-report, never over-report | Accepting broken code is harmless when the compiler reports it; flagging valid code is not. Tests pinning such gaps are named `known divergence: ...`. |
| Configured-but-unprobed counts as available | Otherwise valid code would briefly show grammar errors that are then withdrawn. |
| Completion merges: scopes from the compiler's last good analysis, position and new names from ANTLR | Completion fires mid-edit, where a student's error recovery is weakest and an analysis is a debounce plus a JVM away. Matching by name makes a stale table safe; the flat ANTLR list stays the fallback. |
| Goto-def, references, hover and rename belong to the compiler tier | Each needs a name resolved to one declaration; without scope resolution a shadowing local sends the jump to the wrong place. Outline stays in the ANTLR tier. |
| Derivation tree from `Recorder` + `TracingClassLoader`, not a grammar | It is the student's parser's call structure, so it tracks their compiler and the spec with zero grammar maintenance. |
| Symbol positions by joining the trace with `Tab` | `Obj` carries no position. Key: a `check(ident)` directly under a declaration rule, scope from rule nesting; measured 100 % in both directions. |
| `errors` from `Errors.getErrors()`, codes recovered by a reflected reverse map | The only source that sees lexical errors; the trace has suppressed errors. Measured 3080/3080 on a synthetic sweep, and rebuilt by reflection so reworded messages need no update. |
| Long-lived JVM, not `java -jar` per keystroke | JVM startup is ~200 ms. |
| One JVM per compiler | javassist's static `ClassPool` would hand a second `Parser` the first one's bytecode. |
| Reuse one class loader; recycle on rebuild or damage, detaching `Parser` from the pool | Parser state does not leak between parses; a loader per compile leaks classes, and a new loader without detaching keeps the pre-rebuild parser. |
| Adapter surface is transport-agnostic | Compiler positions and plain paths, no LSP types, so non-editor clients can share the core. |
| Detection classpath is not the execution classpath | The reference jar is safe for running but would hand a student a milestone they have not reached; the row is decided from their own entry. |
| Find the compiler from a candidate list, never ask | Project layout varies per student. The walk up from the edited file goes first, so two projects in one window each get their own build output. |
| Startup announcements are sent from `onInitialized` | A notification sent during `initialize` never reaches the client. |
