# The `mjlsp` wire protocol

`mjlsp` is a JVM that hosts one MicroJava compiler and answers questions about
MicroJava source over stdio. Today its only client is the extension's language
server. A stdio LSP server and an MCP skin for agents are meant to use the same
contract later, so nothing below mentions documents, URIs or ranges.

Protocol version: **6**. Declared in `mjlsp.Main.PROTOCOL_VERSION` and in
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
and a bare `\n` is tolerated, so any conforming writer works. The extension uses
`vscode-jsonrpc`, which is why the framing is LSP's: it gives notifications in
both directions and request cancellation for free.

**stdout is the transport.** The adapter writes nothing else there. Anything
else goes to stderr or to an `mj/log` notification. The student's compiler runs
in the same JVM and may print, so before serving, the adapter keeps the real
stdout for the channel and points `System.out` at stderr. A leftover debugging
`println` in a student's parser then lands in the client's stderr log, not
inside a frame.

**stdin is the transport too.** The adapter keeps the real stdin for the
channel and points `System.in` at an empty stream. A leftover
`new Scanner(System.in)` in a student's compiler then reads end of input, not
the client's frames.

## Launching

```
java -cp mjlsp.jar<sep><compiler> mjlsp.Main --compiler <compiler>
```

`<sep>` is `:` or `;` (`File.pathSeparator`). `<compiler>` is a classpath of
one or more entries, each a jar or a directory of `.class` files: a student's
`target/classes` first, and the reference `MicroJava.jar` last to supply the
template and libraries their build output lacks. It appears twice on purpose:
on the classpath so the JVM can load it, and as an argument so the adapter can
describe and check each entry.

**The client chooses the working directory, and it must be a scratch
directory.** The handout's `TracingClassLoader` calls javassist's
`debugWriteFile()` on every class it instruments, which writes `ssw/mj/...class`
into the working directory. Inherited, that would be the student's workspace.
`AdapterConnection` gives each JVM a fresh directory under the system temp
folder, removes it on exit, and makes every classpath entry absolute first.

**One process serves exactly one compiler.** This is a hard constraint.
javassist's `ClassPool.getDefault()` is a static singleton, and
`TracingClassLoader` instruments a class only while it is unfrozen. A second,
different `ssw.mj.impl.Parser` loaded into the same JVM silently gets the first
one's instrumented bytecode, whichever came first on the classpath. Comparing a
student's compiler with the reference therefore takes two processes, and the
client does the comparing. `mj/recycle` is the one exception, and it has to
drop the cached parser from the pool to get away with it (see there).

## Threading, and what a deadline means here

The thread that reads stdin does not run the compiler. Every request that
touches it (`mj/analyze`, `mj/scan`, a **deep** `mj/probe`, `mj/recycle`) is
queued on one worker thread. Everything else is answered on the read loop.
Responses can therefore arrive out of order, which JSON-RPC allows and
`vscode-jsonrpc` matches up by id.

The reason is not throughput. `parse()` runs a student's parser, which can loop
forever. On the read loop, one such program would freeze the whole adapter: no
further request could be read, and the client could not tell slow from hung or
stop it politely.

The worker is **single-threaded**, so requests stay serialised: one class
loader, one injected recorder, and a trace that belongs to the parse that made
it. `mj/recycle` goes through the worker too. `Pipeline` is synchronised, so
running it on the read loop would block behind a parse and bring the freeze
back, and recycling before that parse finished would pull the loader out from
under it.

The worker and the deadline timer run on **daemon** threads. Java cannot stop a
thread that does not cooperate, and interrupting a tight loop does nothing, so
a hung task cannot be aborted. Because the threads are daemons, the JVM still
exits once the read loop returns, so `mj/shutdown` works during a hang. The
client's hard kill covers whatever that misses.

Any request that runs on the worker may carry a **soft deadline**:

```jsonc
{ "deadlineMs": 2000 } // optional; absent or <= 0 means no report
```

