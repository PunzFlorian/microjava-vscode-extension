package mjlsp.compiler;

import java.util.IdentityHashMap;
import java.util.Map;

/**
 * Renders a {@code Struct} as the type a student would recognise.
 *
 * **Never call {@code Struct.toString()}.** On a self-referential class it does
 * not terminate: its {@code Class} branch prints every field's type, and in
 * {@code class Node { Node next; }} the type of {@code next} is the class
 * itself, so it recurses until {@code StackOverflowError}. That is the
 * canonical linked list, so students write it deliberately. The reference
 * compiler never trips over this itself, because {@code INCOMP_TYPES} does not
 * pass a {@code Struct} to the formatter - it is a landmine only for code that
 * reaches into the symbol table, which is exactly what the adapter does.
 *
 * So types are built here, with a depth cap and without ever touching fields.
 *
 * A {@code Struct} of kind {@code Class} carries no name - the name lives on
 * the {@code Obj} of kind {@code Type} that declared it - so declared classes
 * and singletons are registered first and matched back by identity.
 */
final class TypeNames {

    /** Arrays are the only recursive case, so this is defence, not necessity. */
    private static final int MAX_DEPTH = 8;

    private final Reflect reflect;
    private final Map<Object, String> namesByStruct = new IdentityHashMap<>();

    TypeNames(Reflect reflect) {
        this.reflect = reflect;
    }

    /** Registers a declared class or singleton so its type can be named. */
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
                // An unnamed class type means the declaration errored out
                // before its Obj was inserted. Report the kind, not a guess.
                return name != null ? name : "class";
            }
            default:
                return kind;
        }
    }
}
