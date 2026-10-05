# Planning — ideas, not commitments

Scratch space for things this extension could do. Nothing here is scheduled and
nothing here is promised. An idea earns a place by being worth someone's time to
argue with; it earns a milestone somewhere else.

Each entry says **what the student sees**, **what it needs** (and whether we
already have it), and a rough size. Sizes are S (a day or less), M (a few days),
L (a week or more).

The recurring theme is that we already record far more than we show. The
adapter's answer to `mj/analyze` carries a derivation trace of the student's own
parser, their symbol table, their error list with recovered `Message` codes, and
their token stream — and today all of that feeds four resolution features and a
diagnostics list. Most ideas below are new views over data already on the wire.

---

## Tier 1 — cheap, and only possible because we drive the student's own compiler

### 1. Panic-mode recovery view — S/M

**Student sees**: when their parser panics, a band over the source showing
exactly which tokens were discarded and which token it resynchronized on.

**Needs**: the `error` and `recover` entries the trace already carries. Nothing
new from the adapter.

**Why it matters**: error recovery is the part of the parser students understand
least and debug blindest. They write `recoverDecl` from the slides, it
misbehaves, and the only evidence is that the error list looks wrong. This makes
the mechanism visible. As far as the survey went, nothing else shows recovery
step by step — worth doing for that reason alone.

### 2. Reference-diff as a structured set difference — M

**Student sees**: three lists — errors only the reference reports, errors only
theirs reports, errors both agree on. Positions and `Message` codes side by side.

**Needs**: two adapter processes (one per compiler — the `ClassPool` singleton
forces this, see `mjlsp/src/mjlsp/Main.java`), and the client doing the
comparison. Our `errors[]` are structured records, so this is set arithmetic on
`(code, line)` rather than text diffing.

**Open**: whether the reference compiler is available to a student at all, and
whether it should be. That is a question for the professor, not a design
decision — see *Open questions*.

### 3. "Why" panel over the trace — M

**Student sees**: clicks an error, gets a causal answer rather than a message.
*"`check` expected `ident` inside `Designator`; the scanner returned `number`;
recovery discarded `number`, `+`, `3` and resumed at `;`."* Clicking an
identifier answers why it did or did not resolve, by walking the scope chain the
join already built.

**Needs**: the trace, the error list, and the join. All present. This is a search
over an already-recorded log, not live instrumentation.

**Why it matters**: this is the single highest-value idea on the list. It is also
the one most likely to sprawl — the honest version answers three or four
question shapes well, not twenty badly.

### 4. Inlay hints naming the rule that consumed a token — M

**Student sees**: faint inline labels showing which of their parser's rule
methods consumed each token.

**Needs**: the trace plus token positions, both present.

**Caveat**: almost certainly too noisy on by default. Probably a toggle, and
probably scoped to the current line or selection.

### 5. Probe panel — "ask the compiler about this node" — M/L

**Student sees**: a panel pinned to a source position that re-evaluates as they
type, showing whatever the compiler currently believes about it — the `Obj`, its
kind, its type, its scope, the rule that produced it.

**Needs**: a generalized query over the join, rather than the four fixed LSP
requests we answer today.

**Stretch**: a search form — "every identifier that currently resolves to
nothing", "every scope with more than N symbols".

---

## Tier 2 — ordinary editor features we simply have not built

### 6. Semantic tokens — M

**Student sees**: highlighting that distinguishes local from global, field from
parameter, method from class — from the symbol table rather than a regex.

**Needs**: the join. Present.

**Why it matters beyond the obvious**: the highlighting visibly sharpens the
moment their `Tab` starts working. The milestone stops being an announcement in
the status bar and becomes something they watch happen.

### 7. Symbol table as a tree view — S

**Student sees**: their scopes and symbols in the sidebar, click to jump.

**Needs**: the symtab we already receive. Native tree view, no webview.

Cheapest real feature on this list.

### 8. Call hierarchy — M

**Student sees**: which MicroJava methods call which, both directions.

**Needs**: call sites out of the trace plus the existing join. A near-direct
extension of what goto-definition already does.

### 9. Diagnostic code actions — S

**Student sees**: a quick fix on a crash diagnostic — "show the full Java stack",
"copy a repro". We already attach `relatedInformation`; this is the other half.

**Needs**: the `data` field on the diagnostic. UI wiring only.

### 10. Token / scanner view — S/M

**Student sees**: their scanner's token stream as a live table, click a token to
jump to it.

**Needs**: `tokens[]`, already produced (a second scanner pass, not read from the
trace — see `mjlsp/PROTOCOL.md`).

Gated at the `scanner` milestone row, which currently offers nothing.

---

## Tier 3 — larger, or dependent on something outside this repo

### 11. Derivation tree view — M/L

**Student sees**: their parser's call structure as a tree, built up as they scrub
a timeline, with node ↔ source highlighting both ways.

**Needs**: the trace. The work is layout and the scrubber, not data.

Pairs with #1 — the recovery band is arguably just an annotation on this view,
and building #1 first is the cheaper way to find out whether the tree is wanted.

### 12. Bytecode view and a VM step debugger — L

**Student sees**: the generated `.obj` disassembled beside their source, and
eventually breakpoints, stepping, and a live operand stack.

