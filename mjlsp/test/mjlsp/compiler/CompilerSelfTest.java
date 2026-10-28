package mjlsp.compiler;

import mjlsp.Json;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Self-test needing a real compiler: the reverse message map, the pipeline and the
 * symbol table walk. Skips with exit 0 without MicroJava.jar.
 */
public final class CompilerSelfTest {

    private static int checks;
    private static final List<String> failures = new ArrayList<>();

    public static void main(String[] args) {
        Reflect reflect;
        try {
            reflect = new Reflect();
        } catch (Reflect.CouplingException e) {
            System.out.println("mjlsp compiler self-test: SKIPPED - no usable compiler on the"
                    + " classpath (" + e.getMessage() + ")");
            return;
        }

        messageCodesRoundTrip(reflect);
        pipelineOnFixtures();
        selfReferentialClass();
        lexicalErrorsAreClassified();
        scanAnswersWithoutAParse();
        tracingChecksPass();

        if (failures.isEmpty()) {
            System.out.println("mjlsp compiler self-test: " + checks + " checks passed");
            return;
        }
        System.out.println("mjlsp compiler self-test: " + failures.size() + " of " + checks
                + " checks FAILED");
        for (String failure : failures) {
            System.out.println("  - " + failure);
        }
        System.exit(1);
    }

    // ----------------------------------------------------------------- checks

    /**
     * Every message, rendered with adversarial arguments (token labels, the two
     * messages ending in "expected"), must reverse to its own enum name.
     */
    private static void messageCodesRoundTrip(Reflect reflect) {
        MessageCodes codes = new MessageCodes(reflect);
        eq(true, codes.size() > 40, "the reverse map covers the message enum ("
                + codes.size() + " entries)");
        eq(0, codes.warnings().size(), "building the map produced no warnings");

        Set<String> arguments = new LinkedHashSet<>();
        for (Object kind : reflect.tokenKindValues()) {
            arguments.add(reflect.tokenKindLabel(kind));
        }
        arguments.add("x");
        arguments.add("foo");
        arguments.add("Node");
        arguments.add("99999999999");
        arguments.add("0");
        arguments.add("a b");
        // The shadowing pair, as arguments, so a collision would show up here.
        arguments.add("invalid start of a factor");
        arguments.add("invalid start of a statement");

        int reversed = 0;
        for (Object message : reflect.messageValues()) {
            String code = reflect.messageName(message);
            boolean takesArgument = true;
            try {
                reflect.messageFormat(message, "probe");
            } catch (Throwable t) {
                takesArgument = false;
            }

            if (!takesArgument) {
                reversed += assertReverses(codes, reflect, message, code, null) ? 1 : 0;
                continue;
            }
            for (String argument : arguments) {
                reversed += assertReverses(codes, reflect, message, code, argument) ? 1 : 0;
            }
        }
        System.out.println("  reverse map: " + reversed + " renderings reversed to their code");
    }

    private static boolean assertReverses(MessageCodes codes, Reflect reflect, Object message,
            String code, String argument) {
        String rendered;
        try {
            rendered = argument == null
                    ? reflect.messageFormat(message)
                    : reflect.messageFormat(message, argument);
        } catch (Throwable t) {
            failures.add("could not render " + code + " with " + argument + ": " + t);
            checks++;
            return false;
        }
        MessageCodes.Diagnostic diagnostic = codes.parse("-- line 3 col 7: " + rendered);
        checks++;
        if (!code.equals(diagnostic.code)) {
            failures.add(code + " rendered as <" + rendered + "> reversed to "
                    + diagnostic.code);
            return false;
        }
        if (diagnostic.line != 3 || diagnostic.col != 7) {
            failures.add(code + ": position lost, got " + diagnostic.line + ":" + diagnostic.col);
            return false;
        }
        if (argument != null && !argument.equals(diagnostic.argument)) {
            failures.add(code + ": argument came back as <" + diagnostic.argument
                    + "> instead of <" + argument + ">");
            return false;
        }
        return true;
    }

