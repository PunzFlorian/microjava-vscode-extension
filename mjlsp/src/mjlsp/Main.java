package mjlsp;

import mjlsp.compiler.Pipeline;
import mjlsp.compiler.Probe;

import java.io.FileDescriptor;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.PrintStream;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The MicroJava language adapter: one JVM, one MicroJava compiler, JSON-RPC on
 * stdio. See docs/ARCHITECTURE.md "Adapter process model" and "Reflection boundary".
 */
public final class Main {

    /** Informational only (--version, the ready log); compatibility is PROTOCOL_VERSION. */
    static final String VERSION = "0.1.0";
    /** Bumped whenever the wire format changes incompatibly. See PROTOCOL.md. */
    static final int PROTOCOL_VERSION = 6;

    /** `mj/scan`'s default: a token view, not a file dump; see the 200,000-token backstop in Tokens. */
    private static final long SCAN_LIMIT = 10_000;

    private final Rpc.Channel channel;
    /** The compiler's classpath, the student's own entry first. */
    private final List<String> compilerEntries;
    private final Pipeline pipeline = new Pipeline();
    /** Runs everything that touches the compiler, so a hung parse cannot block the read loop. */
    private final Worker worker = new Worker(this::reportDeadline);
    private volatile boolean running = true;

    private Main(Rpc.Channel channel, List<String> compilerEntries) {
        this.channel = channel;
        this.compilerEntries = List.copyOf(compilerEntries);
    }

    public static void main(String[] args) throws Exception {
        List<String> compilerEntries = new ArrayList<>();
        for (int i = 0; i < args.length; i++) {
            switch (args[i]) {
                case "--compiler" -> {
                    if (i + 1 >= args.length) {
                        System.err.println("--compiler needs a path");
                        System.exit(2);
                    }
                    // A classpath: the student's class dir only runs with the reference jar behind it.
                    for (String entry : args[++i].split(java.io.File.pathSeparator, -1)) {
                        if (!entry.isEmpty()) {
                            compilerEntries.add(entry);
                        }
                    }
                }
                case "--version" -> {
                    System.out.println("mjlsp " + VERSION + " (protocol " + PROTOCOL_VERSION + ")");
                    return;
                }
                case "--help" -> {
                    usage(System.out);
                    return;
                }
                default -> {
                    System.err.println("unknown argument: " + args[i]);
                    usage(System.err);
                    System.exit(2);
                }
            }
        }

        // stdout is the transport now; a stray println (e.g. in the student's
        // compiler) would corrupt it, so System.out becomes stderr for everyone else.
        // The raw descriptor, not System.out: a PrintStream swallows the IOException of a broken pipe.
        OutputStream transport = new FileOutputStream(FileDescriptor.out);
        System.setOut(System.err);
        // stdin is the transport too; a stray Scanner(System.in) would steal frames,
        // so everyone else reads an empty stream.
        InputStream requests = System.in;
        System.setIn(InputStream.nullInputStream());
        Main adapter = new Main(new Rpc.Channel(requests, transport), compilerEntries);
        adapter.serve();
    }

    private static void usage(PrintStream out) {
        out.println("usage: java -cp mjlsp.jar:<compiler> mjlsp.Main --compiler <path>[:<path>...]");
        out.println("       --compiler takes a classpath: the student's own compiler first,");
        out.println("       then whatever supplies javassist, gson and the template behind it");
        out.println("       speaks JSON-RPC 2.0 with Content-Length framing on stdio");
    }

    private void serve() throws IOException {
        notify("mj/log", Map.of(
                "level", "info",
                "message", "mjlsp " + VERSION + " ready, compiler=" + String.join(", ", compilerEntries)));

        try {
            while (running) {
                String body;
                try {
                    body = channel.receive();
                } catch (IOException e) {
                    // No position to resynchronise from after a framing error.
                    System.err.println("mjlsp: framing error, stopping: " + e.getMessage());
                    return;
                }
                if (body == null) {
                    return; // the client closed stdin
                }
                handle(body);
            }
        } finally {
            // Does not wait for the running task (it may never return); worker threads are daemons.
            worker.stop();
        }
    }

    private void handle(String body) throws IOException {
        Rpc.Incoming message;
        try {
            message = Rpc.decode(body);
        } catch (Json.JsonException e) {
            channel.send(Rpc.error(null, Rpc.PARSE_ERROR, e.getMessage(), null));
            return;
        }
        if (message == null) {
            return; // a response to a request we never made
        }

        Object result;
        try {
            result = dispatch(message);
        } catch (UnsupportedOperationException e) {
            reply(message, () -> Rpc.error(message.id, Rpc.METHOD_NOT_FOUND, e.getMessage(), null));
            return;
        } catch (InvalidParams e) {
            reply(message, () -> Rpc.error(message.id, Rpc.INVALID_PARAMS, e.getMessage(), null));
            return;
        } catch (Throwable t) {
            // Throwable: a StackOverflowError from the compiler must not kill the adapter.
            reply(message, () -> Rpc.error(message.id, Rpc.REQUEST_FAILED,
                    t.getClass().getName() + ": " + t.getMessage(), describe(t)));
            return;
        }

        if (result == DEFERRED) {
            return; // the worker answers this one, whenever it finishes
        }
        if (!message.isNotification()) {
            channel.send(Rpc.result(message.id, result));
        }
    }

