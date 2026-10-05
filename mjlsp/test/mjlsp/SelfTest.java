package mjlsp;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;

/**
 * Self-test for the two hand-written pieces of the transport: the JSON codec
 * and the Content-Length framing.
 *
 * These exist because the adapter cannot use Gson (see {@link Json}), and a
 * hand-rolled codec with no test is exactly the thing that gets blamed for a
 * bug in the compiler bridge later. Run with {@code npm run test:java}.
 */
public final class SelfTest {

    private static int checks;
    private static final List<String> failures = new ArrayList<>();

    public static void main(String[] args) {
        jsonWrites();
        jsonReads();
        jsonRejects();
        rpcEnvelopes();
        framingRoundTrip();
        workerOrdersAndReports();
        workerDeadlines();
        reflectionStaysInOnePlace();
        probeCoversEveryCoupling();

        if (failures.isEmpty()) {
            System.out.println("mjlsp self-test: " + checks + " checks passed");
            return;
        }
        System.out.println("mjlsp self-test: " + failures.size() + " of " + checks + " checks FAILED");
        for (String failure : failures) {
            System.out.println("  - " + failure);
        }
        System.exit(1);
    }

    // ----------------------------------------------------------------- checks

    private static void jsonWrites() {
        eq("null", Json.write(null), "null writes");
        eq("true", Json.write(Boolean.TRUE), "boolean writes");
        eq("7", Json.write(7), "int writes");
        eq("7", Json.write(7.0d), "a whole double writes without a fraction");
        eq("0.5", Json.write(0.5d), "a fractional double keeps its fraction");
        eq("\"a\\\"b\"", Json.write("a\"b"), "a quote is escaped");
        eq("\"a\\\\b\"", Json.write("a\\b"), "a backslash is escaped");
        eq("\"l1\\nl2\"", Json.write("l1\nl2"), "a newline is escaped");
        eq("\"\\u0001\"", Json.write("\u0001"), "a control character is escaped");
        eq("\"ü\"", Json.write("ü"), "a non-ASCII character is written as itself");
        eq("[1,2]", Json.write(List.of(1, 2)), "an array writes");
        eq("{\"a\":1}", Json.write(Map.of("a", 1)), "an object writes");
        eq("{\"t\":[1]}", Json.write(Map.of("t", new Json.Raw("[1]"))),
                "a raw fragment is spliced in verbatim");
        eq("{\"t\":null}", Json.write(Map.of("t", new Json.Raw(""))),
                "an empty raw fragment becomes null rather than broken JSON");
    }

    private static void jsonReads() {
        eq("hi", Json.parse("\"hi\""), "a string parses");
        eq(42L, Json.parse("42"), "an integer parses as a long");
        eq(-42L, Json.parse("-42"), "a negative integer parses as a long");
        eq(0.5d, Json.parse("0.5"), "a fraction parses as a double");
        eq(Boolean.FALSE, Json.parse("false"), "false parses");
        eq(null, Json.parse("null"), "null parses");
        eq("a\"b", Json.parse("\"a\\\"b\""), "an escaped quote parses");
        eq("a\nb", Json.parse("\"a\\nb\""), "an escaped newline parses");
        eq("ü", Json.parse("\"\\u00fc\""), "a \\u escape parses");
        eq("ü", Json.parse("\"ü\""), "a literal non-ASCII character parses");
        eq(2, ((List<?>) Json.parse("[1, 2]")).size(), "an array parses");
        eq(0, ((List<?>) Json.parse("[]")).size(), "an empty array parses");
        eq(0, ((Map<?, ?>) Json.parse("{}")).size(), "an empty object parses");
        eq(1L, Json.asMap(Json.parse(" { \"a\" : 1 } ")).get("a"), "whitespace is skipped");
        eq(1L, Json.asMap(Json.asMap(Json.parse("{\"a\":{\"b\":1}}")).get("a")).get("b"),
                "nesting parses");

        // The shape that actually crosses the wire.
        Map<String, Object> request = Json.asMap(Json.parse(
                "{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"mj/probe\",\"params\":{}}"));
        eq("mj/probe", request.get("method"), "a request's method parses");
        eq(3L, request.get("id"), "a numeric id parses");
    }

    private static void jsonRejects() {
        rejects("{", "an unterminated object");
        rejects("{\"a\"}", "a member with no value");
        rejects("[1,]", "a trailing comma");
        rejects("\"unterminated", "an unterminated string");
        rejects("1 2", "trailing content");
        rejects("tru", "a truncated literal");
        rejects("\"\\q\"", "an unknown escape");
    }

