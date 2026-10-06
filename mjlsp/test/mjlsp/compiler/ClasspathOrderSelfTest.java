package mjlsp.compiler;

import mjlsp.Json;

import java.lang.reflect.Field;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Map;

/**
 * With the stub's class dir ahead of the reference jar, the student's parser must
 * win and still be traceable (TracingClassLoader defines ssw* itself, so classpath
 * precedence is not guaranteed). Skips with exit 0 when either half is missing.
 */
public final class ClasspathOrderSelfTest {

    /** Built by `npm run build:stub`, and gitignored like everything jar-derived. */
    private static final Path STUB_CLASS =
            Path.of("mjlsp", "stub", "out", "ssw", "mj", "impl", "Parser.class");

    /** The stub reports exactly one error on any program without `hang`. */
    private static final int STUB_ERRORS = 1;

    private static int checks;
    private static final List<String> failures = new ArrayList<>();

    public static void main(String[] args) throws Exception {
        Path fixture = Path.of("test-fixtures", "prims.mj");
        if (!Files.isRegularFile(fixture)) {
            System.out.println("mjlsp classpath-order self-test: SKIPPED - " + fixture
                    + " is not present");
            return;
        }

        Class<?> parser;
        try {
            parser = Class.forName("ssw.mj.impl.Parser", false,
                    ClasspathOrderSelfTest.class.getClassLoader());
        } catch (ClassNotFoundException e) {
            System.out.println("mjlsp classpath-order self-test: SKIPPED - no compiler on the"
                    + " classpath");
            return;
        }
        // A skip here would hide the failure under test: only an absent stub is a skip.
        if (!Files.isRegularFile(STUB_CLASS)) {
            System.out.println("mjlsp classpath-order self-test: SKIPPED - " + STUB_CLASS
                    + " is not present (run `npm run build:stub`, which needs MicroJava.jar)");
            return;
        }
        if (!declares(parser, "spins")) {
            System.out.println("mjlsp classpath-order self-test: 1 of 1 checks FAILED");
            System.out.println("  - " + STUB_CLASS + " is on the classpath ahead of the jar, but"
                    + " the parser that loaded is the jar's. TracingClassLoader no longer honours"
                    + " classpath order, so a student's own compiler cannot be layered over the"
                    + " reference one.");
            System.exit(1);
        }

        Map<String, Object> result = new Pipeline().analyze("prims.mj", Files.readString(fixture));

        // The stub's own signature. The reference parses this fixture clean, so
        // this number is what tells the two apart.
        eq(STUB_ERRORS, result.get("errorCount"),
                "the parser from the earlier classpath entry is the one that ran");

        // Loading is not the whole question: an uninstrumented parser loads
        // fine and traces nothing.
        String trace = ((Json.Raw) result.get("trace")).json;
        eq(true, trace != null && trace.length() > 1000,
                "a parser loaded from a directory is still instrumented and traced");

        // The scanner still comes from the jar, so the two entries really are
        // being combined rather than one shadowing the other wholesale.
        eq(true, ((List<?>) result.get("tokens")).size() > 20,
                "the jar still supplies what the directory does not");

        probeSplitsCapabilityFromInfrastructure();

        if (failures.isEmpty()) {
            System.out.println("mjlsp classpath-order self-test: " + checks + " checks passed");
            return;
        }
        System.out.println("mjlsp classpath-order self-test: " + failures.size() + " of " + checks
                + " checks FAILED");
        for (String failure : failures) {
            System.out.println("  - " + failure);
        }
        System.exit(1);
    }

    /**
     * A probe over two entries reads milestone classes from the student's entry only
     * ({@code Tab} is in the jar, not the stub dir, so it must be missing) and
     * infrastructure from both.
     */
    @SuppressWarnings("unchecked")
    private static void probeSplitsCapabilityFromInfrastructure() {
        Path stubDirectory = STUB_CLASS.getParent().getParent().getParent().getParent();
        Path jar = Path.of("MicroJava.jar");
        if (!Files.isRegularFile(jar)) {
            System.out.println("  MicroJava.jar not present, skipping the two-entry probe");
            return;
        }

        Map<String, Object> probe = Probe.run(
                List.of(stubDirectory.toString(), jar.toString()), "self-test", 0, null);
        Map<String, Object> compiler = (Map<String, Object>) probe.get("compiler");
        Map<String, Object> classes = (Map<String, Object>) probe.get("classes");
        Map<String, Object> libraries = (Map<String, Object>) probe.get("libraries");

        eq("directory", compiler.get("kind"), "the primary entry is what the compiler is reported as");
        eq(2, ((List<?>) compiler.get("entries")).size(), "both entries are reported");
        eq(stubDirectory.toString(), compiler.get("path"),
                "the path names the student's own entry, not the jar behind it");

        eq(true, classes.get("ssw.mj.impl.Parser"),
                "a class the student has is found in their own entry");
        eq(false, classes.get("ssw.mj.impl.Tab"),
                "a class only the reference jar has is NOT counted as the student's");

        eq(true, libraries.get("javassist"), "infrastructure is found across every entry");
        eq(true, libraries.get("gson"), "infrastructure is found across every entry");
    }

    private static boolean declares(Class<?> owner, String fieldName) {
        for (Field field : owner.getDeclaredFields()) {
            if (field.getName().equals(fieldName)) {
                return true;
            }
        }
        return false;
    }

    private static void eq(Object expected, Object actual, String what) {
        checks++;
        if (!String.valueOf(expected).equals(String.valueOf(actual))) {
            failures.add(what + ": expected <" + expected + ">, got <" + actual + ">");
        }
    }
}