    /** Sends an error only if anyone is waiting for one. */
    private void reply(Rpc.Incoming message, ErrorBody body) throws IOException {
        if (message.isNotification()) {
            return;
        }
        channel.send(body.get());
    }

    private interface ErrorBody {
        String get();
    }

    /** Returned by {@link #dispatch} when the worker thread will send the response. */
    private static final Object DEFERRED = new Object();

    /**
     * Hands one request to the worker and answers it from there. Callers read
     * params first, so bad ones get -32602 at once instead of queueing behind a parse.
     */
    private Object defer(Rpc.Incoming message, long deadlineMs, Worker.Task task) {
        worker.submit(message.method, deadlineMs, task, new Worker.Completion() {
            @Override
            public void ok(Object result) {
                if (!message.isNotification()) {
                    trySend(Rpc.result(message.id, result));
                }
            }

            @Override
            public void failed(Throwable failure) {
                if (!message.isNotification()) {
                    trySend(Rpc.error(message.id, Rpc.REQUEST_FAILED,
                            failure.getClass().getName() + ": " + failure.getMessage(),
                            describe(failure)));
                }
            }
        });
        return DEFERRED;
    }

    /** A soft deadline passed; report it so the client can decide to kill the process. */
    private void reportDeadline(String method, long elapsedMs, long deadlineMs) {
        Map<String, Object> params = new LinkedHashMap<>();
        params.put("state", "deadline-exceeded");
        params.put("detail", method + " has been running for " + elapsedMs
                + " ms, past its " + deadlineMs + " ms deadline."
                + " The adapter cannot abort it; the client has to end the process.");
        params.put("method", method);
        params.put("elapsedMs", elapsedMs);
        params.put("deadlineMs", deadlineMs);
        trySend(Rpc.notification("mj/status", params));
    }

    /** Send from a background thread; a broken stdout means the client is gone, so stop. */
    private void trySend(String body) {
        try {
            channel.send(body);
        } catch (IOException e) {
            running = false;
            System.err.println("mjlsp: cannot write to stdout, stopping: " + e.getMessage());
        }
    }

    /** Thrown when a request's parameters cannot be used. */
    private static final class InvalidParams extends RuntimeException {
        private static final long serialVersionUID = 1L;

        InvalidParams(String message) {
            super(message);
        }
    }

    private Object dispatch(Rpc.Incoming message) {
        switch (message.method) {
            case "mj/probe": {
                // Deep parses a fixture, freezing the instrumented parser in the ClassPool.
                boolean deep = Boolean.TRUE.equals(message.params.get("deep"));
                if (!deep) {
                    // Lock-free, so answered on the read loop even while a parse runs.
                    return Probe.run(compilerEntries, VERSION, PROTOCOL_VERSION, null);
                }
                return defer(message, deadlineOf(message),
                        () -> Probe.run(compilerEntries, VERSION, PROTOCOL_VERSION, pipeline));
            }

            case "mj/analyze": {
                String source = Json.asString(message.params.get("source"));
                if (source == null) {
                    throw new InvalidParams("mj/analyze needs a `source` string;"
                            + " the buffer is analysed, never the file on disk");
                }
                String label = Json.asString(message.params.get("path"));
                String path = label == null ? "<buffer>" : label;
                return defer(message, deadlineOf(message), () -> pipeline.analyze(path, source));
            }

            case "mj/scan": {
                String source = Json.asString(message.params.get("source"));
                if (source == null) {
                    throw new InvalidParams("mj/scan needs a `source` string");
                }
                String label = Json.asString(message.params.get("path"));
                String path = label == null ? "<buffer>" : label;
                long limit = Json.asLong(message.params.get("limit"), SCAN_LIMIT);
                if (limit < 1) {
                    throw new InvalidParams("mj/scan's `limit` must be at least 1");
                }
                int capped = (int) Math.min(limit, Pipeline.MAX_TOKENS);
                return defer(message, deadlineOf(message), () -> pipeline.scan(path, source, capped));
            }

            case "mj/recycle":
                // Drops the class loader so the next request sees a recompiled compiler.
                // Deferred: Pipeline is synchronised, and recycling must queue behind a running parse.
                return defer(message, deadlineOf(message), () -> {
                    pipeline.recycle();
                    return null;
                });

            case "mj/shutdown":
                // Not on the worker, so it works while a parse is hung.
                running = false;
                return null;

            case "exit":
                running = false;
                return null;

            default:
                if (message.isNotification()) {
                    return null; // unknown notifications are ignorable by spec
                }
                throw new UnsupportedOperationException("no such method: " + message.method);
        }
    }

    /** The requested soft deadline in ms; 0 (absent) means no deadline report. */
    private static long deadlineOf(Rpc.Incoming message) {
        return Json.asLong(message.params.get("deadlineMs"), 0L);
    }

    private void notify(String method, Object params) throws IOException {
        channel.send(Rpc.notification(method, params));
    }

    private static Map<String, Object> describe(Throwable t) {
        StringBuilder trace = new StringBuilder();
        StackTraceElement[] frames = t.getStackTrace();
        for (int i = 0; i < frames.length && i < 12; i++) {
            trace.append(frames[i].toString()).append('\n');
        }
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("exception", t.getClass().getName());
        data.put("stack", trace.toString());
        return data;
    }
}
