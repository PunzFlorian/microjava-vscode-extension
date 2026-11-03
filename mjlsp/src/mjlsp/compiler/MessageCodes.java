package mjlsp.compiler;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Recovers the {@code Errors.Message} enum name from an error's formatted text,
 * since {@code Errors} keeps only formatted strings. See PROTOCOL.md "Error codes".
 */
final class MessageCodes {

    /** Placeholder argument for deriving a skeleton; control chars so it never occurs in real text. */
    private static final String SENTINEL = "\u0001mjarg\u0001";

    /** `-- line 7 col 9: 99999999999 too big for integer constant` */
    private static final Pattern ERROR_LINE = Pattern.compile("^-- line (\\d+) col (\\d+): (.*)$");

    private final List<Candidate> candidates = new ArrayList<>();
    /** From building the map: true of every answer. */
    private final List<String> warnings = new ArrayList<>();
    /** From parsing error lines since the last {@link #takeWarnings}: true of one answer only. */
    private final List<String> parseWarnings = new ArrayList<>();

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
                // format() throws on wrong arity, so probing discovers it.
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

    /** Skeleton to anchored regex: first sentinel a lazy capture, later ones a back-reference to it. */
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

    /** Splits one reported error into position, text, code and argument; unparseable lines go to 1:1, code null. */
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
            // Fewest captured chars wins: TOKEN_EXPECTED's "^(.+?) expected$" also matches literal messages.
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
            // Not reachable in practice, but a silent pick would go unnoticed.
            parseWarnings.add("ambiguous error text, resolved to " + best.code + ": " + text);
        }
        return best == null
                ? new Diagnostic(line, col, text, null, null)
                : new Diagnostic(line, col, text, best.code, bestArgument);
    }

    int size() {
        return candidates.size();
    }

    List<String> warnings() {
        return warnings;
    }

    /** The map's warnings, then the ones parsed since the last call, which it forgets. */
    List<String> takeWarnings() {
        List<String> all = new ArrayList<>(warnings);
        all.addAll(parseWarnings);
        parseWarnings.clear();
        return all;
    }
}