    private static void rpcEnvelopes() {
        Rpc.Incoming request = Rpc.decode("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"m\",\"params\":{\"a\":1}}");
        eq("m", request.method, "a request decodes its method");
        eq(1L, request.id, "a request decodes its id");
        eq(1L, request.params.get("a"), "a request decodes its params");
        eq(false, request.isNotification(), "a request is not a notification");

        Rpc.Incoming notification = Rpc.decode("{\"jsonrpc\":\"2.0\",\"method\":\"n\"}");
        eq(true, notification.isNotification(), "a message with no id is a notification");
        eq(0, notification.params.size(), "missing params decode as empty rather than null");

        eq(null, Rpc.decode("{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":null}"),
                "a response decodes to nothing, having no method");

        Map<String, Object> error = Json.asMap(
                Json.asMap(Json.parse(Rpc.error(1, Rpc.METHOD_NOT_FOUND, "nope", null))).get("error"));
        eq(-32601L, error.get("code"), "an error envelope carries its code");
        eq("nope", error.get("message"), "an error envelope carries its message");

        Map<String, Object> result = Json.asMap(Json.parse(Rpc.result("id-1", List.of(1))));
        eq("id-1", result.get("id"), "a string id survives a result envelope");
        eq("2.0", result.get("jsonrpc"), "the envelope declares JSON-RPC 2.0");
    }

    private static void framingRoundTrip() {
        // Multibyte on purpose: Content-Length counts bytes, and counting
        // characters instead is the classic framing bug.
        String first = Rpc.notification("mj/log", Map.of("message", "ü ü ü"));
        String second = Rpc.result(1, Map.of("ok", Boolean.TRUE));

        ByteArrayOutputStream wire = new ByteArrayOutputStream();
        Rpc.Channel writer = new Rpc.Channel(InputStream.nullInputStream(), wire);
        try {
            writer.send(first);
            writer.send(second);

            byte[] bytes = wire.toByteArray();
            eq(true, new String(bytes, StandardCharsets.UTF_8).startsWith("Content-Length: "),
                    "a frame starts with its Content-Length header");

            Rpc.Channel reader = new Rpc.Channel(new ByteArrayInputStream(bytes), new ByteArrayOutputStream());
            eq(first, reader.receive(), "the first frame round-trips");
            eq(second, reader.receive(), "the second frame round-trips");
            eq(null, reader.receive(), "end of input reads as null");

            // Headers we do not care about, and a bare LF instead of CRLF.
            String body = "{\"jsonrpc\":\"2.0\",\"method\":\"n\"}";
            String framed = "Content-Type: application/vscode-jsonrpc\n"
                    + "Content-Length: " + body.getBytes(StandardCharsets.UTF_8).length + "\n\n" + body;
            Rpc.Channel lenient = new Rpc.Channel(
                    new ByteArrayInputStream(framed.getBytes(StandardCharsets.UTF_8)),
                    new ByteArrayOutputStream());
            eq(body, lenient.receive(), "an unknown header and a bare LF are tolerated");
        } catch (Exception e) {
            failures.add("framing threw " + e);
            checks++;
        }
    }

    /**
     * The worker answers in order, off the caller's thread, on a daemon.
     *
     * The daemon check is the load-bearing one: it is what makes
     * {@code mj/shutdown} work while a parse is hung, because the JVM then
     * exits once the read loop returns instead of waiting for a task that
     * never finishes.
     */
    private static void workerOrdersAndReports() {
        List<String> events = Collections.synchronizedList(new ArrayList<>());
        Worker worker = new Worker((method, elapsedMs, deadlineMs) -> events.add("deadline:" + method));
        CountDownLatch done = new CountDownLatch(3);
        List<Boolean> daemon = Collections.synchronizedList(new ArrayList<>());

        Worker.Completion record = new Worker.Completion() {
            @Override
            public void ok(Object result) {
                events.add("ok:" + result);
                done.countDown();
            }

            @Override
            public void failed(Throwable failure) {
                events.add("failed:" + failure.getClass().getSimpleName());
                done.countDown();
            }
        };

        try {
            worker.submit("first", 0, () -> {
                daemon.add(Thread.currentThread().isDaemon());
                return "one";
            }, record);
            worker.submit("second", 0, () -> "two", record);
            // Deliberately an Error, not an Exception: StackOverflowError out of
            // the compiler has to answer the request, not kill the worker.
            worker.submit("third", 0, () -> {
                throw new StackOverflowError("deep");
            }, record);

            eq(true, done.await(5, TimeUnit.SECONDS), "the worker finishes its queue");
            eq(List.of("ok:one", "ok:two", "failed:StackOverflowError"), events,
                    "one worker thread answers in submission order");
            eq(List.of(true), daemon, "the worker thread is a daemon, so a hung task cannot"
                    + " keep the JVM alive after the read loop returns");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            failures.add("the worker test was interrupted");
            checks++;
        } finally {
            worker.stop();
        }
    }

