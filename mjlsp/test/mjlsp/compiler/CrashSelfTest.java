package mjlsp.compiler;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Self-test for {@link Crash}, the thing that turns a thrown compiler into
 * something the student can read.
 *
 * Lives in this package because {@code Crash} is package-private and should
 * stay that way, and is a class of its own rather than part of
 * {@link CompilerSelfTest} because it needs <b>no compiler at all</b> - a
 * throwable is a throwable. That matters: {@code CompilerSelfTest} skips
 * without {@code MicroJava.jar}, and these checks would have skipped with it
 * on every clone and every CI run, which is where they would be most useful.
 *
 * What a real crash out of a real instrumented parser looks like is measured
 * in {@code src/test/unit/jvm/crash.test.ts}; this pins the classification
 * rules that file cannot isolate - the cause unwrapping, the frame cap, and
 * what counts as compiler code.
 *
 * Run with {@code npm run test:java}.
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

    /**
     * A cause chain that loops back on itself still answers.
     *
     * {@code initCause} refuses to make a throwable its own cause, so the
     * obvious one-step guard - "stop when the cause is this" - looks
     * sufficient and is not: {@code a.initCause(b); b.initCause(a)} is legal,
     * and a student's compiler is exactly where that gets written by accident.
     * Walking it with a one-step guard never returns, and the hang is in the
     * adapter thread that was called to report the crash.
     *
     * Guarded by a timeout rather than by assertion alone, because the failure
     * mode this pins is a hang: a plain call would take the whole suite with
     * it, on every CI runner, with no output saying why.
     */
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

    /**
     * Two things wrap on the way here - {@code Reflect.asRuntime} puts a
     * checked exception inside a {@code CouplingException}, and a student may
     * wrap their own - and in both cases the line number worth showing belongs
     * to the innermost one.
     */
    private static void reportsTheRootCause() {
        Throwable inner = thrownFrom("ssw.mj.impl.Parser", "Factor", 404);
        Throwable outer = new IllegalStateException("while parsing", inner);

        Map<String, Object> crash = Crash.describe(outer);

        is("the root cause is reported", "java.lang.NullPointerException", crash.get("exception"));
        is("the wrapper is named", "java.lang.IllegalStateException", crash.get("wrappedBy"));
        is("the frames are the root cause's", 404, lineOf(crash, 0));
    }

    /**
     * The rule that decides which frames a student may be sent to. Everything
     * under {@code ssw} is the compiler and the institute's template; the
     * adapter, the reflective call between them and the JDK are not.
     */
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

    // --- helpers -----------------------------------------------------------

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