**Needs**: a decoder, a source ↔ instruction mapping, and for the debugger, a DAP
adapter plus stepping hooks in the interpreter.

**Before starting this, read *Open questions*.** There is existing work on
MicroJava VM visualization inside our own institute, and spiking a debugger
without talking to them first would be careless. The compile-time half of the
pipeline is where this extension is unusual; the run-time half may not need us.

### 13. Milestone panel — M

**Student sees**: which milestone row they are on, which features that unlocks,
which it withholds, and *why* — rather than inferring it from a status bar label
and some missing context-menu entries.

**Needs**: the probe result, already present.

In a teaching tool the gating is itself content. Right now we compute a precise
answer to "what has this student implemented" and show almost none of it.

### 14. JDK acquisition — M

**Student sees**: nothing, ideally. Detect a JDK on `PATH`, and if there is none,
offer to fetch one rather than failing with a message about `JAVA_HOME`.

**Needs**: a download path and somewhere to put it.

Worth weighing against simply shipping a dev container for the course.

---

## Open questions

1. **The reference compiler.** Idea #2 needs one. Whether students may have it,
   and in what form, is the professor's call, not ours. It also interacts with
   the standing decision not to distribute `MicroJava.jar`.
2. **The VM half of the pipeline.** Existing institute work covers MicroJava
   bytecode execution visualization. Ask before building #12; the answer changes
   whether we build it, host it, or leave it alone.
3. **How much is too much.** Several ideas here put a lot on screen at once.
   Every one of them should be able to be turned off, and the default should be
   quiet.

---

## Risks that were investigated

Recorded so they are not re-litigated from first principles. Measured
2026-09-16 on JDK 26, against `MicroJava.jar` and `test-fixtures/test.mj`.

### Repeated recycling does not leak — settled

Concern: every student rebuild drives an `mj/recycle`, which drops the class
loader and defines every compiler class again. javassist's `ClassPool` is a
static singleton that retains what it has seen, so a long-lived daemon might
either leak metaspace without bound, or — worse — hand a recycled loader a
*frozen* `CtClass` and silently stop instrumenting, which would empty the trace
and take resolution down with it.

Measured over 121 analyse/recycle cycles in one JVM:

| | class space | non-class metaspace | live tracing loaders | trace entries |
|---|---|---|---|---|
| after 1 cycle | 410K | 3.79 MB | 1 | 2066 |
| after 61 cycles | 2128K | 16.15 MB | 1 | 2066 |
| after a forced GC | 409K | 4.47 MB | 1 | — |
| after 121 cycles | 2130K | 16.24 MB | 1 | 2066 |
| after a forced GC | 410K | 4.58 MB | 1 | — |

Both halves of the concern are answered. The trace stayed at exactly 2066 entries
every cycle, so instrumentation survives recycling — the frozen-`CtClass` hazard
is real between *different* compilers in one JVM (which is why there is one
process per compiler) but does not bite when the same compiler is reloaded. And
growth is entirely reclaimable: the second run of 60 cycles reached the same
ceiling as the first and dropped back to baseline, so it is deferred collection,
not retention. Ceiling is roughly 16 MB between collections. No action needed.

**Corrected 2026-09-25: "does not bite when the same compiler is reloaded" held
only because these cycles never changed a class file.** A *rebuilt* parser is a
different class at the same name, and it did bite: the pool handed the new
loader the old, frozen, instrumented `CtClass`, so the trace kept its 2066
entries while the student's edit was ignored. `mj/recycle` now detaches the
parser from the pool (`Reflect.forgetInstrumentedParser`), pinned by
`jvm/milestones.test.ts`. That means each recycle now instruments a fresh
`CtClass` rather than reusing one. The detached one becomes collectable, so the
numbers above should hold or improve, but they predate the change and have not
been re-measured.

Reproduction is a loop of `analyze` then `recycle` against one
`AdapterConnection`, sampling `jcmd VM.metaspace basic` and
`jcmd VM.classloaders`.

### We are not exposed to the self-attach deprecation — not applicable

Concern: JDK 21 and later warn on dynamically attaching a Java agent to a running
JVM, and future JDKs plan to forbid it.

It does not apply. We never use `java.lang.instrument` — there is no agent, no
`premain`, no `agentmain`, no self-attach anywhere in the tree. Instrumentation
is the institute's `ssw.mj.TracingClassLoader`, an ordinary custom class loader
that we do not own and only detect. Nothing to change, and nothing to watch for
in future JDKs on this account.

### Restart backoff — open, low priority

`AdapterSupervisor.restart` counts failures inside `restartWindowMs` and gives up
past `maxRestarts`, which is the part that matters. What it does not do is *wait*
between attempts, so a compiler that dies instantly burns the whole budget in
milliseconds rather than over the window the budget was written for. The give-up
still fires, so the failure mode is a slightly confusing message rather than a
loop. Worth a delay before the next spawn; not worth much more.

### Distribution — open

Publishing to Open VSX (needed by editors that cannot use the Microsoft
marketplace) now requires passing a pre-publish security scan and separately
claiming namespace ownership. Neither is hard; both take longer than expected the
first time. Nothing to do until there is something to publish.