    /**
     * The deadline is a report, not a cancellation.
     *
     * A task past its deadline is announced once and then keeps running to its
     * result, because Java cannot abort a thread that is not cooperating - the
     * whole reason the client owns the kill.
     */
    private static void workerDeadlines() {
        List<String> reports = Collections.synchronizedList(new ArrayList<>());
        Worker worker = new Worker((method, elapsedMs, deadlineMs) ->
                reports.add(method + " after " + (elapsedMs >= deadlineMs ? "its" : "less than its") + " deadline"));

        CountDownLatch slowDone = new CountDownLatch(1);
        CountDownLatch fastDone = new CountDownLatch(1);
        List<Object> results = Collections.synchronizedList(new ArrayList<>());

        try {
            worker.submit("mj/analyze", 20, () -> {
                Thread.sleep(300);
                return "slow answer";
            }, completion(results, slowDone));
            eq(true, slowDone.await(5, TimeUnit.SECONDS), "a task past its deadline still finishes");
            eq(List.of("mj/analyze after its deadline"), reports,
                    "a task that outstays its deadline is reported once, by method");
            eq(List.of("slow answer"), results,
                    "the report does not cancel the task - its result still arrives");

            reports.clear();
            results.clear();
            worker.submit("mj/probe", 5_000, () -> "fast answer", completion(results, fastDone));
            eq(true, fastDone.await(5, TimeUnit.SECONDS), "a fast task finishes");
            eq(List.of("fast answer"), results, "a fast task answers");
            eq(List.of(), reports, "a task inside its deadline is not reported");

            // Zero means "the client does its own timing"; scheduling a report
            // for it would fire immediately on every request.
            CountDownLatch noDeadline = new CountDownLatch(1);
            worker.submit("mj/analyze", 0, () -> {
                Thread.sleep(50);
                return "untimed";
            }, completion(results, noDeadline));
            eq(true, noDeadline.await(5, TimeUnit.SECONDS), "an untimed task finishes");
            eq(List.of(), reports, "no deadline means no report");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            failures.add("the deadline test was interrupted");
            checks++;
        } finally {
            worker.stop();
        }
    }

    private static Worker.Completion completion(List<Object> results, CountDownLatch done) {
        return new Worker.Completion() {
            @Override
            public void ok(Object result) {
                results.add(result);
                done.countDown();
            }

            @Override
            public void failed(Throwable failure) {
                results.add(failure);
                done.countDown();
            }
        };
    }

    /**
     * The claim {@code Reflect}'s own documentation makes, checked.
     *
     * "No other class in the adapter calls getField or getMethod. That is the
     * point: the reflection surface is wide - a dozen class names, field names
     * and method names, several of them on code that students write themselves
     * - so it is kept where it can be read in one sitting and where a failure
     * says which coupling broke."
     *
     * Splitting the adapter into packages put most of that out of reach behind
     * package-private, but not all: anything in {@code mjlsp.compiler} could
     * still reach for {@code java.lang.reflect} directly and quietly add a
     * fourteenth coupling somewhere nobody thinks to look. This is the part the
     * compiler cannot express, so it is a check instead of a modifier.
     *
     * Reads the sources rather than the classes on purpose: an import is what a
     * person adds, and it is what shows up in a diff.
     */
    private static void reflectionStaysInOnePlace() {
        Path sources = Path.of("mjlsp", "src");
        if (!Files.isDirectory(sources)) {
            // Run from somewhere other than the repository root. Skipping is
            // right: a self-test that cannot see the sources has nothing to say
            // about them, and failing here would only teach people to ignore it.
            return;
        }

        List<String> offenders = new ArrayList<>();
        try (Stream<Path> tree = Files.walk(sources)) {
            for (Path file : tree.filter(p -> p.toString().endsWith(".java")).toList()) {
                if (file.endsWith(Path.of("compiler", "Reflect.java"))) {
                    continue;
                }
                String text = Files.readString(file, StandardCharsets.UTF_8);
                if (text.contains("java.lang.reflect")
                        || text.contains(".getMethod(")
                        || text.contains(".getField(")
                        || text.contains(".getDeclaredMethod(")
                        || text.contains(".getDeclaredField(")) {
                    offenders.add(sources.relativize(file).toString());
                }
            }
        } catch (IOException e) {
            failures.add("could not read the adapter sources: " + e);
            checks++;
            return;
        }

        eq(List.of(), offenders,
                "only compiler/Reflect.java reaches for java.lang.reflect");
    }

