package mjlsp.compiler;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The token stream, from a scanner run of its own.
 *
 * A second pass rather than a reading of the trace, because the trace only
 * contains the tokens the *parser* consumed: after a panic-mode recovery it
 * has gaps, and it never contains the tokens a broken lexeme produced. A token
 * view has to show what the scanner saw, which means asking the scanner.
 *
 * Its errors are discarded on purpose - diagnostics come from the parse pass,
 * and reporting the same lexical error twice would be worse than not having
 * this pass at all.
 */
final class Tokens {

    /**
     * A student's scanner that never returns {@code eof} would otherwise hang
     * the request. The largest course fixture is a few thousand tokens.
     *
     * <p>A backstop only: the usual way a scanner fails to reach {@code eof}
     * is by not moving at all - the skeleton's stub returns {@code none} at
     * 1:1 forever - and that is cut off at the first repeat, below. Running to
     * this cap cost 14.4 MB and up to 600 ms per analysis.
     */
    private static final int MAX_TOKENS = 200_000;

    private final Reflect reflect;

    Tokens(Reflect reflect) {
        this.reflect = reflect;
    }

    List<Object> scan(String source) {
        Object scanner = reflect.newScanner(source);
        List<Object> tokens = new ArrayList<>();
        Map<String, Object> previous = null;
        for (int i = 0; i < MAX_TOKENS; i++) {
            Object token = reflect.nextToken(scanner);
            if (token == null) {
                break;
            }
            String kind = reflect.tokenKindName(token);
            Map<String, Object> described = describe(token, kind);
            // Two tokens never share a start, so the same kind at the same
            // position again means the scanner has stopped advancing, and
            // every further call would answer the same.
            if (previous != null && kind.equals(previous.get("kind"))
                    && described.get("line").equals(previous.get("line"))
                    && described.get("col").equals(previous.get("col"))) {
                break;
            }
            tokens.add(described);
            previous = described;
            if ("eof".equals(kind)) {
                break;
            }
        }
        return tokens;
    }

    private Map<String, Object> describe(Object token, String kind) {
        Map<String, Object> json = new LinkedHashMap<>();
        json.put("kind", kind);
        // The label, not the name: Kind.toString() returns "identifier" for
        // `ident`, and the trace's params.expected uses that spelling while
        // its laToken.kind uses the name. Both are reported so neither side
        // has to guess which one it is holding.
        json.put("label", reflect.tokenKindLabel(reflect.tokenKind(token)));
        json.put("line", reflect.tokenLine(token));
        json.put("col", reflect.tokenCol(token));
        // Literally the string "none" for punctuation, and null on a token the
        // scanner rejected. Only ident, number, charConst and keywords carry a
        // real value, so a consumer must switch on kind rather than read this.
        json.put("val", reflect.tokenVal(token));
        json.put("numVal", reflect.tokenNumVal(token));
        return json;
    }
}
