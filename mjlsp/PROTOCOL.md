# The `mjlsp` wire protocol

`mjlsp` is a JVM that hosts one MicroJava compiler and answers questions about
MicroJava source over stdio. The extension's language server is its only client
today; a stdio LSP server and an agent-facing MCP skin are meant to be further
clients of the same contract, which is why nothing below mentions documents,
URIs or ranges.

Protocol version: **5**. Declared in `mjlsp.Main.PROTOCOL_VERSION` and in
`src/adapter/protocol.ts` (`PROTOCOL_VERSION`), and returned by `mj/probe` as
`adapter.protocol`. See [Version history](#version-history).

For how the extension uses this contract, see
[`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md).

## Transport

JSON-RPC 2.0, one message per frame, framed the way LSP frames its messages:

```
Content-Length: <bytes>\r\n
\r\n
<utf-8 json>
```

`Content-Length` counts **bytes**, not characters. Unknown headers are ignored
and a bare `\n` is tolerated, so the client may use any conforming writer — the
extension uses `vscode-jsonrpc`, which is where the framing choice comes from:
it gives bidirectional notifications and request cancellation for free.

**stdout is the transport.** The adapter writes nothing else there; anything it
has to say outside a response goes to stderr or to an `mj/log` notification.
The student's compiler runs in the same JVM and may print, so before serving
the adapter keeps the real stdout for the channel and points `System.out` at
stderr: a leftover debugging `println` in a student's parser reaches the
client's stderr log instead of landing inside a frame.

## Launching

```
java -cp mjlsp.jar<sep><compiler> mjlsp.Main --compiler <compiler>
```

`<sep>` is `:` or `;` (`File.pathSeparator`). `<compiler>` is a classpath of
one or more entries, each a jar or a directory of `.class` files: a student's
`target/classes` first, with the reference `MicroJava.jar` last to supply the
template and libraries their build output lacks. It appears twice on purpose:
on the classpath so the JVM can load it, and as an argument so the adapter can
describe and verify each entry.

**The working directory is the client's to choose, and must be a scratch
directory.** The handout's `TracingClassLoader` calls javassist's
`debugWriteFile()` on every class it instruments, writing `ssw/mj/...class`
into the JVM's working directory; inherited, that is the student's workspace
folder. `AdapterConnection` gives each JVM a fresh directory under the system
temp folder, removes it on exit, and resolves every classpath entry to an
absolute path first so nothing depended on the old one.

**One process serves exactly one compiler.** This is a constraint, not a
simplification. javassist's `ClassPool.getDefault()` is a static singleton and
the institute's `TracingClassLoader` instruments a class only while it is
unfrozen, so a second, *different* `ssw.mj.impl.Parser` loaded into the same
JVM silently gets the first one's instrumented bytecode, ordered by classpath.
Comparing a student's compiler against the reference therefore means two
processes, with the comparison done by the client. (`mj/recycle` is the one
deliberate exception, and it has to drop the cached parser from the pool to
get away with it - see there.)

## Threading, and what a deadline means here

The thread reading stdin does not run the compiler. Everything that touches it —
`mj/analyze`, a **deep** `mj/probe`, `mj/recycle` — is queued onto one worker
thread; everything else is answered on the read loop. So responses can arrive
out of order, which JSON-RPC allows and `vscode-jsonrpc` correlates by id.

This is not about throughput. `parse()` runs a *student's* parser, which can
loop forever; on the read loop, one non-terminating program would freeze the
whole adapter, so no further request could even be read and a client would have
nothing to tell "slow" from "hung" and no way to stop it politely.

The worker is **single-threaded**, so requests stay serialised — one class
loader, one injected recorder, and a trace that can only be attributed to the
parse that produced it. `mj/recycle` is queued rather than answered on the read
loop for both of those reasons: `Pipeline` is synchronised, so running it inline
would block on the parse in progress and reintroduce the freeze, and recycling
*before* that parse finished would drop the loader out from under it.

Both worker threads are **daemons**. A hung task cannot be aborted — Java offers
no way to stop a thread that is not cooperating, and interrupting a tight loop
that never blocks does nothing — but making them daemons means the JVM still
exits once the read loop returns. `mj/shutdown` therefore works *during* a hang.
The client's hard kill remains the backstop, for what that cannot reach.

Any compiler-touching request may carry a **soft deadline**:

```jsonc
{ "deadlineMs": 2000 }   // optional; absent or <= 0 means no report
```

It is **advisory**. When a task outstays it, the adapter sends one `mj/status`
notification and nothing else happens: the task keeps running and its result is
still delivered if it ever finishes. That is the honest contract — the adapter
cannot enforce a deadline, so it reports one, and the client decides whether to
keep waiting or kill. What the report buys is the ability to tell a slow compile
from a parse that is never coming back, without inferring it from silence.

Nothing in `mjlsp` is compiled against the MicroJava compiler. It is reached
reflectively, because `TracingClassLoader` intercepts every `ssw*` name and
defines it itself rather than delegating, which puts those classes in a
namespace that is not assignment-compatible with the adapter's own. A bare JDK
(`--release 21`) is the whole build dependency, which is also what lets
`mjlsp.jar` ship inside the `.vsix` while the compiler jar cannot.

## Requests

### `mj/probe`

```jsonc
{ "deep": false, "deadlineMs": 2000 }   // both optional
```

Describes the adapter and the configured compiler. A **shallow** probe (the
default) runs none of it. A **deep** probe additionally loads the parser and
parses a fixture to fill in the two tracing checks below - and is *not*
side-effect free: the parser ends up instrumented and frozen in the compiler's
shared `ClassPool`. That is what this process exists for, but it is why shallow
is the default.

```jsonc
{
  "adapter":        { "version": "0.1.0", "protocol": 5 },
  "java":           { "version": "26.0.1", "vendor": "Homebrew" },
  "compiler":       { "path": "/w/target/classes", "kind": "directory", "present": true,
                      "entries": ["/w/target/classes", "/w/MicroJava.jar"] },
  "classes":        { "ssw.mj.impl.Scanner": true, "ssw.mj.impl.Parser": true,
                      "ssw.mj.impl.Tab": false, "ssw.mj.impl.Code": false },
  "infrastructure": { "ssw.mj.TracingClassLoader": true, "ssw.mj.Recorder": true, "…": true },
  "libraries":      { "javassist": true, "gson": true },
  "tracing":        { "parserLoads": null, "traceNonEmpty": null },
  "behaviour":      null,
  "warnings":       []
}
```

`compiler.kind` is one of `jar`, `directory`, `missing` (the path does not
exist), `unset` (no `--compiler` was given) or `unreadable` (a file that is not
a readable jar). `classes`, `infrastructure` and `libraries` are all empty when
there is nothing to inspect.

The three class maps are scoped differently, and the difference is the whole
point of them:

| Map | Looked for in | Absent means |
|---|---|---|
| `classes` | the **primary entry only** — `compiler.path` | the student has not written it yet. **Not a warning** |
| `infrastructure` | **every** entry | the classpath is broken. Warns |
| `libraries` | **every** entry | the classpath is broken. Warns |

`classes` holds exactly the four classes a student writes —
`ssw.mj.impl.{Scanner,Parser,Tab,Code}` — because those decide their milestone,
and the reference jar behind them carries a complete `ssw.mj.impl`. Counting
the jar's copies would report a milestone the student has not reached and offer
them goto-definition backed by a solution they did not write. Everything else
is infrastructure the jar is *there* to supply: whether the institute's
template lands in a student's `target/classes` or stays a dependency is not
known and varies, so scoping it to the primary entry would rule out every
student in the second case.

Presence in the primary entry is the only signal for a class that is
**missing**; behaviour cannot see one:

- **With the reference jar behind the student's entry** — which is what the
  adapter needs anyway, for javassist and gson — every milestone row parses a
  fixture identically, *including an empty directory*. `TracingClassLoader`
  loads from the whole classpath, so the jar backfills a missing `ssw.mj.impl`
  class.
- **With `ssw/mj/impl/*` stripped out of the jar**, almost nothing runs:
  javassist resolves `Parser`'s references to `Tab` and `Code` while
  instrumenting it, so the lower rows fail to load their own parser at all.

A class that is present but still a handout stub is the opposite case, which
`behaviour` (below) covers. `src/adapter/capabilities.ts` is the client-side
model combining both, and `mjlsp/milestones/` holds one class directory per row
to test it against.

The probe is **inspection-only**: it reads class entries out of the jar or off
disk and never loads a class. A probe that loaded `ssw.mj.impl.Parser` eagerly
would instrument it and freeze it in the shared `ClassPool`, deciding the
outcome of the compile it is supposed to be describing.

A shallow probe leaves `tracing` as `null` - not `false` - so that *unknown* is
never mistaken for *this compiler cannot trace*. A deep probe replaces them with
measurements, and adds `traceEntries` and, on failure, a `detail` explaining
what to look at. The two checks fail differently, which is why both exist:

| Check | Fails how | Needs |
|---|---|---|
| `parserLoads` | **Loudly.** A renamed `t`/`la` field is `CannotCompileException: [source error] no such field: t` | a real load |
| `traceNonEmpty` | **Silently.** A rule method named `program()` instead of `Program()` loads clean, has `__recorder__`, and traces nothing — the loader detects rules by `Character.isUpperCase(name.charAt(0))` | a real parse of a known-good fixture |

Checking only the first reports full tracing support on a parser that will never
produce a tree.

**`behaviour`** (protocol 4) is null on a shallow probe and, on a deep one, says
which of the student's classes have been *started*:

```jsonc
"behaviour": {
  "scanner": true, "parser": true, "recovery": false, "tab": false, "code": false,
  "details": { "recovery": "threw ssw.mj.Errors$PanicMode",
               "tab": "main did not reach the symbol table",
               "code": "no code was generated for a program with a main (pc 0, mainpc -1)" }
}
```

It exists because the course handout ships all four `ssw.mj.impl` classes as
compilable stubs, so `classes` reports a week-one student as finished. The stubs
shadow the reference jar, which makes their behaviour visible where presence is
blind. Each check asks whether the class does anything at all - a stub fails at
once, a half-written class is the one its author is debugging:

| Check | Passes when | The handout's stub |
|---|---|---|
| `scanner` | a known-good program scans to `eof` with at least one token besides `none` | `none` at 1:1, forever |
| `parser` | the smallest program parses without throwing and leaves a trace (errors allowed) | empty `Program()`, panics at 1:1 |
| `tab` | `main` reaches the symbol table | `insert` returns `noObj` |
| `code` | `Code.pc > 0` and `Code.mainpc >= 0` after that parse | 0 and -1 |
| `recovery` | two syntax errors are both reported - a flag, not a milestone | panics on the first |

`details` holds the reason for each failing check, a throwable as `threw
<root cause>`. Each check is isolated, so one that throws costs only itself;
`tab` and `code` reuse the `parser` check's parse and fail with "needs the
parser check to pass" when it did not.
The client takes the row as the lower of presence and the first failing check;
see `src/adapter/capabilities.ts`.

### `mj/analyze`

```jsonc
{ "path": "Test.mj", "source": "program Test { … }", "deadlineMs": 2000 }
```

Analyses the buffer, never the file on disk. `path` is only a label for
messages and defaults to `<buffer>`; a missing `source` is `-32602`, refused on
the read loop rather than queued behind a parse. `deadlineMs` is optional and
advisory — see the threading section.

```jsonc
{
  "path": "Test.mj",
  "errors": [
    { "line": 6, "col": 9, "message": "undefinedVar not found",
      "code": "NOT_FOUND", "argument": "undefinedVar" }
  ],
  "errorCount": 1,
  "tokens": [
    { "kind": "ident", "label": "identifier", "line": 1, "col": 9,
      "val": "Test", "numVal": 0 }
  ],
  "trace": [
    { "in": "Program$1", "name": "check$3", "params": { "expected": "identifier" },
      "type": "check", "operation": "exit",
      "laToken": { "kind": "lbrace", "line": 1, "col": 14, "numVal": 0, "val": "none" },
      "token":   { "kind": "ident",  "line": 1, "col": 9,  "numVal": 0, "val": "Test" } }
  ],
  "symtab": {
    "predeclared": ["int", "char", "null", "chr", "ord", "len"],
    "program": { "name": "Test", "kind": "Prog", "type": null, "level": 0,
                 "members": [ /* SymbolInfo */ ] }
  },
  "code": { "pc": 22, "mainpc": 5,
            "instructions": [ { "adr": 0, "text": "enter 0, 0" }, { "adr": 8, "text": "call -8 (=0)" } ] },
  "messageWarnings": [],
  "timings": { "parseMs": 3.1, "totalMs": 5.4 }
}
```

`code` is the generated code: `Code.pc`, `Code.mainpc`, and the student's own
`ssw.mj.codegen.Decoder` listing of the buffer, one `{adr, text}` per line it
printed (its text verbatim, `--error--` included). When their `Code` or the
Decoder throws, it is `{ "error": "<root cause>" }` instead, a finding about
their code generator. It is null after a crash or panic, where the buffer is a
fragment. Below the `code` row it is the reference jar's code or the stub's
empty buffer; the client gates on the row, the adapter does not know it. A
`Meth` in `symtab` carries `adr`, the address its code starts at.

`members` holds a program's globals, a class's fields and a method's parameters
then locals. A singleton is a `Var` whose type has no name (`"type": "class"`),
so it carries its fields as `members` too; nothing else would name them. A
stale adapter simply leaves them out, so this needed no version bump.

`errorCount` is the compiler's own count, sent alongside `errors` so a mismatch
is visible; it is authoritative over the classified lines.

#### Crash and panic

**A parser that throws is an answer, not a failure.** A student's compiler
crashing is the most common way it fails, so it is reported as something the
analysis *found*:

```jsonc
{
  "path": "Test.mj",
  "errors": [ /* what it managed to report before dying */ ],
  "tokens": [ /* a scanner pass of its own, so unaffected */ ],
  "trace":  [ /* unbalanced where the exception unwound - the signal */ ],
  "symtab": null,
  /* errorCount, messageWarnings and timings as in any other answer */
  "crash": {
    "exception": "java.lang.NullPointerException",
    "message": "Cannot read field \"kind\" because \"la\" is null",
    "wrappedBy": "ssw.mj.CompilerException",
    "frames": [
      { "className": "ssw.mj.impl.Parser", "methodName": "Statement",
        "fileName": "Parser.java", "line": 212, "compiler": true },
      { "className": "mjlsp.compiler.Pipeline", "methodName": "analyze",
        "fileName": "Pipeline.java", "line": 73, "compiler": false }
    ],
    "omittedFrames": 0
  }
}
```

The field is **absent** on every ordinary analysis, and on a parse that
**panicked**: `Errors.PanicMode` is not a crash but the handout's parser working
as designed before the error-recovery exercise - it reports the error, then
throws to abandon the parse. That answer carries `"panicked": true` instead; the
error is in `errors`, and `trace` is unbalanced exactly as after a crash (the
client does not recycle the loader for it - see Supervision). Matched by class
name on the root cause. Why a result rather than a `-32803`:

- **Only this side can read the trace.** The exception escapes `parse()`, and
  the recorder is reachable only from inside the pipeline that ran it. An RPC
  error carries a stack and nothing else, and the trace is the only thing that
  knows *which rule* the parser died in - the rules it unwound through are
  exactly the ones with no `exit` entry, because javassist's `insertAfter` is
  not `asFinally`.
- **The errors it already reported are real**, and so is the token stream, which
  comes from an independent scanner pass. Rejecting the request throws all of it
  away.

Three things about the shape:

- **The root cause is what is reported.** Two things wrap on the way out -
  `Reflect.asRuntime` puts a checked exception inside a `CouplingException`, and
  a student may wrap their own - and the line number worth showing belongs to
  the innermost one. `wrappedBy` names the outer one when there was one, and is
  absent otherwise.
- **`compiler` is `className.startsWith("ssw.")`**, deliberately the whole tree
  and not just `ssw.mj.impl`. Whether the institute's template ships as source
  or as a dependency is the handout's business and unanswered, so a frame in
  `ssw.mj.Errors` is claimed as compiler code and finding its file is allowed to
  fail. Everything else - the reflective call, the adapter, the executor - is
  infrastructure the student did not write and must never be offered as a jump.
- **The stack is capped at 32 frames**, with the remainder counted in
  `omittedFrames`. A `StackOverflowError` out of a left-recursive rule arrives
  with a thousand frames that all say the same thing, and the count is what
  tells the student it recursed rather than merely threw.

**Everything after the parse is collected defensively on the crash path**, and
only there: a throw out of the symbol-table walk when the parser *returned*
cleanly is an adapter defect and has to surface as one, rather than be swallowed
into an empty field. So `symtab` is `null`, and `trace` `[]`, only when reading
the wreckage failed in turn.

In short:

| Outcome | `crash` | `panicked` | `errors` | `trace` | `symtab` | Client recycles |
|---|---|---|---|---|---|---|
| ordinary parse | absent | absent | all reported | balanced | set | no |
| `Errors.PanicMode` | absent | `true` | includes the one it stopped on | unbalanced | may be null | no |
| any other throwable | set | absent | those reported before dying | unbalanced (the signal, not damage) | may be null | yes, before the next request |

`tokens` is unaffected in every case.

#### Error codes

**`errors` comes from `Errors.getErrors()` alone.** The trace is not a
diagnostic source: only `ssw.mj.impl.Parser` is instrumented, so `Scanner.error`
is invisible to it and every lexical error (`BIG_NUM`, `INVALID_CHAR`, ...)
would be lost, while it *also* carries errors that `errDist` suppressed and the
compiler never printed.

**`code` is recovered from the formatted text**, because `Errors` retains only
pre-formatted strings - `"-- line {l} col {c}: " + msg.format(params)` - with no
structured accessor and no enum. A stable code (the `Errors.Message` enum name)
is still worth having: it survives rewording and is what an "explain this
error" feature keys on.

- **Reverse map.** At startup each `Message` is rendered once, by reflection,
  with a sentinel argument; arity is found by trying one argument, then zero
  (`format()` throws on the wrong one). The rendered skeleton becomes an
  anchored regex, the first `{0}` a lazy capture and repeats a back-reference.
  Letting `MessageFormat` render handles its `''` escaping for free, and a
  message added or reworded next year needs no code change.
- **Fewest captured characters wins** when several patterns match -
  load-bearing, not a tiebreak: `INVALID_FACT` and `INVALID_STAT` are literal
  strings ending in "expected", so `TOKEN_EXPECTED`'s `^(.+?) expected$`
  matches them too, capturing 48 characters against 0. A literal-only pattern
  therefore always beats a placeholder one. A remaining tie adds a
  `messageWarnings` entry.
- `code` (and `argument`) is null when nothing matched - the error is still
  real and still shown, only unclassified. A line not in
  `-- line L col C: text` form is reported at 1:1 rather than dropped.

#### Tokens, trace and symtab

**`tokens` is a second scanner pass, not a reading of the trace.** The trace
holds only what the *parser* consumed, so it has gaps after a panic-mode
recovery. That pass's own errors are discarded; reporting a lexical error twice
would be worse than not having the pass.

**`trace` is spliced in verbatim**, serialised by the Gson inside the compiler
jar and never re-marshalled here. Consumers should know five things about it:

- The tree link is `in` — the enclosing entry's uniquified `name` — because
  `parent` is transient and does not survive serialisation. A root entry has no
  `in` key at all, since Gson omits nulls.
- A rule's inclusive span ends at its exit entry's `token`, because `laToken` is
  the next *unconsumed* token.
- **`token` is the last token consumed anywhere, not by that rule.** A rule that
  matches nothing therefore reports an end *before* its own start: `CheckInc`
  runs on every assignment to see whether a `++` follows, and on `i++` it starts
  at the `++` and inherits the `i` before it as its end. Treat an inverted span
  as no span; it is normal, not damage.
- `val` is literally `"none"` for punctuation, so switch on `kind`.
- **The key order inside `params` is not stable.** It crosses the wire in
  whatever order the compiler's own map iterated, so an `error` entry's
  `{type, message}` arrives either way round between two parses of the same
  file. Nothing may compare, hash or diff trace JSON bytewise.

**`symtab` is nullable**, and null means the parse crashed before the table
could be read - never "the compiler looked and found nothing". A client that
substitutes an empty table turns a missing answer into a wrong one.

**`symtab` carries no positions.** An `Obj` has none. Positions come from
joining the trace against this table, which happens on the client side. The
synthetic `<clinit>` that `Program()` inserts is filtered out - it has no ident
token, so it has no position and is not a symbol anyone wrote. Type names are
built with a depth cap and `Struct.toString()` is never called: it recurses
until `StackOverflowError` on `class Node { Node next; }`, the canonical linked
list.

### `mj/scan`

```jsonc
{ "path": "Test.mj", "source": "program Test # { }", "limit": 10000, "deadlineMs": 2000 }
```

The student's scanner alone, for the token view: it works at the `scanner`
row, where `mj/analyze` has no parser to drive. `path` and `source` as for
`mj/analyze`. `limit` defaults to 10,000 and is capped at 200,000; below 1 is
`-32602`.

```jsonc
{
  "path": "Test.mj",
  "tokens": [ /* as in mj/analyze; the rejected # is a `none` token */ ],
  "errors": [
    { "line": 1, "col": 14, "message": "invalid character #",
      "code": "INVALID_CHAR", "argument": "#" }
  ],
  "errorCount": 1,
  "stopped": "limit",
  "timings": { "totalMs": 1.2 }
}
```

**Unlike `mj/analyze`, `errors` are the scanner pass's own**: there is no parse
pass to take them from. `stopped` is absent when the scan reached `eof`;
otherwise it says why it ended: `limit`, `stalled` (the scanner returned the
same kind at the same position twice, the course skeleton's stub) or `null`
(`next()` returned null). A scanner that throws is answered with `crash`, shaped
as in `mj/analyze`, and `tokens` holds what it produced before.

### `mj/recycle`

Result `null`, and it takes only the optional `deadlineMs`. Drops the compiler's
class loader so the next analysis picks up a recompile - a student rebuilding
their compiler while the editor stays open. Reuse is otherwise correct and
cheaper: `Recorder.reset()` is injected into `parse()` and the parser's static
fields are constants, so no state carries between parses, while a fresh loader
per compile would define a new `Parser` class every time and leak classes.

It runs on the worker, behind whatever parse is in progress. That ordering is
the point: recycling ahead of a running analysis would pull the loader out from
under it.

A new loader alone is not enough. `TracingClassLoader` takes its bytecode from
javassist's JVM-wide `ClassPool`, which caches one `CtClass` per name. Classes
it only passes through are re-read from disk each time, but the parser is the
one class it modifies, and a modified, frozen `CtClass` keeps its old bytecode
in memory. So recycling also detaches `ssw.mj.impl.Parser` from the pool;
without that the new loader would define the parser from *before* the rebuild,
and the student's edit would be ignored until the process restarted.

The other reason to call this is an **unbalanced trace**. javassist's
`insertAfter` is not `asFinally`, so a rule method that threw skips its `exit`
entry - and whatever threw also left the compiler mid-flight, with `Tab` parked
inside a scope it never closed. The analysis in hand is still evidence and
should be kept; it is the *next* parse that would inherit the mess.

### `mj/shutdown`

No parameters, result `null`. Answered on the read loop - not the worker - so it
still works while a parse is running or hung. The adapter replies, stops
reading, and the JVM exits because the worker threads are daemons. `exit`, as a
notification, stops it without a reply.

A client should still be prepared to kill the process. A student's parser can
loop forever inside `parse()` and Java offers no way to abort a thread that is
not cooperating, so nothing in here can promise to end one - the daemon threads
make the *normal* hang exit cleanly, and the kill covers what they cannot reach.

## Notifications, adapter to client

| Method | Params | When |
|---|---|---|
| `mj/log` | `{ level: "info" \| "warn" \| "error", message }` | anything worth saying that is not a response — one is sent at startup |
| `mj/status` | `{ state, detail?, … }` | a state change worth acting on; `deadline-exceeded` is the only state sent today |

```jsonc
{
  "state": "deadline-exceeded",
  "detail": "mj/analyze has been running for 2137 ms, past its 2000 ms deadline. …",
  "method": "mj/analyze",
  "elapsedMs": 2137,
  "deadlineMs": 2000
}
```

Sent **once** per request that outstays its `deadlineMs`, while that request is
still running. It is a report, not a cancellation — see the threading section.

Both directions are provisioned from the first version even though nothing yet
needs them, because a debugger is stateful and bidirectional and retrofitting
notifications onto a request/response core is the expensive kind of rework.

## RPC errors

Standard JSON-RPC codes, plus LSP's `-32803` (`REQUEST_FAILED`) for "this
failed and the user should be told":

| Code | Meaning here |
|---|---|
| `-32700` | the frame was not JSON, or nested too deeply to read |
| `-32601` | no such method |
| `-32602` | the parameters were not usable |
| `-32803` | the request failed — a probe or recycle that threw, or a defect in the adapter's own post-parse code |

`-32600` and `-32603` are defined in `Rpc.java` for completeness but never sent.

A `Throwable` out of `parse()` is **not** among these: it is answered as
`mj/analyze`'s `crash` field (see [Crash and panic](#crash-and-panic)).
`-32803` covers the cases where there is nothing but a stack to report.

The adapter catches `Throwable`, not `Exception`, and answers with `-32803`
carrying the exception name and the top of its stack. Recovering from an
`Error` is not generally safe, but the alternative is a daemon that dies on
every student program that trips a `StackOverflowError` — and `Struct.toString()`
does exactly that on `class Node { Node next; }`, the canonical linked list.

**A `-32803` is an answer, not a broken process.** The adapter caught it and is
still up, so a client must not restart over one - otherwise a student whose
program trips a `StackOverflowError` pays a JVM start per keystroke.

## Supervision, on the client side

The reference implementation is `src/adapter/supervisor.ts`. It is written down
here because every client needs the same policy, and because the adapter's
behaviour above only makes sense paired with it.

| Signal | What the client does | Why not something else |
|---|---|---|
| no answer inside the hard deadline | kill the process, fail that one request, start a fresh one for the next | the only enforcement that exists; the request is *not* retried, because whatever hung the parser is still in the source |
| `mj/status` `deadline-exceeded` | surface it, kill nothing | the hard timer is already running; acting on both kills on two clocks |
| the process exits unasked (any code) | fail the in-flight request, replace the process | a clean exit at the wrong moment is still a process that has to be replaced |
| an unbalanced trace | keep the result, `mj/recycle` before the next request | the damage is to what comes *next*, not to the analysis in hand |
| an unbalanced trace with `panicked` | keep the result, recycle nothing | the handout keeps `Tab` and `Code` per `Parser` instance, so a panic leaves nothing behind; recycling would reload the compiler on every keystroke with a syntax error |
| an answer the client cannot read | fail the request, replace the process | a desynchronised stream has no position to resynchronise from |
| `adapter.protocol` ≠ the client's | refuse this compiler outright | a stale jar says the same thing on every restart; restarts are for transient faults |
| `-32803` | hand it to the caller | see above - the adapter is fine |

Two things it does not do. It does not start a JVM for a compiler nobody has
asked about, and it does not coalesce superseded requests: the queue is FIFO,
because debouncing belongs to the editor client that knows what the user is
still typing, and a queue that silently drops requests is the wrong thing to
hand an agent.

Repeated failures inside a window stop the replacements, so a compiler that
crashes on startup cannot spawn JVMs in a loop.

## Building

```
npm run build:java   # javac + jar -> mjlsp/mjlsp.jar
npm run test:java    # the four self-test suites below
```

`SelfTest` needs nothing but the JDK: the JSON codec, the `Content-Length`
framing, and the worker's ordering, its daemon threads and its deadline
reporting. `CrashSelfTest` needs nothing either: it pins how a throwable's
frames and cause chain are reported, including a cause cycle. Both run on CI.
`ClasspathOrderSelfTest` needs the stub compiler (`npm run build:stub`) ahead
of the jar and checks that the first classpath entry's parser is the one loaded
and traced. `CompilerSelfTest` needs a compiler on the
classpath and **skips with status 0** when there is none, because
`MicroJava.jar` is gitignored and a fresh clone does not have it. It sweeps the
message reverse map over every token-kind label, analyses the course fixtures,
and pins the self-referential class and the lexical-error path.

`mjlsp/out/` and `mjlsp/mjlsp.jar` are build artifacts and are gitignored;
`vscode:prepublish` builds the jar, and `.vscodeignore` keeps the Java sources
out of the `.vsix` while letting the jar in.

## Version history

`PROTOCOL_VERSION` is bumped on any incompatible change to the shapes above.
Client and adapter must match exactly: the supervisor refuses a mismatched
adapter outright and tells the user to run `npm run build:java`, because a
stale jar would say the same thing on every restart.

| Version | Change | Why a stale adapter is refused |
|---|---|---|
| **6** | `mj/analyze`: `code`, the decoded code buffer; `Meth` symbols carry `adr`. `ssw.mj.codegen.Decoder` joins the probed infrastructure. | It omits `code`, and the bytecode view would read that as a compiler that generated nothing. |
| **5** | `mj/scan`, the scanner alone. | It answers `mj/scan` with method-not-found, and the token view would read that as a broken compiler. |
| **4** | `mj/analyze`: a parser throwing `Errors.PanicMode` is answered with `panicked: true` instead of `crash`. A deep `mj/probe` answers `behaviour`. | It would report every syntax error of a student without error recovery as a crash, and leave every student on the course handout at the `code` row. |
| **3** | `mj/analyze`: a parser that throws is answered, with `crash`, instead of rejected with `-32803`; `symtab` became nullable. | Not misread, but it would degrade silently in exactly the case the change targets: a student debugging a crashing compiler. |
| **2** | `mj/probe`: `classes` narrowed to the four student classes `ssw.mj.impl.{Scanner,Parser,Tab,Code}`; the template classes moved to `infrastructure`, searched across the whole classpath. | The client would read the absent `infrastructure` as "template missing" and rule the compiler out for the wrong reason. |
| **1** | The original. | |