    /**
     * Every compiler class {@code Reflect} names is one {@code Probe} looks
     * for, and the two lists it looks in do not overlap.
     *
     * The capability model reads {@code classes} as "what the student built"
     * and {@code infrastructure} as "what the classpath supplies", and it can
     * only do that while those two are disjoint and between them cover
     * everything the adapter is going to reach for. Add a class to
     * {@code Reflect} and forget {@code Probe} and the probe reports a
     * compiler as complete that will fail on the first analysis - a silent
     * failure, and the kind this whole file exists to make loud.
     *
     * Reads the sources for the same reason the check above does: the constant
     * is what a person adds, and it is what shows up in a diff.
     */
    private static void probeCoversEveryCoupling() {
        Path sources = Path.of("mjlsp", "src", "mjlsp", "compiler");
        if (!Files.isDirectory(sources)) {
            return; // not run from the repository root; see above
        }

        String reflect;
        String probe;
        try {
            reflect = Files.readString(sources.resolve("Reflect.java"), StandardCharsets.UTF_8);
            probe = Files.readString(sources.resolve("Probe.java"), StandardCharsets.UTF_8);
        } catch (IOException e) {
            failures.add("could not read the adapter sources: " + e);
            checks++;
            return;
        }

        // `"ssw.mj.impl.Parser"` in Reflect, `"ssw/mj/impl/Parser.class"` in
        // Probe: the same name in the two spellings each file needs.
        Matcher named = Pattern.compile("\"(ssw\\.mj[A-Za-z0-9.$]*)\"").matcher(reflect);
        List<String> unprobed = new ArrayList<>();
        while (named.find()) {
            String className = named.group(1);
            // Inner classes travel with their outer one - a jar entry for
            // `Errors$Message` exists, but its absence is not a separate fact.
            String outer = className.contains("$")
                    ? className.substring(0, className.indexOf('$'))
                    : className;
            String entry = '"' + outer.replace('.', '/') + ".class\"";
            if (!probe.contains(entry)) {
                unprobed.add(outer);
            }
        }
        eq(List.of(), unprobed.stream().distinct().sorted().toList(),
                "every compiler class Reflect names is one Probe looks for");

        // Disjoint, or the milestone reading of `classes` is not sound: a
        // class counted as infrastructure is looked for across the whole
        // classpath, where the reference jar always has it.
        List<String> both = new ArrayList<>();
        Matcher entries = Pattern.compile("\"(ssw/mj[A-Za-z0-9/$]*\\.class)\"").matcher(probe);
        int milestoneList = probe.indexOf("MILESTONE_CLASSES");
        int infrastructureList = probe.indexOf("INFRASTRUCTURE_CLASSES");
        while (entries.find()) {
            String entry = entries.group(1);
            boolean inMilestone = between(probe, milestoneList, infrastructureList, entry);
            boolean inInfrastructure = probe.indexOf('"' + entry + '"', infrastructureList) > 0
                    && !inMilestone;
            if (inMilestone && inInfrastructure) {
                both.add(entry);
            }
        }
        eq(List.of(), both, "no class is both a milestone and infrastructure");

        // The four the student writes, and only those, decide the row.
        for (String written : List.of("Scanner", "Parser", "Tab", "Code")) {
            String entry = "\"ssw/mj/impl/" + written + ".class\"";
            eq(true, between(probe, milestoneList, infrastructureList, entry.replace("\"", "")),
                    "ssw.mj.impl." + written + " decides the milestone");
        }
    }

    /** Whether an entry name appears in the source between two offsets. */
    private static boolean between(String text, int from, int to, String entry) {
        if (from < 0 || to < 0) {
            return false;
        }
        int at = text.indexOf('"' + entry + '"', from);
        return at >= 0 && at < to;
    }

    // ---------------------------------------------------------------- harness

    private static void eq(Object expected, Object actual, String what) {
        checks++;
        boolean same = expected == null ? actual == null : expected.equals(actual);
        if (!same) {
            failures.add(what + ": expected <" + expected + "> but was <" + actual + ">");
        }
    }

    private static void rejects(String text, String what) {
        checks++;
        try {
            Json.parse(text);
            failures.add("should have rejected " + what + ": " + text);
        } catch (Json.JsonException expected) {
            // as intended
        } catch (RuntimeException e) {
            failures.add("rejected " + what + " with the wrong exception: " + e);
        }
    }
}
