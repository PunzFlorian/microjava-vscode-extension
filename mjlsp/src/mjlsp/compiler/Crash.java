package mjlsp.compiler;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * A throwable out of the student's compiler, described for the wire as a field
 * of the analyze result (the trace says which rule it died in), not an RPC error.
 * Reports the root cause; frames in {@code ssw.*} count as the compiler's.
 */
final class Crash {

    /** Enough frames to cross a recursive-descent parser; a StackOverflowError is cut, with the count reported. */
    private static final int MAX_FRAMES = 32;

    private static final String COMPILER_PACKAGE = "ssw.";

    private Crash() {
    }

    static Map<String, Object> describe(Throwable thrown) {
        Throwable cause = Reflect.rootCauseOf(thrown);

        Map<String, Object> crash = new LinkedHashMap<>();
        crash.put("exception", cause.getClass().getName());
        crash.put("message", Reflect.messageOf(cause));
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
        // Null on synthetic/lambda frames or without a source-file attribute; -1 is sent as null too.
        reported.put("fileName", frame.getFileName());
        reported.put("line", frame.getLineNumber() > 0 ? frame.getLineNumber() : null);
        reported.put("compiler", frame.getClassName().startsWith(COMPILER_PACKAGE));
        return reported;
    }

}
