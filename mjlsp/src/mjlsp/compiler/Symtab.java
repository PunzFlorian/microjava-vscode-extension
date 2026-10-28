package mjlsp.compiler;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Turns the compiler's symbol table into JSON, walking from the universe's Prog
 * Obj through Obj.locals and Struct.fields (still populated after parse()).
 * No positions: those come from the client-side join with the trace.
 */
final class Symtab {

    /** Compiler-inserted {@code Meth} with no position; never shown to the student. */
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
                // int, char, null, chr, ord, len: named but not described.
                predeclared.add(entry.getKey());
            }
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("predeclared", predeclared);
        if (programObj == null) {
            // Parse failed before `program <ident>`: nothing inserted, not an error.
            result.put("program", null);
            return result;
        }

        // Register classes first so a field can name a class declared after it.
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
                json.put("value", reflect.objVal(obj));
                break;
            case "Var":
                json.put("adr", reflect.objAdr(obj));
                if (isParameter) {
                    json.put("parameter", true);
                }
                Object varType = reflect.objType(obj);
                if (types.isUnnamedClass(varType)) {
                    json.put("members", fields(varType));
                }
                break;
            case "Meth":
                json.put("adr", reflect.objAdr(obj));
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
     * A method's parameters then locals, in source order (one map; {@code nPars}
     * marks the boundary), with the parameters marked.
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
