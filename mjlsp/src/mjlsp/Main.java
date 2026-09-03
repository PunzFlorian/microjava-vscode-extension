package mjlsp;

import java.io.IOException;
import java.io.PrintStream;
import java.util.LinkedHashMap;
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
    static final int PROTOCOL_VERSION = 1;

    private final Rpc.Channel channel;
    private final String compilerPath;
    private final Pipeline pipeline = new Pipeline();
    private boolean running = true;

    private Main(Rpc.Channel channel, String compilerPath) {
        this.channel = channel;
        this.compilerPath = compilerPath;
    }

    public static void main(String[] args) throws Exception {
        String compilerPath = null;
        for (int i = 0; i < args.length; i++) {
            switch (args[i]) {
                case "--compiler" -> {
                    if (i + 1 >= args.length) {
                        System.err.println("--compiler needs a path");
                        System.exit(2);
                    }
                    compilerPath = args[++i];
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
        // and to mj/log notifications.
        Main adapter = new Main(new Rpc.Channel(System.in, System.out), compilerPath);
        adapter.serve();
    }

    private static void usage(PrintStream out) {
        out.println("usage: java -cp mjlsp.jar:<compiler> mjlsp.Main --compiler <path>");
        out.println("       speaks JSON-RPC 2.0 with Content-Length framing on stdio");
    }

    private void serve() throws IOException {
        notify("mj/log", Map.of(
                "level", "info",
                "message", "mjlsp " + VERSION + " ready, compiler=" + String.valueOf(compilerPath)));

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
                return Probe.run(compilerPath, VERSION, PROTOCOL_VERSION,
                        deep ? pipeline : null);
            }

            case "mj/analyze": {
                String source = Json.asString(message.params.get("source"));
                if (source == null) {
                    throw new InvalidParams("mj/analyze needs a `source` string;"
                            + " the buffer is analysed, never the file on disk");
                }
                String path = Json.asString(message.params.get("path"));
                return pipeline.analyze(path == null ? "<buffer>" : path, source);
            }

            case "mj/recycle":
                // Drops the class loader so the next request picks up a
                // recompiled compiler. The supervisor calls this when it sees
                // the student's classes change on disk.
                pipeline.recycle();
                return null;

            case "mj/shutdown":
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
