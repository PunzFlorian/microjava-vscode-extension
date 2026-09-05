package mjlsp.compiler;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Turns the compiler's symbol table into JSON.
 *
 * The whole tree is still reachable after {@code parse()} even though the
 * program scope is closed: {@code Tab.closeScope()} only walks
 * {@code curScope = curScope.outer()} and discards nothing, and each
 * declaration rule copies its scope's map out as it finishes -
 * {@code progObj.locals}, {@code clazz.type.fields},
 * {@code singleton.type.fields}, {@code curMethod.locals}. So the walk starts
 * at the universe, finds the one {@code Obj} of kind {@code Prog}, and
 * descends through {@code Obj.locals} and {@code Struct.fields}.
 *
 * What is deliberately *not* here: source positions. An {@code Obj} carries
 * none, and inventing one would be worse than omitting it. Positions come from
 * joining this against the recorder trace, which happens on the client side.
 */
final class Symtab {

    /**
     * Inserted by {@code Program()} as an {@code Obj.Kind.Meth} with no ident
     * token and therefore no position. It is not a symbol a student wrote, so
     * it must not reach an outline, a completion list or a symbol count.
     */
    private static final String SYNTHETIC_INITIALISER = "<clinit>";

    private final Reflect reflect;
    private final TypeNames types;

    Symtab(Reflect reflect) {
        this.reflect = reflect;
        this.types = new TypeNames(reflect);
    }

    Map<String, Object> collect(Object parser) {
        Object tab = reflect.tabOf(parser);
        Object universe = reflect.curScope(tab);
        Map<String, Object> universeLocals = reflect.scopeLocals(universe);

        Object programObj = null;
        List<String> predeclared = new ArrayList<>();
        for (Map.Entry<String, Object> entry : universeLocals.entrySet()) {
            if ("Prog".equals(reflect.objKind(entry.getValue()))) {
                programObj = entry.getValue();
            } else {
                // int, char, null, chr, ord, len - the compiler's own, not the
                // student's, so they are named but not described.
                predeclared.add(entry.getKey());
            }
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("predeclared", predeclared);
        if (programObj == null) {
            // The parse failed before `program <ident>` was accepted. Nothing
            // was inserted, and that is a fact about the file, not an error.
            result.put("program", null);
            return result;
        }

        // Register every declared class and singleton before naming any type,
        // so that a field of class type resolves to the class's name even when
        // it is declared after the field that uses it.
        Map<String, Object> globals = reflect.objLocals(programObj);
        if (globals != null) {
            for (Map.Entry<String, Object> entry : globals.entrySet()) {
                Object obj = entry.getValue();
                if ("Type".equals(reflect.objKind(obj))) {
                    types.register(reflect.objName(obj), reflect.objType(obj));
                }
            }
        }

        result.put("program", describe(programObj, false));
        return result;
    }

    private Map<String, Object> describe(Object obj, boolean isParameter) {
        String kind = reflect.objKind(obj);
        Map<String, Object> json = new LinkedHashMap<>();
        json.put("name", reflect.objName(obj));
        json.put("kind", kind);
        json.put("type", types.of(reflect.objType(obj)));
        json.put("level", reflect.objLevel(obj));

        switch (kind) {
            case "Con":
                // The constant's value, which is the only place it exists.
                json.put("value", reflect.objVal(obj));
                break;
            case "Var":
                json.put("adr", reflect.objAdr(obj));
                if (isParameter) {
                    json.put("parameter", true);
                }
                break;
            case "Meth":
                json.put("parameterCount", reflect.objNPars(obj));
                json.put("members", methodMembers(obj));
                break;
            case "Type":
                json.put("members", fields(reflect.objType(obj)));
                break;
            case "Prog":
                json.put("members", members(reflect.objLocals(obj)));
                break;
            default:
                break;
        }
        return json;
    }

    /**
     * A method's parameters and locals, in source order, with the parameters
     * marked.
     *
     * MicroJava has no block-level scope - a method's locals sit between its
     * parameter list and its block - so one map holds both, parameters first,
     * and {@code nPars} is where one ends and the other begins. The map is a
     * {@code LinkedHashMap} behind an unmodifiable view, so the order is the
     * source order.
     */
    private List<Object> methodMembers(Object methodObj) {
        Map<String, Object> locals = reflect.objLocals(methodObj);
        if (locals == null) {
            return List.of();
        }
        int parameterCount = reflect.objNPars(methodObj);
        List<Object> members = new ArrayList<>(locals.size());
        int index = 0;
        for (Object local : locals.values()) {
            members.add(describe(local, index < parameterCount));
            index++;
        }
        return members;
    }

    private List<Object> fields(Object struct) {
        if (struct == null) {
            return List.of();
        }
        return members(reflect.structFields(struct));
    }

    private List<Object> members(Map<String, Object> byName) {
        if (byName == null) {
            return List.of();
        }
        List<Object> members = new ArrayList<>(byName.size());
        for (Map.Entry<String, Object> entry : byName.entrySet()) {
            if (SYNTHETIC_INITIALISER.equals(entry.getKey())) {
                continue;
            }
            members.add(describe(entry.getValue(), false));
        }
        return members;
    }
}