    /** The course fixtures must analyse clean, with a trace and a symbol table. */
    private static void pipelineOnFixtures() {
        Pipeline pipeline = new Pipeline();
        for (String name : new String[] { "prims.mj", "test.mj" }) {
            Path fixture = Path.of("test-fixtures", name);
            if (!Files.isRegularFile(fixture)) {
                System.out.println("  " + name + ": not present, skipped");
                continue;
            }
            String source;
            try {
                source = Files.readString(fixture);
            } catch (Exception e) {
                failures.add("could not read " + fixture + ": " + e);
                checks++;
                continue;
            }
            Map<String, Object> result = pipeline.analyze(name, source);

            eq(0, result.get("errorCount"), name + " compiles without errors");
            eq(0, ((List<?>) result.get("errors")).size(), name + " reports no diagnostics");
            eq(true, ((List<?>) result.get("tokens")).size() > 20, name + " produced a token stream");

            String trace = ((Json.Raw) result.get("trace")).json;
            eq(true, trace != null && trace.length() > 100, name + " produced a trace");

            Map<?, ?> symtab = (Map<?, ?>) result.get("symtab");
            Map<?, ?> program = (Map<?, ?>) symtab.get("program");
            eq(true, program != null, name + " produced a symbol table");
            if (program != null) {
                eq("Prog", program.get("kind"), name + "'s root is the program object");
                List<?> members = (List<?>) program.get("members");
                eq(true, members != null && !members.isEmpty(), name + " has global declarations");
                eq(false, mentions(members, "<clinit>"),
                        name + " leaves the synthetic <clinit> out");
                Map<?, ?> main = find(members, "main");
                Map<?, ?> code = (Map<?, ?>) result.get("code");
                eq(true, main != null && code != null && main.get("adr").equals(code.get("mainpc")),
                        name + "'s main starts where the code says main starts");
                List<?> instructions = code == null ? null : (List<?>) code.get("instructions");
                eq(true, instructions != null && !instructions.isEmpty()
                        && "enter".equals(String.valueOf(((Map<?, ?>) instructions.get(0)).get("text")).split(" ")[0]),
                        name + " is listed by the Decoder, starting with an enter");
            }
        }
    }

    /** {@code class Node { Node next; }} (Struct.toString() recursion) must not take the adapter down. */
    private static void selfReferentialClass() {
        String source = "program P class Node { int val; Node next; } { void main ( ) { } }";
        Map<String, Object> result;
        try {
            result = new Pipeline().analyze("SelfRef.mj", source);
        } catch (Throwable t) {
            failures.add("a self-referential class threw " + t);
            checks++;
            return;
        }
        eq(0, result.get("errorCount"), "a self-referential class compiles");

        Map<?, ?> program = (Map<?, ?>) ((Map<?, ?>) result.get("symtab")).get("program");
        Map<?, ?> node = find((List<?>) program.get("members"), "Node");
        eq(true, node != null, "the class Node is in the symbol table");
        if (node != null) {
            Map<?, ?> next = find((List<?>) node.get("members"), "next");
            eq(true, next != null, "the field next is in the class");
            if (next != null) {
                eq("Node", next.get("type"), "a self-referential field's type is named, not expanded");
            }
        }
    }

    /** Lexical errors must appear with their codes (the trace never sees them). */
    private static void lexicalErrorsAreClassified() {
        String source = "program P int i; { void main ( ) { i = 99999999999; } }";
        Map<String, Object> result = new Pipeline().analyze("Lexical.mj", source);
        List<?> errors = (List<?>) result.get("errors");
        eq(true, !errors.isEmpty(), "an over-long number is reported");
        boolean found = false;
        for (Object error : errors) {
            if ("BIG_NUM".equals(((Map<?, ?>) error).get("code"))) {
                found = true;
            }
        }
        eq(true, found, "the over-long number is classified as BIG_NUM, a Scanner error");
    }

    /** `mj/scan`: the same tokens as analyze, its lexical errors kept, and the limit reported. */
    private static void scanAnswersWithoutAParse() {
        String source = "program P int i; { void main ( ) { i = 99999999999; } }";
        Map<String, Object> scanned = new Pipeline().scan("Lexical.mj", source, Pipeline.MAX_TOKENS);
        Map<String, Object> analysed = new Pipeline().analyze("Lexical.mj", source);
        eq(analysed.get("tokens"), scanned.get("tokens"), "scan yields the same tokens as analyze");
        eq(null, scanned.get("stopped"), "a scan that reaches eof does not say it stopped");
        boolean bigNum = false;
        for (Object error : (List<?>) scanned.get("errors")) {
            bigNum |= "BIG_NUM".equals(((Map<?, ?>) error).get("code"));
        }
        eq(true, bigNum, "scan keeps the scanner's own BIG_NUM error");

        Map<String, Object> capped = new Pipeline().scan("Lexical.mj", source, 3);
        eq(3, ((List<?>) capped.get("tokens")).size(), "scan stops at its limit");
        eq("limit", capped.get("stopped"), "a capped scan says so");
    }

    private static void tracingChecksPass() {
        Map<String, Object> checksResult = new Pipeline().tracingChecks();
        eq(true, checksResult.get("parserLoads"), "the deep probe loads the parser");
        eq(true, checksResult.get("traceNonEmpty"), "the deep probe gets a non-empty trace");
    }

    // ---------------------------------------------------------------- harness

    private static Map<?, ?> find(List<?> members, String name) {
        if (members == null) {
            return null;
        }
        for (Object member : members) {
            Map<?, ?> entry = (Map<?, ?>) member;
            if (name.equals(entry.get("name"))) {
                return entry;
            }
        }
        return null;
    }

    private static boolean mentions(List<?> members, String name) {
        return find(members, name) != null;
    }

    private static void eq(Object expected, Object actual, String what) {
        checks++;
        boolean same = expected == null ? actual == null : expected.equals(actual);
        if (!same) {
            failures.add(what + ": expected <" + expected + "> but was <" + actual + ">");
        }
    }
}