It is **advisory**. The clock starts when the worker picks the task up. If the
task outstays the deadline, the adapter sends one `mj/status` notification and
does nothing else: the task keeps running, and its result is still delivered if
it finishes. The adapter cannot enforce a deadline, so it reports it and leaves
the choice to wait or kill to the client. This lets the client tell a slow
compile from a parse that will never return without guessing from silence.

Nothing in `mjlsp` is compiled against the MicroJava compiler; it is reached by
reflection. `TracingClassLoader` defines every `ssw*` class itself instead of
delegating, so those classes live in a namespace that is not
assignment-compatible with the adapter's own. The build needs only a bare JDK
(`--release 21`), which is also why `mjlsp.jar` can ship inside the `.vsix` and
the compiler jar cannot.

## Requests

### `mj/probe`

```jsonc
{ "deep": false, "deadlineMs": 2000 } // both optional
```

Describes the adapter and the configured compiler. A **shallow** probe (the
default) runs none of the compiler and is answered on the read loop. A **deep**
probe also loads the parser and parses a fixture to fill in the tracing checks
and `behaviour` below. It has a side effect: the parser ends up instrumented and
frozen in the shared `ClassPool`. That is fine for this process, but it is why
shallow is the default.

```jsonc
{
    "adapter": { "version": "0.1.0", "protocol": 6 },
    "java": { "version": "26.0.1", "vendor": "Homebrew" },
    "compiler": {
        "path": "/w/target/classes",
        "kind": "directory",
        "present": true,
        "entries": ["/w/target/classes", "/w/MicroJava.jar"],
    },
    "classes": {
        "ssw.mj.impl.Scanner": true,
        "ssw.mj.impl.Parser": true,
        "ssw.mj.impl.Tab": false,
        "ssw.mj.impl.Code": false,
    },
    "infrastructure": {
        "ssw.mj.TracingClassLoader": true,
        "ssw.mj.Recorder": true,
        "…": true,
        "ssw.mj.codegen.Decoder": true,
    },
    "libraries": { "javassist": true, "gson": true },
    "tracing": { "parserLoads": null, "traceNonEmpty": null },
    "behaviour": null,
    "warnings": [],
}
```

`compiler.kind` is one of `jar`, `directory`, `missing` (the path does not
exist), `unset` (no `--compiler` was given) or `unreadable` (a file that is not
a readable jar). `classes`, `infrastructure` and `libraries` are all empty when
there is nothing to inspect.

`infrastructure` lists `ssw.mj.TracingClassLoader`, `Recorder`, `Errors`,
`scanner.Token`, `symtab.Obj`, `symtab.Scope`, `symtab.Struct` and
`codegen.Decoder` (all under `ssw.mj`).

The three class maps are scoped differently, and that is their purpose:

| Map              | Looked for in                               | Absent means                                          |
| ---------------- | ------------------------------------------- | ----------------------------------------------------- |
| `classes`        | the **primary entry only**: `compiler.path` | the student has not written it yet. **Not a warning** |
| `infrastructure` | **every** entry                             | the classpath is broken. Warns                        |
| `libraries`      | **every** entry                             | the classpath is broken. Warns                        |

`classes` holds exactly the four classes a student writes,
`ssw.mj.impl.{Scanner,Parser,Tab,Code}`, because those decide their milestone.
The reference jar behind them carries a complete `ssw.mj.impl`. Counting the
jar's copies would report a milestone the student has not reached, and offer
goto-definition into a solution they did not write. Everything else is
infrastructure the jar is there to supply. Whether the institute's template ends
up in a student's `target/classes` or stays a dependency varies, so limiting it
to the primary entry would wrongly rule out students in the second case.

Presence in the primary entry is the only signal for a **missing** class;
behaviour cannot see one:

- **With the reference jar behind the student's entry** (which the adapter needs
  anyway, for javassist and gson), every milestone row parses a fixture the same
  way, _even an empty directory_. `TracingClassLoader` loads from the whole
  classpath, so the jar fills in a missing `ssw.mj.impl` class.
- **With `ssw/mj/impl/*` stripped out of the jar**, almost nothing runs.
  javassist resolves `Parser`'s references to `Tab` and `Code` while
  instrumenting it, so the lower rows cannot even load their own parser.

