package mjlsp.compiler;

import java.util.IdentityHashMap;
import java.util.Map;

/**
 * Renders a {@code Struct} as the type a student would recognise.
 * Never call {@code Struct.toString()}: it recurses forever on {@code class Node { Node next; }}.
 * Class Structs carry no name, so declared classes are registered first and matched by identity.
 */
final class TypeNames {

    private static final int MAX_DEPTH = 8;

    private final Reflect reflect;
    private final Map<Object, String> namesByStruct = new IdentityHashMap<>();

    TypeNames(Reflect reflect) {
        this.reflect = reflect;
    }

    void register(String name, Object struct) {
        if (struct != null && name != null) {
            namesByStruct.putIfAbsent(struct, name);
        }
    }

    String of(Object struct) {
        return of(struct, 0);
    }

    private String of(Object struct, int depth) {
        if (struct == null) {
            return null;
        }
        if (depth > MAX_DEPTH) {
            return "...";
        }
        String kind = reflect.structKind(struct);
        switch (kind) {
            case "Int":
                return "int";
            case "Char":
                return "char";
            case "None":
                // Tab.noType, which is what a void method's type is.
                return "void";
            case "Arr":
                return of(reflect.structElemType(struct), depth + 1) + "[]";
            case "Class": {
                String name = namesByStruct.get(struct);
                // Unnamed class type: the declaration errored before its Obj was inserted.
                return name != null ? name : "class";
            }
            default:
                return kind;
        }
    }
}
