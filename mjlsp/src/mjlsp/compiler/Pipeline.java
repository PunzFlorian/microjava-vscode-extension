package mjlsp.compiler;

import mjlsp.Json;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Runs one MicroJava compiler over a buffer and reports what it found.
 *
 * The compiler is driven by hand - a scanner, a parser, {@code parse()} -
 * because {@code ssw.mj.Compiler} exposes only {@code main(String[])}, which
 * writes to stdout and gives no handle on the parser. Driving it directly is
 * also what makes the interesting parts reachable: the recorder trace, the
 * symbol table, and the errors as a list rather than as printed text.
 *
 * One instance, one class loader, reused across requests. Reuse is safe -
 * {@code Recorder.reset()} is injected into {@code parse()} and the parser's
 * static fields are constants - and it avoids defining a new {@code Parser}
 * class per compile, which would leak classes. {@link #recycle} exists for the
 * one case that needs a new loader: the student rebuilt their compiler.
 *
 * Everything is synchronised because the class loader and the injected
 * recorder are shared state. Requests are answered one at a time; that is not
 * a bottleneck, since a compile is milliseconds, and it is the only way the
 * trace can be attributed to the parse that produced it.
 */
public final class Pipeline {

    /**
     * The smallest program the reference grammar accepts, used to prove that a
     * parse produces a trace at all.
     */
    private static final String TRACING_FIXTURE = "program P { void main ( ) { } }";

    private Reflect reflect;

    /** Built once alongside the loader; rebuilt when the loader is. */
    private MessageCodes messages;

    /** Drops the loader so the next request picks up a recompiled compiler. */
    public synchronized void recycle() {
        reflect = null;
        messages = null;
    }

    private Reflect reflect() {
        if (reflect == null) {
            reflect = new Reflect();
            messages = new MessageCodes(reflect);
        }
        return reflect;
    }

    public synchronized Map<String, Object> analyze(String path, String source) {
        long startedAt = System.nanoTime();
        Reflect mj = reflect();

        Object scanner = mj.newScanner(source);
        Object parser = mj.newParser(scanner);
        long parseStartedAt = System.nanoTime();
        mj.parse(parser);
        long parseFinishedAt = System.nanoTime();

        Object errors = mj.errorsOf(scanner);
        List<Object> diagnostics = new ArrayList<>();
        for (String reported : mj.errorMessages(errors)) {
            diagnostics.add(messages.parse(reported).toJson());
        }

        Object recorder = mj.recorder();
        String traceJson = mj.traceJson(mj.trace(recorder));

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("path", path);
        result.put("errors", diagnostics);
        // The compiler's own count is authoritative over the lines that could
        // be classified: an error nobody recognised is still an error.
        result.put("errorCount", mj.errorCount(errors));
        result.put("tokens", new Tokens(mj).scan(source));
        // Spliced in verbatim - produced by the Gson inside the compiler jar,
        // never re-marshalled by the adapter's own writer.
        result.put("trace", new Json.Raw(traceJson));
        result.put("symtab", new Symtab(mj).collect(parser));
        result.put("messageWarnings", new ArrayList<>(messages.warnings()));

        Map<String, Object> timings = new LinkedHashMap<>();
        timings.put("parseMs", millis(parseFinishedAt - parseStartedAt));
        timings.put("totalMs", millis(System.nanoTime() - startedAt));
        result.put("timings", timings);
        return result;
    }

    /**
     * The two checks {@code mj/probe} cannot make by inspection, and they fail
     * differently.
     *
     * {@code parserLoads} fails loudly: a renamed {@code t} or {@code la}
     * field surfaces as {@code CannotCompileException: [source error] no such
     * field: t} while the class is being instrumented.
     *
     * {@code traceNonEmpty} fails **silently**: the tracing loader decides what
     * is a grammar rule with {@code Character.isUpperCase(name.charAt(0))}, so
     * a parser whose rule methods are named {@code program()} rather than
     * {@code Program()} loads cleanly, has its {@code __recorder__} field, and
     * simply traces nothing. Checking only that the parser loads would report
     * full tracing support for a compiler that will never produce a tree.
     *
     * Both are answered by actually parsing, which is why this lives here and
     * not in {@link Probe}.
     */
    synchronized Map<String, Object> tracingChecks() {
        Map<String, Object> checks = new LinkedHashMap<>();
        Reflect mj;
        try {
            mj = reflect();
        } catch (Reflect.CouplingException e) {
            checks.put("parserLoads", false);
            checks.put("traceNonEmpty", false);
            checks.put("detail", e.getMessage());
            return checks;
        }
        checks.put("parserLoads", true);

        try {
            Object scanner = mj.newScanner(TRACING_FIXTURE);
            Object parser = mj.newParser(scanner);
            mj.parse(parser);
            int entries = mj.trace(mj.recorder()).size();
            checks.put("traceNonEmpty", entries > 0);
            checks.put("traceEntries", entries);
            if (entries == 0) {
                checks.put("detail", "The parser loaded and was instrumented, but parsing a"
                        + " known-good program produced no trace entries. The tracing loader"
                        + " treats a method as a grammar rule only when its name starts with"
                        + " an upper-case letter, so check that the rule methods are named"
                        + " Program(), Statement() and so on.");
            }
        } catch (Throwable t) {
            checks.put("traceNonEmpty", false);
            checks.put("detail", "parsing a known-good program threw " + Reflect.rootCause(t));
        }
        return checks;
    }

    private static double millis(long nanos) {
        return Math.round(nanos / 10_000.0) / 100.0;
    }
}