A class that is present but still a handout stub is the opposite case, covered
by `behaviour` (below). `src/adapter/capabilities.ts` is the client-side model
that combines both, and `mjlsp/milestones/` holds one class directory per row to
test it against.

The class maps are **inspection-only**: the probe reads class entries from the
jar or the disk and never loads a class. Loading `ssw.mj.impl.Parser` eagerly
would instrument and freeze it in the shared `ClassPool`, which would decide the
outcome of the compile the probe is meant to describe.

A shallow probe leaves the `tracing` checks as `null`, not `false`, so that
_unknown_ is never read as _this compiler cannot trace_. A deep probe replaces
them with measurements and adds `traceEntries`, plus a `detail` on failure
saying what to look at. Both checks exist because they fail differently:

| Check           | Fails how                                                                                                                                                                                       | Needs                                |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `parserLoads`   | **Loudly.** A renamed `t`/`la` field is `CannotCompileException: [source error] no such field: t`                                                                                               | a real load                          |
| `traceNonEmpty` | **Silently.** A rule method named `program()` instead of `Program()` loads cleanly, has `__recorder__`, and traces nothing. The loader detects rules by `Character.isUpperCase(name.charAt(0))` | a real parse of a known-good fixture |

Checking only the first would report full tracing support for a parser that
never produces a tree.

**`behaviour`** (protocol 4) is null on a shallow probe. On a deep one it says
which of the student's classes have been _started_:

```jsonc
"behaviour": {
  "scanner": true, "parser": true, "recovery": false, "tab": false, "code": false,
  "details": { "recovery": "threw ssw.mj.Errors$PanicMode",
               "tab": "main did not reach the symbol table",
               "code": "no code was generated for a program with a main (pc 0, mainpc -1)" }
}
```

The course handout ships all four `ssw.mj.impl` classes as compilable stubs, so
`classes` reports a week-one student as finished. The stubs shadow the reference
jar, though, so behaviour shows what presence cannot. Each check only asks
whether the class does anything at all. A stub fails at once; a half-written
class passes and is the one its author is debugging.

| Check      | Passes when                                                                      | The handout's stub               |
| ---------- | -------------------------------------------------------------------------------- | -------------------------------- |
| `scanner`  | a known-good program scans to `eof` with at least one token besides `none`       | `none` at 1:1, forever           |
| `parser`   | the smallest program parses without throwing and leaves a trace (errors allowed) | empty `Program()`, panics at 1:1 |
| `tab`      | `main` reaches the symbol table                                                  | `insert` returns `noObj`         |
| `code`     | `Code.pc > 0` and `Code.mainpc >= 0` after that parse                            | 0 and -1                         |
| `recovery` | two syntax errors are both reported. A flag, not a milestone                     | panics on the first              |

`details` gives the reason for each failing check, with a throwable written as
`threw <root cause>`. Each check is isolated, so one that throws fails only
itself. `tab` and `code` reuse the `parser` check's parse and fail with "needs
the parser check to pass" when it did not. The client takes the row as the
lower of presence and the first failing check; see
`src/adapter/capabilities.ts`.

### `mj/analyze`

```jsonc
{ "path": "Test.mj", "source": "program Test { … }", "deadlineMs": 2000 }
```

Analyses the buffer, never the file on disk. `path` is only a label for
messages and defaults to `<buffer>`. A missing `source` is `-32602`, refused on
the read loop instead of queued behind a parse. `deadlineMs` is optional and
advisory (see the threading section).

