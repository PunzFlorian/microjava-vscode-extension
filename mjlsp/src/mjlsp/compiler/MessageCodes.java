package mjlsp.compiler;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Recovers the {@code Errors.Message} enum name from an error's formatted text.
 *
 * Why this is needed at all: {@code Errors} keeps **pre-formatted strings
 * only} - {@code error(line, col, msg, params)} appends
 * {@code "-- line {l} col {c}: " + msg.format(params)} to a {@code List<String>}
 * and does not retain the enum. There is no structured accessor. Yet a stable
 * code is what a diagnostic needs: it survives the message being reworded next
 * year, and it is what a "explain this error" feature would key on.
 *
 * The trace is not the answer. It carries Parser-side codes, but it never sees
 * a lexical error - only {@code ssw.mj.impl.Parser} is instrumented, so
 * {@code Scanner.error} is invisible to it - and it also carries errors that
 * {@code errDist} suppressed and the compiler never reported. Sourcing codes
 * from it would drop every {@code BIG_NUM} and invent errors that were not
 * shown.
 *
 * So the code is reversed out of the text. Each {@code Message} is rendered
 * once with a sentinel argument, which turns its {@code MessageFormat} pattern
 * into a literal skeleton; the skeleton becomes an anchored regex. Letting
 * MessageFormat do the rendering handles its {@code ''} escaping for free -
 * {@code "missing '' at end of..."} renders as {@code "missing ' at end of..."},
 * which is what the error text actually contains.
 *
 * The map is built by reflection at startup, so a message that is reworded or
 * added next year needs no change here.
 */
final class MessageCodes {

    /**
     * Stands in for the message's argument while the skeleton is derived.
     * Wrapped in control characters so it cannot occur in a real message.
     */
    private static final String SENTINEL = "\u0001mjarg\u0001";

    /** `-- line 7 col 9: 99999999999 too big for integer constant` */
    private static final Pattern ERROR_LINE = Pattern.compile("^-- line (\\d+) col (\\d+): (.*)$");

    private final List<Candidate> candidates = new ArrayList<>();
    private final List<String> warnings = new ArrayList<>();

    private static final class Candidate {
        final String code;
        final Pattern pattern;
        final boolean takesArgument;

        Candidate(String code, Pattern pattern, boolean takesArgument) {
            this.code = code;
            this.pattern = pattern;
            this.takesArgument = takesArgument;
        }
    }

    MessageCodes(Reflect reflect) {
        for (Object message : reflect.messageValues()) {
            String code = reflect.messageName(message);
            String skeleton;
            boolean takesArgument;
            try {
                // format() enforces arity - params.length must be 1 when the
                // pattern contains {0} and 0 otherwise, or it throws
                // java.lang.Error. So probing is how the arity is discovered.
                skeleton = reflect.messageFormat(message, SENTINEL);
                takesArgument = true;
            } catch (Throwable withArgument) {
                try {
                    skeleton = reflect.messageFormat(message);
                    takesArgument = false;
                } catch (Throwable withoutArgument) {
                    warnings.add(code + " could not be rendered with either zero or one"
                            + " argument, so its text cannot be recognised: "
                            + Reflect.rootCause(withoutArgument));
                    continue;
                }
            }
            candidates.add(new Candidate(code, toPattern(skeleton), takesArgument));
        }
    }

    /**
     * Turns a rendered skeleton into an anchored pattern.
     *
     * The first sentinel becomes a lazy capture; any further one becomes a
     * back-reference, because a pattern that mentions {@code {0}} twice still
     * takes exactly one argument and must therefore match the same text twice.
     */
    private static Pattern toPattern(String skeleton) {
        StringBuilder regex = new StringBuilder("^");
        int from = 0;
        int occurrence = 0;
        while (true) {
            int at = skeleton.indexOf(SENTINEL, from);
            if (at < 0) {
                regex.append(quote(skeleton.substring(from)));
                break;
            }
            regex.append(quote(skeleton.substring(from, at)));
            regex.append(occurrence == 0 ? "(.+?)" : "\\1");
            occurrence++;
            from = at + SENTINEL.length();
        }
        regex.append('$');
        return Pattern.compile(regex.toString(), Pattern.DOTALL);
    }

    private static String quote(String literal) {
        return literal.isEmpty() ? "" : Pattern.quote(literal);
    }

    /** What one line of {@code Errors.getErrors()} turned out to be. */
    static final class Diagnostic {
        final int line;
        final int col;
        final String message;
        final String code;
        final String argument;

        Diagnostic(int line, int col, String message, String code, String argument) {
            this.line = line;
            this.col = col;
            this.message = message;
            this.code = code;
            this.argument = argument;
        }

        Map<String, Object> toJson() {
            Map<String, Object> json = new LinkedHashMap<>();
            json.put("line", line);
            json.put("col", col);
            json.put("message", message);
            json.put("code", code);
            json.put("argument", argument);
            return json;
        }
    }

    /**
     * Splits one reported error into position, text, code and argument.
     *
     * A line that does not match the compiler's own format is reported with
     * code null at position 1:1 rather than dropped - an error the client
     * cannot classify is still an error the student needs to see.
     */
    Diagnostic parse(String reported) {
        Matcher matcher = ERROR_LINE.matcher(reported);
        if (!matcher.matches()) {
            return new Diagnostic(1, 1, reported.trim(), null, null);
        }
        int line = Integer.parseInt(matcher.group(1));
        int col = Integer.parseInt(matcher.group(2));
        String text = matcher.group(3);

        Candidate best = null;
        String bestArgument = null;
        int bestCaptured = Integer.MAX_VALUE;
        boolean tied = false;

        for (Candidate candidate : candidates) {
            Matcher against = candidate.pattern.matcher(text);
            if (!against.matches()) {
                continue;
            }
            String argument = candidate.takesArgument && against.groupCount() >= 1
                    ? against.group(1)
                    : null;
            int captured = argument == null ? 0 : argument.length();
            if (captured < bestCaptured) {
                best = candidate;
                bestArgument = argument;
                bestCaptured = captured;
                tied = false;
            } else if (captured == bestCaptured && best != null) {
                tied = true;
            }
        }

        if (tied && best != null) {
            // Never observed, and not reachable in practice - identifiers are
            // alphanumeric and messages contain spaces - but a silent pick
            // would be the kind of wrong that never gets noticed.
            warnings.add("ambiguous error text, resolved to " + best.code + ": " + text);
        }
        return best == null
                ? new Diagnostic(line, col, text, null, null)
                : new Diagnostic(line, col, text, best.code, bestArgument);
    }

    /**
     * Fewest captured characters wins, and that rule is load-bearing rather
     * than a convenience: {@code INVALID_FACT} and {@code INVALID_STAT} are
     * literal strings that happen to end in "expected", so
     * {@code TOKEN_EXPECTED}'s {@code ^(.+?) expected$} also matches them -
     * capturing 48 characters against 0. A literal-only pattern captures
     * nothing and therefore always beats a pattern with a placeholder.
     */
    int size() {
        return candidates.size();
    }

    List<String> warnings() {
        return warnings;
    }
}
