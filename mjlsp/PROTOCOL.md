# The `mjlsp` wire protocol

`mjlsp` is a JVM that hosts one MicroJava compiler and answers questions about
MicroJava source over stdio. The extension's language server is its only client
today; a stdio LSP server and an agent-facing MCP skin are meant to be further
clients of the same contract, which is why nothing below mentions documents,
URIs or ranges.

Protocol version: **1**. Declared in `mjlsp.Main.PROTOCOL_VERSION` and in
`src/adapter/protocol.ts`, and returned by `mj/probe`. Bump it on any
incompatible change to the shapes here.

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

## Launching

```
java -cp mjlsp.jar<sep><compiler> mjlsp.Main --compiler <compiler>
```

`<sep>` is `:` or `;`. `<compiler>` is a jar, or a directory of `.class` files,
and appears twice on purpose: on the classpath so the JVM can load it, and as
an argument so the adapter can describe and verify it.

**One process serves exactly one compiler.** This is a constraint, not a
simplification. javassist's `ClassPool.getDefault()` is a static singleton and
the institute's `TracingClassLoader` instruments a class only while it is
unfrozen, so a second, *different* `ssw.mj.impl.Parser` loaded into the same
JVM silently gets the first one's instrumented bytecode, ordered by classpath.
Comparing a student's compiler against the reference therefore means two
processes, with the comparison done by the client.

Nothing in `mjlsp` is compiled against the MicroJava compiler. It is reached
reflectively, because `TracingClassLoader` intercepts every `ssw*` name and
defines it itself rather than delegating, which puts those classes in a
namespace that is not assignment-compatible with the adapter's own. A bare JDK
(`--release 17`) is the whole build dependency, which is also what lets
`mjlsp.jar` ship inside the `.vsix` while the compiler jar cannot.

## Requests

### `mj/probe`

```jsonc
{ "deep": false }   // optional, default false
```

Describes the adapter and the configured compiler. A **shallow** probe (the
default) runs none of it. A **deep** probe additionally loads the parser and
parses a fixture to fill in the two tracing checks below - and is *not*
side-effect free: the parser ends up instrumented and frozen in the compiler's
shared `ClassPool`. That is what this process exists for, but it is why shallow
is the default.

```jsonc
{
  "adapter":   { "version": "0.1.0", "protocol": 1 },
  "java":      { "version": "26.0.1", "vendor": "Homebrew" },
  "compiler":  { "path": "/w/MicroJava.jar", "kind": "jar", "present": true },
  "classes":   { "ssw.mj.TracingClassLoader": true, "ssw.mj.impl.Parser": true, "…": true },
  "libraries": { "javassist": true, "gson": true },
  "tracing":   { "parserLoads": null, "traceNonEmpty": null },
  "warnings":  []
}
```

`compiler.kind` is one of `jar`, `directory`, `missing` (the path does not
exist), `unset` (no `--compiler` was given) or `unreadable` (a file that is not
a readable jar). `classes` and `libraries` are empty when there is nothing to
inspect.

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

### `mj/analyze`

```jsonc
{ "path": "Test.mj", "source": "program Test { … }" }
```

Analyses the buffer, never the file on disk. `path` is only a label for
messages and defaults to `<buffer>`; a missing `source` is `-32602`.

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
  "messageWarnings": [],
  "timings": { "parseMs": 3.1, "totalMs": 5.4 }
}
```

**`errors` comes from `Errors.getErrors()` alone.** The trace is not a
diagnostic source: only `ssw.mj.impl.Parser` is instrumented, so `Scanner.error`
is invisible to it and every lexical error would be lost, while it *also*
carries errors that `errDist` suppressed and the compiler never printed.

**`code` is recovered from the formatted text**, because `Errors` retains only
pre-formatted strings - `"-- line {l} col {c}: " + msg.format(params)` - with no
structured accessor and no enum. Each `Message` is rendered once with a sentinel
argument to derive a literal skeleton, which becomes an anchored regex; letting
`MessageFormat` render handles its `''` escaping for free. When several patterns
match, **fewest captured characters wins** - load-bearing, not a tiebreak:
`INVALID_FACT` and `INVALID_STAT` are literal strings ending in "expected", so
`TOKEN_EXPECTED`'s `^(.+?) expected$` matches them too, capturing 48 characters
against 0. The map is rebuilt by reflection at startup, so a message reworded
next year needs no code change. `code` is null when nothing matched - the error
is still real and still shown, only unclassified.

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

**`symtab` carries no positions.** An `Obj` has none. Positions come from
joining the trace against this table, which happens on the client side. The
synthetic `<clinit>` that `Program()` inserts is filtered out - it has no ident
token, so it has no position and is not a symbol anyone wrote. Type names are
built with a depth cap and `Struct.toString()` is never called: it recurses
until `StackOverflowError` on `class Node { Node next; }`, the canonical linked
list.

### `mj/recycle`

No parameters, result `null`. Drops the compiler's class loader so the next
analysis picks up a recompile - a student rebuilding their compiler while the
editor stays open. Reuse is otherwise correct and cheaper: `Recorder.reset()` is
injected into `parse()` and the parser's static fields are constants, so no
state carries between parses, while a fresh loader per compile would define a
new `Parser` class every time and leak classes.

### `mj/shutdown`

No parameters, result `null`. The adapter replies and then stops its read loop.
`exit`, as a notification, stops it without a reply.

A client must still be prepared to kill the process: a student's parser can
loop forever inside `parse()`, and Java offers no way to abort a thread that is
not cooperating, so a hung adapter can only be ended from outside.

## Notifications, adapter to client

| Method | Params | When |
|---|---|---|
| `mj/log` | `{ level: "info" \| "warn" \| "error", message }` | anything worth saying that is not a response — one is sent at startup |
| `mj/status` | `{ state, detail? }` | reserved for the supervisor's status line |

Both directions are provisioned from the first version even though nothing yet
needs them, because a debugger is stateful and bidirectional and retrofitting
notifications onto a request/response core is the expensive kind of rework.

## Errors

Standard JSON-RPC codes, plus LSP's `-32803` (`REQUEST_FAILED`) for "this
failed and the user should be told":

| Code | Meaning here |
|---|---|
| `-32700` | the frame was not JSON |
| `-32601` | no such method |
| `-32602` | the parameters were not usable |
| `-32803` | the request failed — including a `Throwable` out of the compiler |

The adapter catches `Throwable`, not `Exception`, and answers with `-32803`
carrying the exception name and the top of its stack. Recovering from an
`Error` is not generally safe, but the alternative is a daemon that dies on
every student program that trips a `StackOverflowError` — and `Struct.toString()`
does exactly that on `class Node { Node next; }`, the canonical linked list.
The client is expected to recycle the process when it sees a protocol anomaly.

## Building

```
npm run build:java   # javac + jar -> mjlsp/mjlsp.jar
npm run test:java    # the JSON codec and framing, then the compiler-backed suite
```

`SelfTest` needs nothing but the JDK. `CompilerSelfTest` needs a compiler on the
classpath and **skips with status 0** when there is none, because
`MicroJava.jar` is gitignored and a fresh clone does not have it. It sweeps the
message reverse map over every token-kind label, analyses the course fixtures,
and pins the self-referential class and the lexical-error path.

`mjlsp/out/` and `mjlsp/mjlsp.jar` are build artifacts and are gitignored;
`vscode:prepublish` builds the jar, and `.vscodeignore` keeps the Java sources
out of the `.vsix` while letting the jar in.
