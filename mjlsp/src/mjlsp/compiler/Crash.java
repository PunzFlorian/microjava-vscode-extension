package mjlsp.compiler;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * A throwable out of the student's compiler, described for the wire.
 *
 * A student's parser throwing is a normal outcome of writing one, not an
 * adapter fault, so it is reported as something the analysis <em>found</em>
 * rather than as a failure to analyse. That distinction is the whole reason
 * this is a field of the {@code mj/analyze} result instead of a {@code -32803}:
 * an RPC error carries a stack and nothing else, while the parse that died
 * also produced errors, a token stream and a recorder trace, and the trace is
 * what says which rule it died in.
 *
 * <p><b>The root cause is what gets reported</b>, not the throwable as caught.
 * Two things wrap on the way here - {@code Reflect.asRuntime} puts a checked
 * exception inside a {@code CouplingException}, and a student may wrap their
 * own - and in both cases the line number worth showing belongs to the
 * innermost one. The outer class is kept in {@code wrappedBy} so nothing is
 * lost.
 *
 * <p><b>A frame is the compiler's when its class starts with {@code ssw.}</b>,
 * which deliberately includes the institute's template and not just
 * {@code ssw.mj.impl}. Whether the template ships as source or as a dependency
 * is the handout's business and still unanswered, so a frame in
 * {@code ssw.mj.Errors} is claimed as compiler code and the client is left to
 * find the file or not. Everything below - the reflective call, the adapter,
 * the executor - is infrastructure the student did not write and must not be
 * offered a jump into.
 */
final class Crash {

    /**
     * Enough frames to cross a recursive-descent parser, and a bound.
     *
     * A {@code StackOverflowError} out of a left-recursive rule arrives with a
     * thousand frames that all say the same thing; a real crash deep in
     * {@code Program -> ClassDecl -> ... -> Factor} is easily ten. The count
     * that was cut is reported rather than the list silently ending.
     */
    private static final int MAX_FRAMES = 32;

    /** Every class the compiler and the institute's template define. */
    private static final String COMPILER_PACKAGE = "ssw.";

    private Crash() {
    }

    static Map<String, Object> describe(Throwable thrown) {
        Throwable cause = rootCause(thrown);

        Map<String, Object> crash = new LinkedHashMap<>();
        crash.put("exception", cause.getClass().getName());
        crash.put("message", cause.getMessage());
        if (cause != thrown) {
            crash.put("wrappedBy", thrown.getClass().getName());
        }

        StackTraceElement[] frames = cause.getStackTrace();
        List<Object> reported = new ArrayList<>();
        for (int i = 0; i < frames.length && i < MAX_FRAMES; i++) {
            reported.add(frameOf(frames[i]));
        }
        crash.put("frames", reported);
        crash.put("omittedFrames", Math.max(0, frames.length - MAX_FRAMES));
        return crash;
    }

    private static Map<String, Object> frameOf(StackTraceElement frame) {
        Map<String, Object> reported = new LinkedHashMap<>();
        reported.put("className", frame.getClassName());
        reported.put("methodName", frame.getMethodName());
        // Null on a synthetic or lambda frame, and on anything compiled
        // without a source-file attribute. A line of -1 means the same thing
        // and is sent as null rather than as a number that looks like one.
        reported.put("fileName", frame.getFileName());
        reported.put("line", frame.getLineNumber() > 0 ? frame.getLineNumber() : null);
        reported.put("compiler", frame.getClassName().startsWith(COMPILER_PACKAGE));
        return reported;
    }

    /**
     * The innermost cause, guarding against a cycle.
     *
     * {@link Reflect#rootCause} answers the same question but returns the
     * formatted text; this needs the throwable itself, for its stack.
     */
    private static Throwable rootCause(Throwable thrown) {
        Throwable cause = thrown;
        while (cause.getCause() != null && cause.getCause() != cause) {
            cause = cause.getCause();
        }
        return cause;
    }
}