```jsonc
{
    "path": "Test.mj",
    "errors": [
        { "line": 6, "col": 9, "message": "undefinedVar not found", "code": "NOT_FOUND", "argument": "undefinedVar" },
    ],
    "errorCount": 1,
    "tokens": [{ "kind": "ident", "label": "identifier", "line": 1, "col": 9, "val": "Test", "numVal": 0 }],
    "trace": [
        {
            "in": "Program$1",
            "name": "check$3",
            "params": { "expected": "identifier" },
            "type": "check",
            "operation": "exit",
            "laToken": { "kind": "lbrace", "line": 1, "col": 14, "numVal": 0, "val": "none" },
            "token": { "kind": "ident", "line": 1, "col": 9, "numVal": 0, "val": "Test" },
        },
    ],
    "symtab": {
        "predeclared": ["int", "char", "null", "chr", "ord", "len"],
        "program": { "name": "Test", "kind": "Prog", "type": null, "level": 0, "members": [/* SymbolInfo */] },
    },
    "code": {
        "pc": 22,
        "mainpc": 5,
        "instructions": [
            { "adr": 0, "text": "enter 0, 0" },
            { "adr": 8, "text": "call -8 (=0)" },
        ],
    },
    "messageWarnings": [],
    "timings": { "parseMs": 3.1, "totalMs": 5.4 },
}
```

`code` (protocol 6) is the generated code: `Code.pc`, `Code.mainpc`, and the
buffer as the student's own `ssw.mj.codegen.Decoder` lists it, one
`{adr, text}` per line it printed, text verbatim (`--error--` included). If
their `Code` or the Decoder throws, `code` is `{ "error": "<root cause>" }`
instead, which is a finding about their code generator. It is null after a crash
or panic, because the buffer is then only a fragment. Below the `code` row it
holds the reference jar's code or the stub's empty buffer. The adapter does not
know the row, so the client must check it.

`members` holds a program's globals, a class's fields, and a method's parameters
followed by its locals. A `Var` carries `adr`; a `Meth` carries `adr` too, the
address its code starts at. A singleton is a `Var` whose type has no name
(`"type": "class"`), so it carries its fields as `members` as well, since
nothing else would name them. An older adapter just leaves them out, so this
needed no version bump.

`errorCount` is the compiler's own count. It is sent next to `errors` so a
mismatch shows, and it wins over the classified lines.

#### Crash and panic

**A parser that throws is an answer, not a failure.** Crashing is the most
common way a student's compiler fails, so the crash is reported as something
the analysis _found_:

```jsonc
{
    "path": "Test.mj",
    "errors": [/* what it managed to report before dying */],
    "tokens": [/* a scanner pass of its own, so unaffected */],
    "trace": [/* unbalanced where the exception unwound - the signal */],
    "symtab": null,
    "code": null,
    /* errorCount, messageWarnings and timings as in any other answer */
    "crash": {
        "exception": "java.lang.NullPointerException",
        "message": "Cannot read field \"kind\" because \"la\" is null",
        "wrappedBy": "ssw.mj.CompilerException",
        "frames": [
            {
                "className": "ssw.mj.impl.Parser",
                "methodName": "Statement",
                "fileName": "Parser.java",
                "line": 212,
                "compiler": true,
            },
            {
                "className": "mjlsp.compiler.Pipeline",
                "methodName": "analyze",
                "fileName": "Pipeline.java",
                "line": 73,
                "compiler": false,
            },
        ],
        "omittedFrames": 0,
    },
}
```

`crash` is **absent** on every ordinary analysis, and also when the parse
**panicked**. `Errors.PanicMode` is not a crash: it is the handout's parser
working as designed before the error-recovery exercise, reporting the error and
then throwing to abandon the parse. That answer carries `"panicked": true`
instead. The error is in `errors`, and `trace` is unbalanced just as after a
crash, but the client does not recycle the loader for it (see Supervision).
`PanicMode` is matched by class name on the root cause.

Why a result and not a `-32803`:

- **Only the adapter can read the trace.** The exception escapes `parse()`, and
  the recorder is reachable only inside the pipeline that ran it. An RPC error
  carries just a stack. The trace is what shows _which rule_ the parser died
  in: the rules it unwound through are exactly those with no `exit` entry,
  because javassist's `insertAfter` is not `asFinally`.
- **The errors it already reported are real**, and so is the token stream, which
  comes from a separate scanner pass. Rejecting the request would throw all of
  that away.

About the shape:

