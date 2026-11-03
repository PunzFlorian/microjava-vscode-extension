package mjlsp.compiler;

import mjlsp.Json;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Runs one MicroJava compiler over a buffer and reports what it found. Drives
 * scanner and parser by hand ({@code ssw.mj.Compiler} only has main). One loader
 * reused across requests until {@link #recycle}; synchronised because the loader
 * and injected recorder are shared. See docs/ARCHITECTURE.md "Adapter process model".
 */
public final class Pipeline {

    /** The smallest program the reference grammar accepts. */
    private static final String TRACING_FIXTURE = "program P { void main ( ) { } }";

    /** Scanner-check fixture; core syntax only, so next year's language changes don't break it. */
    private static final String SCANNER_PROGRAM = String.join("\n",
            "program P",
            "  final int MAX = 10;",
            "  char c;",
            "  int[] a;",
            "{",
            "  void main()",
            "    int i;",
            "  {",
            "    a = new int[MAX];",
            "    i = 0;",
            "    while (i < MAX) { a[i] = i * 2; i++; }",
            "    c = 'x';",
            "    print(a[1]);",
            "  }",
            "}");

    /** Two syntax errors three statements apart: one with recovery reports both. */
    private static final String TWO_ERRORS = String.join("\n",
            "program R",
            "  int a;",
            "{",
            "  void main()",
            "    int x;",
            "  {",
            "    x = 1 1;",
            "    x = 2;",
            "    x = 3;",
            "    x = 4 4;",
            "  }",
            "}");

    /** The most tokens one scan collects, whatever `mj/scan` asks for. */
    public static final int MAX_TOKENS = Tokens.MAX_TOKENS;

    private Reflect reflect;

    /** Built once alongside the loader; rebuilt when the loader is. */
    private MessageCodes messages;

    /** Drops the loader so the next request picks up a recompiled compiler. */
    public synchronized void recycle() {
        reflect = null;
        messages = null;
        Reflect.forgetInstrumentedParser();
    }

    private Reflect reflect() {
        if (reflect == null) {
            // Both or neither: a half-built pair would NPE on every later analysis.
            Reflect built = new Reflect();
            messages = new MessageCodes(built);
            reflect = built;
        }
        return reflect;
    }

    public synchronized Map<String, Object> analyze(String path, String source) {
        long startedAt = System.nanoTime();
        Reflect mj = reflect();

        long parseStartedAt = System.nanoTime();
        // Throwable, not rethrown: a crash is a finding; the errors, tokens and trace
        // are still collected (see {@link Crash}). Errors.PanicMode is answered as `panicked`.
        // Construction is inside too: the Parser constructor runs the student's Tab and Code ones.
        Object constructedScanner = null;
        Object constructedParser = null;
        Throwable crash = null;
        try {
            constructedScanner = mj.newScanner(source);
            constructedParser = mj.newParser(constructedScanner);
            mj.parse(constructedParser);
        } catch (Throwable t) {
            crash = t;
        }
        // Null only on the crash path, where every step below is guarded.
        Object scanner = constructedScanner;
        Object parser = constructedParser;
        long parseFinishedAt = System.nanoTime();

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("path", path);

        // On the crash path each step may fail alone (half-finished state); on the
        // ordinary path a throw is an adapter defect and must surface.
        boolean crashed = crash != null;
        boolean panicked = crashed && Reflect.isPanicMode(crash);

        // Read once so errors and errorCount can't disagree on the crash path. Null only there.
        Object errors = guarded(crashed, () -> mj.errorsOf(scanner), null);

        result.put("errors", guarded(crashed, () -> {
            List<Object> diagnostics = new ArrayList<>();
            if (errors != null) {
                for (String reported : mj.errorMessages(errors)) {
                    diagnostics.add(messages.parse(reported).toJson());
                }
            }
            return diagnostics;
        }, List.of()));
        // The compiler's own count wins: an unrecognised error is still an error.
        result.put("errorCount", guarded(crashed, () -> errors == null ? 0 : mj.errorCount(errors), 0));
        // Independent of the parser, so a crash cannot have damaged it. Always guarded: this is a
        // second, full pass of the student's scanner, which can throw on input a parser that
        // stopped early never read. Keep what it lexed; the parse's results stand either way.
        Tokens lexed = new Tokens(mj);
        result.put("tokens", guarded(true, () -> lexed.scan(source), lexed.tokens));
        // Spliced verbatim from the compiler jar's Gson.
        result.put("trace", guarded(crashed,
                () -> new Json.Raw(mj.traceJson(mj.trace(mj.recorder()))), new Json.Raw("[]")));
        result.put("symtab", guarded(crashed, () -> new Symtab(mj).collect(parser), null));
        // Code generated before a crash is a fragment of nothing, so there is none to show.
        result.put("code", crashed ? null : code(mj, parser));
        result.put("messageWarnings", messages.takeWarnings());
        if (panicked) {
            result.put("panicked", true);
        } else if (crashed) {
            result.put("crash", Crash.describe(crash));
        }

        Map<String, Object> timings = new LinkedHashMap<>();
        timings.put("parseMs", millis(parseFinishedAt - parseStartedAt));
        timings.put("totalMs", millis(System.nanoTime() - startedAt));
        result.put("timings", timings);
        return result;
    }

    /**
     * The scanner alone, for the token view: works at the `scanner` row, where
     * {@link #analyze} has no parser to drive. Unlike there, the lexical errors are kept.
     */
    public synchronized Map<String, Object> scan(String path, String source, int limit) {
        long startedAt = System.nanoTime();
        Reflect mj = reflect();
        Tokens tokens = new Tokens(mj);
        Throwable crash = null;
        try {
            tokens.scan(source, limit);
        } catch (Throwable t) {
            crash = t;
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("path", path);
        result.put("tokens", new ArrayList<>(tokens.tokens));
        // The scanner may have died before reporting, so its errors are best effort only then.
        boolean crashed = crash != null;
        Object errors = guarded(crashed, () -> mj.errorsOf(tokens.scanner), null);
        result.put("errors", guarded(crashed, () -> {
            List<Object> diagnostics = new ArrayList<>();
            if (errors != null) {
                for (String reported : mj.errorMessages(errors)) {
                    diagnostics.add(messages.parse(reported).toJson());
                }
            }
            return diagnostics;
        }, List.of()));
        result.put("errorCount", guarded(crashed, () -> errors == null ? 0 : mj.errorCount(errors), 0));
        messages.takeWarnings(); // a scan answer has no messageWarnings; keep them out of the next analysis
        if (crashed) {
            result.put("crash", Crash.describe(crash));
        } else if (tokens.stopped != null) {
            result.put("stopped", tokens.stopped);
        }
        Map<String, Object> timings = new LinkedHashMap<>();
        timings.put("totalMs", millis(System.nanoTime() - startedAt));
        result.put("timings", timings);
        return result;
    }

    /**
     * The generated code as the student's own {@code Decoder} lists it. Their {@code Code} and
     * the Decoder can both throw on a broken buffer; that is a finding, reported as {@code error}.
     */
    private static Map<String, Object> code(Reflect mj, Object parser) {
        Map<String, Object> json = new LinkedHashMap<>();
        try {
            int[] counters = mj.codeCounters(parser);
            String listing = mj.decode(parser);
            json.put("pc", counters[0]);
            json.put("mainpc", counters[1]);
            List<Object> instructions = new ArrayList<>();
            for (String line : listing.split("\n")) {
                int colon = line.indexOf(": ");
                if (colon < 0) {
                    continue;
                }
                Map<String, Object> instruction = new LinkedHashMap<>();
                instruction.put("adr", Integer.parseInt(line.substring(0, colon)));
                instruction.put("text", line.substring(colon + 2));
                instructions.add(instruction);
            }
            json.put("instructions", instructions);
        } catch (Throwable t) {
            json.clear();
            json.put("error", t instanceof Reflect.CouplingException ? t.getMessage() : Reflect.rootCause(t));
        }
        return json;
    }

    /** What a step produced, or the fallback if it was allowed to fail and did. */
    private static Object guarded(boolean allowedToFail, Step step, Object fallback) {
        if (!allowedToFail) {
            return step.run();
        }
        try {
            return step.run();
        } catch (Throwable ignored) {
            // Don't lose the crash report over a field the wreckage couldn't supply.
            return fallback;
        }
    }

    /** One collection step. Not generic: {@code guarded} returns Object either way. */
    private interface Step {
        Object run();
    }

    /**
     * The two checks a shallow probe cannot make: {@code parserLoads} (fails loudly
     * on a renamed {@code t}/{@code la}) and {@code traceNonEmpty} (fails silently:
     * only methods starting upper-case are traced as rules).
     */
    synchronized Map<String, Object> tracingChecks() {
        Map<String, Object> checks = new LinkedHashMap<>();
        Reflect mj;
        try {
            mj = reflect();
        } catch (Throwable e) {
            // A missing javassist/gson is a failed check (named in missingEssentials), not a failed probe.
            checks.put("parserLoads", false);
            checks.put("traceNonEmpty", false);
            checks.put("detail", e instanceof Reflect.CouplingException ? e.getMessage() : Reflect.rootCause(e));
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

    /**
     * Which of the student's classes have been started, one check per exercise. The
     * handout ships compilable stubs, so presence says nothing; see docs/ARCHITECTURE.md
     * "Milestone detection". Each check is isolated; {@code details} says why one failed.
     */
    synchronized Map<String, Object> behaviourChecks() {
        Map<String, Object> checks = new LinkedHashMap<>();
        Map<String, Object> details = new LinkedHashMap<>();
        Reflect mj;
        try {
            mj = reflect();
        } catch (Throwable e) {
            // As in {@link #tracingChecks}: a missing library is not a probe failure.
            for (String check : List.of("scanner", "parser", "recovery", "tab", "code")) {
                checks.put(check, false);
            }
            details.put("parser", e instanceof Reflect.CouplingException ? e.getMessage() : Reflect.rootCause(e));
            checks.put("details", details);
            return checks;
        }

        checks.put("scanner", check(details, "scanner", () -> {
            List<Object> tokens = new Tokens(mj).scan(SCANNER_PROGRAM);
            Set<Object> kinds = new HashSet<>();
            for (Object token : tokens) {
                kinds.add(((Map<?, ?>) token).get("kind"));
            }
            if (!kinds.contains("eof")) {
                return "scanning a known-good program never reached eof";
            }
            kinds.remove("eof");
            kinds.remove("none");
            return kinds.isEmpty() ? "scanning a known-good program produced no token but none and eof" : null;
        }));

        Object[] parsed = new Object[1];
        checks.put("parser", check(details, "parser", () -> {
            Object parser = mj.newParser(mj.newScanner(TRACING_FIXTURE));
            mj.parse(parser);
            if (mj.trace(mj.recorder()).isEmpty()) {
                return "parsing the smallest program left no trace";
            }
            parsed[0] = parser;
            return null;
        }));

        checks.put("recovery", check(details, "recovery", () -> {
            Object scanner = mj.newScanner(TWO_ERRORS);
            mj.parse(mj.newParser(scanner));
            int errors = mj.errorCount(mj.errorsOf(scanner));
            return errors >= 2 ? null : "a program with two syntax errors reported " + errors;
        }));

        checks.put("tab", check(details, "tab", () -> {
            if (parsed[0] == null) {
                return "needs the parser check to pass";
            }
            Object program = new Symtab(mj).collect(parsed[0]).get("program");
            if (program instanceof Map<?, ?> json && json.get("members") instanceof List<?> members) {
                for (Object member : members) {
                    if ("main".equals(((Map<?, ?>) member).get("name"))) {
                        return null;
                    }
                }
            }
            return "main did not reach the symbol table";
        }));

        checks.put("code", check(details, "code", () -> {
            if (parsed[0] == null) {
                return "needs the parser check to pass";
            }
            int[] counters = mj.codeCounters(parsed[0]);
            return counters[0] > 0 && counters[1] >= 0 ? null
                    : "no code was generated for a program with a main (pc " + counters[0]
                            + ", mainpc " + counters[1] + ")";
        }));

        checks.put("details", details);
        return checks;
    }

    /** Runs one behaviour check: passes on null, fails with the returned reason or what it threw. */
    private static boolean check(Map<String, Object> details, String name, Check check) {
        String failure;
        try {
            failure = check.run();
        } catch (Throwable t) {
            failure = "threw " + Reflect.rootCause(t);
        }
        if (failure != null) {
            details.put(name, failure);
        }
        return failure == null;
    }

    private interface Check {
        String run();
    }

    private static double millis(long nanos) {
        return Math.round(nanos / 10_000.0) / 100.0;
    }
}
