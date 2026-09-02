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

No parameters. Describes the adapter and the configured compiler without
running any of it.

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

`tracing` therefore holds the two checks the probe cannot yet make, and they
are `null` — not `false` — until it can, so that *unknown* is never mistaken
for *this compiler cannot trace*:

| Check | Fails how | Needs |
|---|---|---|
| `parserLoads` | **Loudly.** A renamed `t`/`la` field is `CannotCompileException: [source error] no such field: t` | a real load |
| `traceNonEmpty` | **Silently.** A rule method named `program()` instead of `Program()` loads clean, has `__recorder__`, and traces nothing — the loader detects rules by `Character.isUpperCase(name.charAt(0))` | a real parse of a known-good fixture |

Checking only the first reports full tracing support on a parser that will
never produce a tree, which is why both are named here before either exists.

### `mj/analyze`

```jsonc
{ "path": "Test.mj", "source": "program Test { … }" }
```

Analyses the buffer, not the file on disk. **Declared but not implemented**: it
currently fails with `-32803` and a message saying so, rather than being absent
(a typo'd method name must stay distinguishable from a method that is coming).

Its result carries `errors[]`, `tokens[]`, `trace` and `symtab`. Two decisions
about it are already fixed and should not be relitigated when it lands:

- **`errors[]` comes from `Errors.getErrors()` alone**, with the `Message` enum
  code recovered from the formatted text by a reflected `MessageFormat`
  skeleton map. The trace is *not* a diagnostic source: it never sees a lexical
  error (only `ssw.mj.impl.Parser` is instrumented, so `Scanner.error` is
  invisible to it) and it carries `errDist`-suppressed errors the compiler never
  reported.
- **`trace` crosses the wire as a pre-serialised JSON fragment**, produced by
  the Gson instance inside the compiler jar and spliced in verbatim. It is
  never re-marshalled by the adapter's own writer.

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
npm run test:java    # the JSON codec and framing self-test
```

`mjlsp/out/` and `mjlsp/mjlsp.jar` are build artifacts and are gitignored;
`vscode:prepublish` builds the jar, and `.vscodeignore` keeps the Java sources
out of the `.vsix` while letting the jar in.
