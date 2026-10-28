# Planning: ideas, not commitments

Things this extension could do. Nothing here is scheduled or promised.

Each entry says what the student sees, what it needs (and whether we already
have it), and a rough size: S (a day or less), M (a few days), L (a week or
more).

The adapter's answer to `mj/analyze` carries the student's own derivation
trace, symbol table, error list with `Message` codes, and token stream. Most
ideas below are new views over that data.

## Shipped

These were on this list and are now in the extension (see `CHANGELOG.md`):

- Semantic highlighting from the student's symbol table (0.5.0).
- Token view (0.5.0).
- Milestone panel (0.5.0).
- Derivation tree view (0.6.0), without the timeline scrubber first imagined
  for it.
- Bytecode view (unreleased). The VM step debugger that was paired with it is
  still open, as #9.

---

## Tier 1: cheap, and only possible because we drive the student's own compiler

### 1. Panic-mode recovery band (S/M)

**Student sees**: when their parser panics, a band over the source showing
which tokens were discarded and which token it resynchronised on.

**Needs**: the `error` and `recover` entries the trace already carries. The
derivation tree already lists errors and recoveries as nodes; this would mark
the skipped tokens in the source itself.

**Why**: error recovery is the part of the parser students understand least.
They write `recoverDecl` from the slides, it misbehaves, and the only evidence
is a wrong-looking error list. As far as the survey went, nothing else shows
recovery step by step.

### 2. Reference diff as a set difference (M)

**Student sees**: three lists: errors only the reference reports, errors only
theirs reports, and errors both report, with positions and `Message` codes side
by side.

**Needs**: two adapter processes, one per compiler (the `ClassPool` singleton
forces this, see `mjlsp/src/mjlsp/Main.java`), and the comparison in the
client. `errors[]` are structured records, so this is set arithmetic on
`(code, line)`, not text diffing.

**Open**: whether students should have the reference compiler at all. That is
the professor's call; see *Open questions*.

### 3. "Why" panel over the trace (M)

**Student sees**: clicks an error and gets a cause instead of a message:
*"`check` expected `ident` inside `Designator`; the scanner returned `number`;
recovery discarded `number`, `+`, `3` and resumed at `;`."* Clicking an
identifier explains why it did or did not resolve, by walking the scope chain
the join already built.

**Needs**: the trace, the error list and the join, all present. It is a search
over a recorded log.

**Why**: the most valuable idea here, and the one most likely to sprawl. Aim
for three or four kinds of question answered well.

### 4. Inlay hints naming the rule that consumed a token (M)

**Student sees**: faint inline labels naming which rule method of their parser
consumed each token.

**Needs**: the trace and token positions, both present.

**Caveat**: too noisy on by default. Probably a toggle, limited to the current
line or selection.

### 5. Probe panel: ask the compiler about this node (M/L)

**Student sees**: a panel pinned to a source position that updates as they
type, showing what the compiler currently believes about it: the `Obj`, its
kind, type and scope, and the rule that produced it.

**Needs**: a general query over the join, beyond the fixed LSP requests we
answer today.

**Stretch**: a search form, such as "every identifier that resolves to nothing"
or "every scope with more than N symbols".

---

## Tier 2: ordinary editor features not built yet

### 6. Symbol table as a tree view (S)

**Student sees**: their scopes and symbols in the sidebar; click to jump.

**Needs**: the symbol table we already receive, in a native tree view. The
cheapest real feature on this list.

### 7. Call hierarchy (M)

**Student sees**: which MicroJava methods call which, in both directions.

**Needs**: call sites from the trace plus the existing join; close to what
go to definition already does.

### 8. Diagnostic code actions (S)

**Student sees**: a quick fix on a crash diagnostic, such as "show the full
Java stack" or "copy a repro". Crash diagnostics already carry
`relatedInformation`; this is the other half.

**Needs**: the `data` field on the diagnostic. UI wiring only.

---

## Tier 3: larger, or dependent on something outside this repo

### 9. VM step debugger (L)

**Student sees**: breakpoints, stepping and a live operand stack while their
program runs on the MicroJava VM.

**Needs**: a source to instruction mapping, a DAP adapter and stepping hooks in
the interpreter. The bytecode view already provides the listing.

