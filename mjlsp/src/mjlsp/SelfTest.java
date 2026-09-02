package mjlsp;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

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
