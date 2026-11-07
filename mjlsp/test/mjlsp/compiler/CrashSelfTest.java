package mjlsp.compiler;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Self-test for {@link Crash}'s classification rules: cause unwrapping, frame cap,
 * what counts as compiler code. Needs no compiler, so it never skips.
 */
public final class CrashSelfTest {

    private static int checks;
    private static final List<String> failures = new ArrayList<>();

    public static void main(String[] args) {
        reportsTheThrowableItself();
        reportsTheRootCause();
        terminatesOnACauseCycle();
        classifiesFrames();
        capsTheStackAndSaysSo();
        walksTheCausesByIdentity();
        survivesAThrowingHashCode();
        survivesAThrowingGetMessage();
        capsAHugeMessageAndSaysSo();

        if (failures.isEmpty()) {
            System.out.println("mjlsp crash self-test: " + checks + " checks passed");
            return;
        }
        System.out.println("mjlsp crash self-test: " + failures.size()
                + " of " + checks + " checks FAILED");
        for (String failure : failures) {
            System.out.println("  - " + failure);
        }
        System.exit(1);
    }

    /** A cause cycle still answers; run under a timeout because the failure mode is a hang. */
    private static void terminatesOnACauseCycle() {
        Throwable outer = new IllegalStateException("outer");
        Throwable inner = new IllegalStateException("inner");
        outer.initCause(inner);
        inner.initCause(outer);

        AtomicReference<Map<String, Object>> answer = new AtomicReference<>();
        Thread walk = new Thread(() -> answer.set(Crash.describe(outer)));
        walk.setDaemon(true);
        walk.start();
        try {
            walk.join(5000);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }

        is("describing a cause cycle terminates", false, walk.isAlive());
        Map<String, Object> crash = answer.get();
        // Either end of the cycle is a defensible root; what matters is that
        // one of them is reported rather than the walk running forever.
        is("it still reports an exception", true,
                crash != null && "java.lang.IllegalStateException".equals(crash.get("exception")));
    }

    private static void reportsTheThrowableItself() {
        Map<String, Object> crash = Crash.describe(thrownFrom("ssw.mj.impl.Parser", "Statement", 212));

        is("the exception class", "java.lang.NullPointerException", crash.get("exception"));
        is("the message", "boom", crash.get("message"));
        is("nothing wrapped it", null, crash.get("wrappedBy"));
        is("nothing was omitted", 0, crash.get("omittedFrames"));
    }

    /** The innermost cause's line is the one worth showing. */
    private static void reportsTheRootCause() {
        Throwable inner = thrownFrom("ssw.mj.impl.Parser", "Factor", 404);
        Throwable outer = new IllegalStateException("while parsing", inner);

        Map<String, Object> crash = Crash.describe(outer);

        is("the root cause is reported", "java.lang.NullPointerException", crash.get("exception"));
        is("the wrapper is named", "java.lang.IllegalStateException", crash.get("wrappedBy"));
        is("the frames are the root cause's", 404, lineOf(crash, 0));
    }

    /** Frames under {@code ssw} are the compiler's; the adapter, reflection and JDK are not. */
    private static void classifiesFrames() {
        Throwable thrown = new RuntimeException("mixed");
        thrown.setStackTrace(new StackTraceElement[] {
            frame("ssw.mj.impl.Parser", "Statement", "Parser.java", 212),
            frame("ssw.mj.Errors", "error", "Errors.java", 41),
            frame("java.lang.reflect.Method", "invoke", "Method.java", 565),
            frame("mjlsp.compiler.Pipeline", "analyze", "Pipeline.java", 73),
        });

        Map<String, Object> crash = Crash.describe(thrown);

        is("the student's parser is compiler code", true, compilerAt(crash, 0));
        is("the institute's template is compiler code too", true, compilerAt(crash, 1));
        is("the JDK is not", false, compilerAt(crash, 2));
        is("the adapter is not", false, compilerAt(crash, 3));
    }