**Read *Open questions* first.** Our own institute has existing work on
MicroJava VM visualisation; talk to them before spiking a debugger. The
compile-time half of the pipeline is where this extension is unusual; the
run-time half may not need us.

### 10. JDK acquisition (M)

**Student sees**: ideally nothing. If there is no JDK on `PATH`, offer to fetch
one instead of failing with a message about `JAVA_HOME`.

**Needs**: a download source and somewhere to put it. Weigh it against
shipping a dev container for the course.

---

## Open questions

1. **The reference compiler.** Idea #2 needs one. Whether students may have it,
   and in what form, is the professor's call. It also touches the standing
   decision not to distribute `MicroJava.jar`.
2. **The VM half of the pipeline.** Existing institute work visualises MicroJava
   bytecode execution. Ask before building #9; the answer decides whether we
   build it, host it or leave it alone.
3. **How much is too much.** Several ideas put a lot on screen at once. Each
   should be possible to turn off, and the default should be quiet.

---

## Risks that were investigated

Recorded so they are not argued again from scratch. Measured 2026-09-16 on
JDK 26, against `MicroJava.jar` and `test-fixtures/test.mj`.

### Repeated recycling does not leak (settled)

Concern: every student rebuild sends an `mj/recycle`, which drops the class
loader and defines every compiler class again. javassist's `ClassPool` is a
static singleton that keeps what it has seen, so a long-lived daemon might leak
metaspace without bound, or hand a recycled loader a *frozen* `CtClass` and
silently stop instrumenting, which would empty the trace and break resolution.

Measured over 121 analyse/recycle cycles in one JVM:

| | class space | non-class metaspace | live tracing loaders | trace entries |
|---|---|---|---|---|
| after 1 cycle | 410K | 3.79 MB | 1 | 2066 |
| after 61 cycles | 2128K | 16.15 MB | 1 | 2066 |
| after a forced GC | 409K | 4.47 MB | 1 | — |
| after 121 cycles | 2130K | 16.24 MB | 1 | 2066 |
| after a forced GC | 410K | 4.58 MB | 1 | — |

The trace stayed at 2066 entries every cycle, so instrumentation survived. The
growth is reclaimable: the second 60 cycles reached the same ceiling (about
16 MB) as the first and dropped back to baseline after a GC. No action needed.

**Corrected 2026-09-25.** These cycles never changed a class file. A *rebuilt*
parser is a different class under the same name, and there the pool did hand
the new loader the old, frozen `CtClass`: the trace kept its 2066 entries
while the student's edit was ignored. `mj/recycle` now detaches the parser from
the pool (`Reflect.forgetInstrumentedParser`), pinned by
`jvm/milestones.test.ts`, so each recycle instruments a fresh `CtClass`. The
numbers above should hold or improve, but have not been re-measured since.
(The frozen-`CtClass` problem between *different* compilers in one JVM is why
there is one process per compiler.)

To reproduce: loop `analyze` then `recycle` against one `AdapterConnection`,
sampling `jcmd VM.metaspace basic` and `jcmd VM.classloaders`.

### Self-attach deprecation does not apply (settled)

Concern: JDK 21 and later warn when a Java agent is attached to a running JVM,
and future JDKs plan to forbid it.

We never use `java.lang.instrument`: no agent, no `premain`, no `agentmain`, no
self-attach. Instrumentation is the institute's `ssw.mj.TracingClassLoader`,
an ordinary custom class loader that we only detect. Nothing to change or watch.

### Restart backoff (open, low priority)

`AdapterSupervisor.restart` counts failures inside `restartWindowMs` and gives
up past `maxRestarts`, which is the part that matters. It does not *wait*
between attempts, so a compiler that dies instantly uses up the whole budget in
milliseconds instead of over the window. The give-up still fires, so the result
is a confusing message, not a loop. Worth a delay before the next spawn, and
not much more.

### Distribution (open)

The extension ships only as a `.vsix` on GitHub releases. Publishing to Open
VSX (for editors that cannot use the Microsoft marketplace) needs a pre-publish
security scan and a separate namespace claim. Neither is hard; both take longer
than expected the first time.