- **The root cause is what is reported.** An exception can be wrapped on the way
  out: `Reflect.asRuntime` puts a checked exception inside a
  `CouplingException`, and a student may wrap their own. The useful line number
  belongs to the innermost one. `wrappedBy` names the outer exception when there
  was one, and is absent otherwise.
- **`compiler` is `className.startsWith("ssw.")`**, the whole tree and not only
  `ssw.mj.impl`. Whether the institute's template ships as source or as a
  dependency is up to the handout, so a frame in `ssw.mj.Errors` counts as
  compiler code, and the client may fail to find its file. Everything else (the
  reflective call, the adapter, the executor) is code the student did not write
  and must never be offered as a jump target.
- **The stack is capped at 32 frames**, and `omittedFrames` counts the rest. A
  `StackOverflowError` from a left-recursive rule has a thousand identical
  frames, and the count is what tells the student it recursed.
- **`message` is capped at 2,000 characters**, ending in `... (cut, N chars in
all)` when cut. `getMessage()` is the student's to override: one that throws
  is reported as `<getMessage() threw X>` rather than failing the answer. The
  cause chain is walked by identity, never through the student's `equals`.

**After a crash, everything past the parse is collected defensively**, and only
then. If the parser _returned_ normally, a throw from the symbol-table walk is
an adapter defect and must surface as one, not vanish into an empty field. So
`symtab` is `null`, and `trace` is `[]`, only when reading the wreckage itself
failed.

In short:

| Outcome             | `crash` | `panicked` | `errors`                       | `trace`                             | `symtab`    | Client recycles              |
| ------------------- | ------- | ---------- | ------------------------------ | ----------------------------------- | ----------- | ---------------------------- |
| ordinary parse      | absent  | absent     | all reported                   | balanced                            | set         | no                           |
| `Errors.PanicMode`  | absent  | `true`     | includes the one it stopped on | unbalanced                          | may be null | no                           |
| any other throwable | set     | absent     | those reported before dying    | unbalanced (the signal, not damage) | may be null | yes, before the next request |

`tokens` is unaffected in every case, and `code` is null in the last two.

#### Error codes

**`errors` comes from `Errors.getErrors()` alone.** The trace is not a source of
diagnostics. Only `ssw.mj.impl.Parser` is instrumented, so `Scanner.error` is
invisible to it and every lexical error (`BIG_NUM`, `INVALID_CHAR`, ...) would be
lost. It also contains errors that `errDist` suppressed and the compiler never
printed.

**`code` is recovered from the formatted text.** `Errors` keeps only
pre-formatted strings (`"-- line {l} col {c}: " + msg.format(params)`), with no
structured accessor and no enum. A stable code, the `Errors.Message` enum name,
is still worth having: it survives rewording, and an "explain this error"
feature can key on it.

- **Reverse map.** At startup each `Message` is rendered once by reflection with
  a sentinel argument. Arity is found by trying one argument, then zero
  (`format()` throws on the wrong one). The rendered text becomes an anchored
  regex, with the first `{0}` as a lazy capture and repeats as a
  back-reference. Letting `MessageFormat` do the rendering handles its `''`
  escaping, and a message added or reworded next year needs no code change.
- **When several patterns match, the fewest captured characters wins.** This
  matters: `INVALID_FACT` and `INVALID_STAT` are literal strings ending in
  "expected", so `TOKEN_EXPECTED`'s `^(.+?) expected$` matches them too,
  capturing 48 characters against 0. A literal-only pattern therefore always
  beats one with a placeholder. A remaining tie adds a `messageWarnings` entry.
- `code` and `argument` are null when nothing matched. The error is still real
  and still shown, just unclassified. A line not in `-- line L col C: text`
  form is reported at 1:1 instead of dropped.

#### Tokens, trace and symtab

**`tokens` is a second scanner pass, not read from the trace.** The trace holds
only what the _parser_ consumed, so it has gaps after panic-mode recovery. The
pass's own errors are discarded, since reporting a lexical error twice would be
worse than not having the pass. If the pass throws (on input a parser that
stopped early never read), `tokens` holds what it lexed before the throw and the
rest of the result stands.