    /**
     * A {@code StackOverflowError} out of a left-recursive rule arrives with a
     * thousand frames that all say the same thing. The count that was cut is
     * what tells the student it recursed rather than merely threw.
     */
    private static void capsTheStackAndSaysSo() {
        StackTraceElement[] deep = new StackTraceElement[1000];
        for (int i = 0; i < deep.length; i++) {
            deep[i] = frame("ssw.mj.impl.Parser", "Expr", "Parser.java", 300);
        }
        Throwable thrown = new StackOverflowError();
        thrown.setStackTrace(deep);

        Map<String, Object> crash = Crash.describe(thrown);

        is("the stack is capped", 32, framesOf(crash).size());
        is("the rest is counted", 968, crash.get("omittedFrames"));
        is("a message-less throwable reports none", null, crash.get("message"));
    }

    // --- the student's own throwables ----------------------------------------
    // Everything Crash calls on a throwable but getClass() is the student's to override.

    /** A value-based equals: every instance equals every other, as a lazy record-like class would. */
    private static final class LookAlike extends RuntimeException {
        private static final long serialVersionUID = 1L;

        LookAlike(String message, Throwable cause) {
            super(message, cause);
        }

        @Override
        public boolean equals(Object other) {
            return other instanceof LookAlike;
        }

        @Override
        public int hashCode() {
            return 1;
        }
    }

    private static final class ThrowingHashCode extends RuntimeException {
        private static final long serialVersionUID = 1L;

        @Override
        public int hashCode() {
            throw new UnsupportedOperationException();
        }
    }

    private static final class ThrowingMessage extends RuntimeException {
        private static final long serialVersionUID = 1L;

        @Override
        public String getMessage() {
            throw new IllegalStateException();
        }
    }

    /** Distinct throwables that equal each other are still distinct causes; by equals, the walk stops at the middle. */
    private static void walksTheCausesByIdentity() {
        Throwable middle = new LookAlike("middle", new LookAlike("inner", null));
        Map<String, Object> crash = Crash.describe(new LookAlike("outer", middle));

        is("a look-alike cause is still walked to", "inner", crash.get("message"));
    }

    private static void survivesAThrowingHashCode() {
        Map<String, Object> crash = describeOrNull(new ThrowingHashCode());

        is("a throwing hashCode is still described", ThrowingHashCode.class.getName(),
                crash == null ? null : crash.get("exception"));
    }

    private static void survivesAThrowingGetMessage() {
        Map<String, Object> crash = describeOrNull(new ThrowingMessage());

        is("a throwing getMessage is named in its place",
                "<getMessage() threw java.lang.IllegalStateException>",
                crash == null ? null : crash.get("message"));
    }

    private static void capsAHugeMessageAndSaysSo() {
        Map<String, Object> crash = Crash.describe(new RuntimeException("x".repeat(5_000_000)));
        String message = (String) crash.get("message");

        is("a huge message is capped", true, message.length() < 2100);
        is("the cut says how long it was", true, message.endsWith("(cut, 5000000 chars in all)"));
    }

    // --- helpers -----------------------------------------------------------

    /** Null when describing threw, so one broken case fails its own check and not the run. */
    private static Map<String, Object> describeOrNull(Throwable thrown) {
        try {
            return Crash.describe(thrown);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** A throwable whose stack is exactly one frame, of our choosing. */
    private static Throwable thrownFrom(String className, String method, int line) {
        Throwable thrown = new NullPointerException("boom");
        thrown.setStackTrace(new StackTraceElement[] {
            frame(className, method, "Parser.java", line)
        });
        return thrown;
    }

    private static StackTraceElement frame(String className, String method, String file, int line) {
        return new StackTraceElement(className, method, file, line);
    }

    @SuppressWarnings("unchecked")
    private static List<Object> framesOf(Map<String, Object> crash) {
        return (List<Object>) crash.get("frames");
    }

    @SuppressWarnings("unchecked")
    private static Object fieldAt(Map<String, Object> crash, int index, String field) {
        return ((Map<String, Object>) framesOf(crash).get(index)).get(field);
    }

    private static Object lineOf(Map<String, Object> crash, int index) {
        return fieldAt(crash, index, "line");
    }

    private static Object compilerAt(Map<String, Object> crash, int index) {
        return fieldAt(crash, index, "compiler");
    }

    private static void is(String what, Object expected, Object actual) {
        checks++;
        if (expected == null ? actual != null : !expected.equals(actual)) {
            failures.add(what + ": expected " + expected + ", got " + actual);
        }
    }
}
