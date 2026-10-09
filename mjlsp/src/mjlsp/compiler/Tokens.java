package mjlsp.compiler;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The token stream, from a scanner run of its own: the trace has gaps after
 * panic-mode recovery. Its errors are discarded; diagnostics come from the parse pass.
 */
final class Tokens {

    /** Backstop against a scanner that never returns eof; the usual stuck scanner is caught by the repeat check below. */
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
            // Same kind at the same position again: the scanner stopped advancing.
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
        // The label ("identifier"), which the trace's params.expected uses; laToken.kind uses the name.
        json.put("label", reflect.tokenKindLabel(reflect.tokenKind(token)));
        json.put("line", reflect.tokenLine(token));
        json.put("col", reflect.tokenCol(token));
        // "none" for punctuation, null on a rejected token; switch on kind, don't read this.
        json.put("val", reflect.tokenVal(token));
        json.put("numVal", reflect.tokenNumVal(token));
        return json;
    }
}