**`trace` is passed through verbatim**, serialised by the Gson inside the
compiler jar and never re-marshalled here. Consumers should know five things:

- The tree link is `in`, the enclosing entry's uniquified `name`, because
  `parent` is transient and does not survive serialisation. A root entry has no
  `in` key at all, since Gson omits nulls.
- A rule's inclusive span ends at its exit entry's `token`, because `laToken` is
  the next _unconsumed_ token.
- **`token` is the last token consumed anywhere, not by that rule.** A rule that
  matches nothing therefore ends _before_ it starts. `CheckInc` runs on every
  assignment to see whether a `++` follows; on `i++` it starts at the `++` and
  inherits the `i` before it as its end. Treat an inverted span as no span. It
  is normal, not damage.
- `val` is literally `"none"` for punctuation, so switch on `kind`.
- **The key order inside `params` is not stable.** It follows whatever order the
  compiler's map iterated in, so an `error` entry's `{type, message}` can arrive
  either way round between two parses of the same file. Never compare, hash or
  diff trace JSON byte for byte.

**`symtab` is nullable**, and null means the parse crashed before the table
could be read. It never means "the compiler looked and found nothing". A client
that substitutes an empty table turns a missing answer into a wrong one.

**`symtab` carries no positions**, because an `Obj` has none. The client gets
positions by joining the trace against this table. The synthetic `<clinit>` that
`Program()` inserts is filtered out: it has no ident token, so no position, and
nobody wrote it. Type names are built with a depth cap, and
`Struct.toString()` is never called, because it recurses until
`StackOverflowError` on `class Node { Node next; }`, the canonical linked list.

### `mj/scan`

```jsonc
{ "path": "Test.mj", "source": "program Test # { }", "limit": 10000, "deadlineMs": 2000 }
```

Runs the student's scanner alone, for the token view. It works at the `scanner`
row, where `mj/analyze` has no parser to drive. `path` and `source` work as for
`mj/analyze`. `limit` defaults to 10,000 and is capped at 200,000; below 1 is
`-32602`.

```jsonc
{
    "path": "Test.mj",
    "tokens": [/* as in mj/analyze; the rejected # is a `none` token */],
    "errors": [{ "line": 1, "col": 14, "message": "invalid character #", "code": "INVALID_CHAR", "argument": "#" }],
    "errorCount": 1,
    "stopped": "limit",
    "timings": { "totalMs": 1.2 },
}
```

