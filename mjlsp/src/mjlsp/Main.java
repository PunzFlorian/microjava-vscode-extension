package mjlsp;

import mjlsp.compiler.Pipeline;
import mjlsp.compiler.Probe;

import java.io.IOException;
import java.io.PrintStream;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The MicroJava language adapter: one JVM, one MicroJava compiler, JSON-RPC on
 * stdio.
 *
 * One process serves exactly one compiler, by design rather than by
 * simplification. javassist's {@code ClassPool.getDefault()} is a static
 * singleton and the institute's TracingClassLoader instruments a class only
 * while it is unfrozen, so a second, different {@code ssw.mj.impl.Parser}
 * loaded into the same JVM silently gets the first one's instrumented
 * bytecode. Comparing two compilers therefore means two of these processes,
 * with the comparison done by the client.
 *
 * Nothing here is compiled against the MicroJava compiler: it is reached
 * reflectively at run time, because TracingClassLoader intercepts every
 * {@code ssw*} name and defines it itself instead of delegating, which puts
 * those classes in a namespace that is not assignment-compatible with ours.
 * A bare JDK is the whole build dependency.
 */
public final class Main {

    static final String VERSION = "0.1.0";
    /** Bumped whenever the wire format changes incompatibly. See PROTOCOL.md. */
    static final int PROTOCOL_VERSION = 3;

    private final Rpc.Channel channel;
    /** The compiler's classpath, the student's own entry first. */
    private final List<String> compilerEntries;
    private final Pipeline pipeline = new Pipeline();
    /**
     * Everything that touches the compiler runs here, so a parse that never
     * returns cannot stop the adapter reading. See {@link Worker}.
     */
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
                    // One classpath, delimited the way `java -cp` delimits
                    // one: a student's own compiler is a directory of class
                    // files that only runs with the reference jar behind it.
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

        // stdout is the transport from here on. Anything that writes to it
        // outside the channel corrupts the stream, so diagnostics go to stderr
        // and to mj/log notifications. That includes the student's compiler,
        // which runs in this JVM and may well have a debugging println left
        // in it: the channel keeps the real stdout, and System.out becomes
        // stderr for everyone else.
        PrintStream transport = System.out;
        System.setOut(System.err);
        Main adapter = new Main(new Rpc.Channel(System.in, transport), compilerEntries);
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
                    // A framing error means the stream is no longer trustworthy;
                    // there is no position to resynchronise from.
                    System.err.println("mjlsp: framing error, stopping: " + e.getMessage());
                    return;
                }
                if (body == null) {
                    return; // the client closed stdin
                }
                handle(body);
            }
        } finally {
            // Discards queued work without waiting for the running task, which
            // may be a parse that never returns. Both worker threads are
            // daemons, so the JVM exits from here regardless.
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
            // Deliberately Throwable: a StackOverflowError out of the compiler
            // must not take the adapter down with it. Recovering from an Error
            // is not generally safe, but the alternative is a dead daemon on
            // every student program that trips one, and the process is
            // recycled by the client on the next protocol anomaly anyway.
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

    /**
     * Returned by {@link #dispatch} for work handed to the {@link Worker}: the
     * response is sent from the worker thread, once there is one.
     */
    private static final Object DEFERRED = new Object();

    /**
     * Hands one request to the worker and answers it from there.
     *
     * Parameters are read before this is called, on the read loop, so that
     * unusable ones are still refused synchronously with {@code -32602} rather
     * than queueing behind a parse.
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

    /**
     * A soft deadline passed: the task is still running and cannot be stopped
     * from in here, so this is a report and nothing more.
     *
     * The client is the one that can act - it kills the process. Saying so on
     * the wire is what lets it distinguish a slow compile from a parser that
     * will never come back, without guessing from silence.
     */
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

    /**
     * Writes from the worker and the deadline thread, where an
     * {@code IOException} has nobody to propagate to.
     *
     * A broken stdout means the client is gone, so the read loop is stopped
     * rather than the failure being logged and forgotten.
     */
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
                // A deep probe loads the parser and parses a fixture, so it is
                // not side-effect free: the parser ends up instrumented and
                // frozen in the shared ClassPool. That is what this process is
                // for, but it is why shallow is the default.
                boolean deep = Boolean.TRUE.equals(message.params.get("deep"));
                if (!deep) {
                    // Inspection only, and it takes no lock - so it is answered
                    // on the read loop and stays answerable while a parse runs.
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

            case "mj/recycle":
                // Drops the class loader so the next request picks up a
                // recompiled compiler. The supervisor calls this when it sees
                // the student's classes change on disk, and after a parse that
                // left the trace unbalanced.
                //
                // Deferred, not run here: Pipeline is synchronised, so calling
                // it from the read loop would block on a running parse and
                // reintroduce the freeze the worker exists to remove. Queueing
                // behind that parse is also the correct order - recycling
                // before it finished would drop the loader mid-analysis.
                return defer(message, deadlineOf(message), () -> {
                    pipeline.recycle();
                    return null;
                });

            case "mj/shutdown":
                // Answered here rather than on the worker, so it still works
                // while a parse is hung. The JVM exits once serve() returns,
                // because the worker threads are daemons.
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

    /**
     * The soft deadline a request asked for, in milliseconds, or none.
     *
     * Absent means the client does its own timing and wants no report - which
     * is the honest default, since the adapter cannot enforce a deadline
     * anyway.
     */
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