**Unlike `mj/analyze`, `errors` here are the scanner pass's own**, since there
is no parse to take them from. `stopped` is absent when the scan reached `eof`.
Otherwise it says why the scan ended: `limit`, `stalled` (the scanner returned
the same kind at the same position twice, as the course skeleton's stub does)
or `null` (`next()` returned null). A scanner that throws is answered with
`crash`, shaped as in `mj/analyze`, and `tokens` holds what it produced first.

### `mj/recycle`

Takes only the optional `deadlineMs`; the result is `null`. Drops the
compiler's class loader so the next analysis picks up a recompile, for a
student who rebuilds their compiler with the editor still open. Otherwise reuse
is correct and cheaper. `Recorder.reset()` is injected into `parse()` and the
parser's static fields are constants, so no state carries between parses. A
fresh loader per compile would define a new `Parser` class every time and leak
classes.

It runs on the worker, behind any parse in progress, so it cannot pull the
loader out from under a running analysis.

A new loader alone is not enough. `TracingClassLoader` gets its bytecode from
javassist's JVM-wide `ClassPool`, which caches one `CtClass` per name. Classes
it only passes through are re-read from disk each time, but the parser is the
one class it modifies, and a modified, frozen `CtClass` keeps its old bytecode
in memory. So recycling also detaches `ssw.mj.impl.Parser` from the pool.
Without that, the new loader would define the parser from _before_ the rebuild,
and the student's edit would be ignored until the process restarted.

The other reason to recycle is an **unbalanced trace**. javassist's
`insertAfter` is not `asFinally`, so a rule method that threw skips its `exit`
entry. Whatever threw also left the compiler mid-flight, with `Tab` still inside
a scope it never closed. Keep the analysis in hand; it is the _next_ parse that
would inherit the mess.

### `mj/shutdown`

No parameters, result `null`. Answered on the read loop, not the worker, so it
works while a parse is running or hung. The adapter replies and stops reading,
and the JVM exits because the worker threads are daemons. The `exit`
notification stops it without a reply.

A client should still be ready to kill the process. A student's parser can loop
forever inside `parse()`, and Java cannot abort a thread that does not
cooperate, so the adapter cannot promise to end one. The daemon threads let the
usual hang exit cleanly; the kill covers the rest.

## Notifications, adapter to client

| Method      | Params                                            | When                                                                             |
| ----------- | ------------------------------------------------- | -------------------------------------------------------------------------------- |
| `mj/log`    | `{ level: "info" \| "warn" \| "error", message }` | anything worth saying that is not a response; one is sent at startup             |
| `mj/status` | `{ state, detail?, … }`                           | a state change worth acting on; `deadline-exceeded` is the only state sent today |

```jsonc
{
    "state": "deadline-exceeded",
    "detail": "mj/analyze has been running for 2137 ms, past its 2000 ms deadline. …",
    "method": "mj/analyze",
    "elapsedMs": 2137,
    "deadlineMs": 2000,
}
```

Sent **once** per request that outstays its `deadlineMs`, while that request is
still running. It is a report, not a cancellation (see the threading section).

Notifications in both directions have existed since the first version, before
anything needed them. A debugger is stateful and bidirectional, and adding
notifications to a request/response core later is expensive rework.

## RPC errors

Standard JSON-RPC codes, plus LSP's `-32803` (`REQUEST_FAILED`) for "this
failed and the user should be told":

| Code     | Meaning here                                                                                        |
| -------- | --------------------------------------------------------------------------------------------------- |
| `-32700` | the frame was not JSON, or nested too deeply to read                                                |
| `-32601` | no such method                                                                                      |
| `-32602` | the parameters were not usable                                                                      |
| `-32803` | the request failed: a probe or recycle that threw, or a defect in the adapter's own post-parse code |

`-32600` and `-32603` are defined in `Rpc.java` for completeness but never sent.

A `Throwable` out of `parse()` is **not** an RPC error. It is answered in
`mj/analyze`'s `crash` field (see [Crash and panic](#crash-and-panic)).
`-32803` is for cases where there is nothing but a stack to report.

The adapter catches `Throwable`, not `Exception`, and answers with `-32803`
carrying the exception name and the top of its stack. Recovering from an
`Error` is not generally safe, but otherwise the daemon would die on every
student program that triggers a `StackOverflowError`, and `Struct.toString()`
does exactly that on `class Node { Node next; }`.

**A `-32803` is an answer, not a broken process.** The adapter caught the error
and is still up, so a client must not restart over one. Otherwise a student
whose program triggers a `StackOverflowError` would pay a JVM start per
keystroke.

## Supervision, on the client side

The reference implementation is `src/adapter/supervisor.ts`. The policy is
written down here because every client needs the same one, and the adapter's
behaviour above only makes sense alongside it.

| Signal                               | What the client does                                                    | Why not something else                                                                                                                                                 |
| ------------------------------------ | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| no answer inside the hard deadline   | kill the process, fail that one request, start a fresh one for the next | the only enforcement that exists; the request is _not_ retried, because whatever hung the parser is still in the source                                                |
| `mj/status` `deadline-exceeded`      | surface it, kill nothing                                                | the hard timer is already running; acting on both means killing on two clocks                                                                                          |
| the process exits unasked (any code) | fail the in-flight request, replace the process                         | a clean exit at the wrong moment still leaves a process to replace                                                                                                     |
| an unbalanced trace                  | keep the result, `mj/recycle` before the next request                   | the damage is to what comes _next_, not to the analysis in hand                                                                                                        |
| an unbalanced trace with `panicked`  | keep the result, recycle nothing                                        | the handout keeps `Tab` and `Code` per `Parser` instance, so a panic leaves nothing behind; recycling would reload the compiler on every keystroke with a syntax error |
| an answer the client cannot read     | fail the request, replace the process                                   | a desynchronised stream has no position to resynchronise from                                                                                                          |
| `adapter.protocol` ≠ the client's    | refuse this compiler outright                                           | a stale jar says the same thing on every restart; restarts are for transient faults                                                                                    |
| `-32803`                             | hand it to the caller                                                   | see above: the adapter is fine                                                                                                                                         |

The supervisor does not start a JVM for a compiler nobody has asked about. It
also does not merge or drop requests on its own: the queue is FIFO, because
debouncing belongs to the editor client, which knows what the user is still
typing, and a queue that silently drops requests is the wrong thing to hand an
agent. A caller can withdraw its own queued `mj/analyze` or `mj/scan` by passing `wanted`;
when that returns false the job is skipped and rejected with
`AdapterSupersededError`. The language server uses this so a newer version of a
buffer does not wait behind an older one.

Too many failures inside a time window stop the replacements, so a compiler
that crashes on startup cannot spawn JVMs in a loop.

## Building

```
npm run build:java   # javac + jar -> mjlsp/mjlsp.jar
npm run test:java    # the four self-test suites below
```

`SelfTest` needs only the JDK. It covers the JSON codec, the `Content-Length`
framing, and the worker's ordering, daemon threads and deadline reports.
`CrashSelfTest` needs nothing else either; it pins how a throwable's frames and
cause chain are reported, including a cause cycle. Both run on CI.
`ClasspathOrderSelfTest` needs the stub compiler (`npm run build:stub`) ahead of
the jar, and checks that the parser from the first classpath entry is the one
loaded and traced. `CompilerSelfTest` needs a compiler on the classpath and
**exits with status 0, skipped,** when there is none, because `MicroJava.jar` is
gitignored and a fresh clone lacks it. It runs the message reverse map over
every token-kind label, analyses the course fixtures, and pins the
self-referential class and the lexical-error path.

`mjlsp/out/` (the jar's classes), `mjlsp/test-out/` (the self-tests, kept out of the
jar) and `mjlsp/mjlsp.jar` are build artifacts and gitignored.
`vscode:prepublish` builds the jar, and `.vscodeignore` keeps the Java sources
out of the `.vsix` but lets the jar in.

## Version history

`PROTOCOL_VERSION` is bumped on any incompatible change to the shapes above.
Client and adapter must match exactly. The supervisor refuses a mismatched
adapter outright and tells the user to run `npm run build:java`, because a stale
jar would say the same thing on every restart.

| Version | Change                                                                                                                                                                                   | Why a stale adapter is refused                                                                                                                      |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **6**   | `mj/analyze`: `code`, the decoded code buffer; `Meth` symbols carry `adr`. `ssw.mj.codegen.Decoder` joins the probed infrastructure.                                                     | It omits `code`, and the bytecode view would read that as a compiler that generated nothing.                                                        |
| **5**   | `mj/scan`, the scanner alone.                                                                                                                                                            | It answers `mj/scan` with method-not-found, and the token view would read that as a broken compiler.                                                |
| **4**   | `mj/analyze`: a parser throwing `Errors.PanicMode` is answered with `panicked: true` instead of `crash`. A deep `mj/probe` answers `behaviour`.                                          | It would report every syntax error of a student without error recovery as a crash, and leave every student on the course handout at the `code` row. |
| **3**   | `mj/analyze`: a parser that throws is answered, with `crash`, instead of rejected with `-32803`; `symtab` became nullable.                                                               | Not misread, but it would degrade silently in exactly the case the change targets: a student debugging a crashing compiler.                         |
| **2**   | `mj/probe`: `classes` narrowed to the four student classes `ssw.mj.impl.{Scanner,Parser,Tab,Code}`; the template classes moved to `infrastructure`, searched across the whole classpath. | The client would read the absent `infrastructure` as "template missing" and rule the compiler out for the wrong reason.                             |
| **1**   | The original.                                                                                                                                                                            |                                                                                                                                                     |
