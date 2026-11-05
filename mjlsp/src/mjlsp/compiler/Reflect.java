package mjlsp.compiler;

import java.io.Reader;
import java.io.StringReader;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Every assumption the adapter makes about the MicroJava compiler, in one place;
 * no other class calls getField/getMethod. Failures name the broken coupling.
 * See docs/ARCHITECTURE.md "Reflection boundary".
 */
final class Reflect {

    // --- The couplings. Everything the adapter assumes, by name. ------------

    private static final String TRACING_CLASS_LOADER = "ssw.mj.TracingClassLoader";
    private static final String RECORDER = "ssw.mj.Recorder";
    private static final String ERRORS = "ssw.mj.Errors";
    private static final String MESSAGE = "ssw.mj.Errors$Message";
    private static final String PANIC_MODE = "ssw.mj.Errors$PanicMode";
    private static final String SCANNER = "ssw.mj.impl.Scanner";
    private static final String PARSER = "ssw.mj.impl.Parser";
    private static final String TOKEN = "ssw.mj.scanner.Token";
    private static final String OBJ = "ssw.mj.symtab.Obj";
    private static final String STRUCT = "ssw.mj.symtab.Struct";
    private static final String SCOPE = "ssw.mj.symtab.Scope";
    private static final String DECODER = "ssw.mj.codegen.Decoder";

    /** The recorder field the tracing loader injects into the parser. */
    private static final String RECORDER_FIELD = "__recorder__";

    /** The compiler is not shaped as needed; the message names the coupling ("Parser has no field `tab`"). */
    static final class CouplingException extends RuntimeException {
        private static final long serialVersionUID = 1L;

        CouplingException(String message, Throwable cause) {
            super(message, cause);
        }

        CouplingException(String message) {
            super(message, null);
        }
    }

    private final ClassLoader loader;

    private final Class<?> scannerClass;
    private final Class<?> parserClass;
    private final Class<?> messageClass;

    private final Constructor<?> scannerCtor;
    private final Constructor<?> parserCtor;

    private final Method parseMethod;
    private final Method nextMethod;
    private final Method getTraceMethod;
    private final Method getErrorsMethod;
    private final Method numErrorsMethod;
    private final Method localsMethod;
    private final Method labelMethod;
    private final Method formatMethod;
    private final Method messageValuesMethod;
    private final Method kindValuesMethod;
    private final Method toJsonMethod;

    private final Field parserTabField;
    private final Field recorderField;
    private final Field scannerErrorsField;
    private final Field curScopeField;
    private final Field gsonField;

    private final Field objKindField;
    private final Field objNameField;
    private final Field objTypeField;
    private final Field objLocalsField;
    private final Field objNParsField;
    private final Field objValField;
    private final Field objAdrField;
    private final Field objLevelField;

    private final Field structKindField;
    private final Field structElemTypeField;
    private final Field structFieldsField;

    private final Field tokenKindField;
    private final Field tokenLineField;
    private final Field tokenColField;
    private final Field tokenValField;
    private final Field tokenNumValField;

    private final Object gson;

    /**
     * Builds a tracing class loader over the compiler and resolves every coupling
     * eagerly, so a broken one fails at probe time, not mid-analysis.
     */
    Reflect() {
        this.loader = newTracingLoader();

        this.scannerClass = load(SCANNER);
        this.parserClass = load(PARSER);
        this.messageClass = load(MESSAGE);
        Class<?> recorderClass = load(RECORDER);
        Class<?> errorsClass = load(ERRORS);
        Class<?> tokenClass = load(TOKEN);
        Class<?> objClass = load(OBJ);
        Class<?> structClass = load(STRUCT);
        Class<?> scopeClass = load(SCOPE);
        Class<?> tokenKindClass = load(TOKEN + "$Kind");

        this.scannerCtor = constructor(scannerClass, Reader.class);
        this.parserCtor = constructor(parserClass, scannerClass);

        this.parseMethod = method(parserClass, "parse");
        this.nextMethod = method(scannerClass, "next");
        this.getTraceMethod = method(recorderClass, "getTrace");
        this.getErrorsMethod = method(errorsClass, "getErrors");
        this.numErrorsMethod = method(errorsClass, "numErrors");
        this.localsMethod = method(scopeClass, "locals");
        this.labelMethod = method(tokenKindClass, "label");
        this.formatMethod = method(messageClass, "format", Object[].class);
        this.messageValuesMethod = method(messageClass, "values");
        this.kindValuesMethod = method(tokenKindClass, "values");

        this.parserTabField = field(parserClass, "tab");
        this.recorderField = field(parserClass, RECORDER_FIELD);
        this.scannerErrorsField = field(scannerClass, "errors");
        this.gsonField = field(recorderClass, "gson");

        // Tab is reached through the parser, so its type comes from the field.
        this.curScopeField = field(parserTabField.getType(), "curScope");

        this.objKindField = field(objClass, "kind");
        this.objNameField = field(objClass, "name");
        this.objTypeField = field(objClass, "type");
        this.objLocalsField = field(objClass, "locals");
        this.objNParsField = field(objClass, "nPars");
        this.objValField = field(objClass, "val");
        this.objAdrField = field(objClass, "adr");
        this.objLevelField = field(objClass, "level");

        this.structKindField = field(structClass, "kind");
        this.structElemTypeField = field(structClass, "elemType");
        this.structFieldsField = field(structClass, "fields");

        this.tokenKindField = field(tokenClass, "kind");
        this.tokenLineField = field(tokenClass, "line");
        this.tokenColField = field(tokenClass, "col");
        this.tokenValField = field(tokenClass, "val");
        this.tokenNumValField = field(tokenClass, "numVal");

        this.gson = get(gsonField, null);
        this.toJsonMethod = method(gson.getClass(), "toJson", Object.class);
    }

    /**
     * Makes the next tracing loader read {@code Parser.class} from disk again by
     * detaching it from javassist's JVM-wide ClassPool, which otherwise keeps the old,
     * frozen, instrumented parser and ignores the student's rebuild.
     */
    static void forgetInstrumentedParser() {
        try {
            Class<?> poolClass = Class.forName("javassist.ClassPool");
            Object pool = poolClass.getMethod("getDefault").invoke(null);
            Object parser = poolClass.getMethod("getOrNull", String.class).invoke(pool, PARSER);
            if (parser != null) {
                Class.forName("javassist.CtClass").getMethod("detach").invoke(parser);
            }
        } catch (ReflectiveOperationException | LinkageError e) {
            // No javassist: the next Reflect reports it as a coupling failure.
            System.err.println("mjlsp: could not drop the cached parser: " + e);
        }
    }

    // --- Resolution helpers, each naming its own coupling -------------------

    private ClassLoader newTracingLoader() {
        try {
            Class<?> loaderClass = Class.forName(TRACING_CLASS_LOADER);
            Constructor<?> ctor = loaderClass.getConstructor(ClassLoader.class);
            return (ClassLoader) ctor.newInstance(Reflect.class.getClassLoader());
        } catch (ClassNotFoundException e) {
            throw new CouplingException(TRACING_CLASS_LOADER + " is not on the classpath."
                    + " It is the institute's class loader and the only thing that can"
                    + " instrument the parser, so no trace can be produced without it.", e);
        } catch (ReflectiveOperationException e) {
            throw new CouplingException("could not construct " + TRACING_CLASS_LOADER
                    + "(ClassLoader): " + rootCause(e), e);
        }
    }

    private Class<?> load(String name) {
        try {
            return loader.loadClass(name);
        } catch (ClassNotFoundException e) {
            // A renamed parser field surfaces here too, as "no such field: t" in the cause chain.
            throw new CouplingException("could not load " + name + ": " + rootCause(e), e);
        } catch (LinkageError e) {
            throw new CouplingException("could not link " + name + ": " + e, e);
        }
    }

    private Constructor<?> constructor(Class<?> owner, Class<?>... params) {
        try {
            return owner.getConstructor(params);
        } catch (NoSuchMethodException e) {
            throw new CouplingException(owner.getName() + " has no public constructor taking "
                    + describe(params) + ". The adapter builds the pipeline itself, because"
                    + " ssw.mj.Compiler exposes only main(String[]).", e);
        }
    }

    private Method method(Class<?> owner, String name, Class<?>... params) {
        try {
            return owner.getMethod(name, params);
        } catch (NoSuchMethodException e) {
            throw new CouplingException(owner.getName() + " has no public method " + name
                    + "(" + describe(params) + "), which the adapter calls directly.", e);
        }
    }

    private Field field(Class<?> owner, String name) {
        try {
            return owner.getField(name);
        } catch (NoSuchFieldException e) {
            String extra = RECORDER_FIELD.equals(name)
                    ? " That field is injected by " + TRACING_CLASS_LOADER + ", so its absence"
                            + " means the parser was loaded without instrumentation - check that"
                            + " the class really is called " + PARSER + "."
                    : "";
            throw new CouplingException(owner.getName() + " has no public field " + name
                    + ", which the adapter reads directly." + extra, e);
        }
    }

    private static String describe(Class<?>[] params) {
        if (params.length == 0) {
            return "no arguments";
        }
        StringBuilder sb = new StringBuilder();
        for (Class<?> param : params) {
            if (sb.length() > 0) {
                sb.append(", ");
            }
            sb.append(param.getSimpleName());
        }
        return sb.toString();
    }

    /** {@code Throwable.toString()}, but through {@link #messageOf}: toString() calls the student's getMessage(). */
    static String rootCause(Throwable t) {
        Throwable cause = rootCauseOf(t);
        String message = messageOf(cause);
        return message == null ? cause.getClass().getName() : cause.getClass().getName() + ": " + message;
    }

    /**
     * The innermost cause, or {@code t} itself. Guards with a visited set because
     * a student's compiler can build a cause cycle (a.initCause(b); b.initCause(a)).
     * The set is by identity: equals/hashCode are the student's, and a value-based
     * equals would stop the walk at the first look-alike, a throwing hashCode end it.
     */
    static Throwable rootCauseOf(Throwable t) {
        Set<Throwable> seen = Collections.newSetFromMap(new IdentityHashMap<>());
        Throwable cause = t;
        try {
            while (seen.add(cause) && cause.getCause() != null) {
                cause = cause.getCause();
            }
        } catch (Throwable e) {
            // getCause() is the student's too; the deepest cause reached stands.
        }
        return cause;
    }

    /** Messages are a line or two; one a student builds from the whole input can run to megabytes. */
    static final int MAX_MESSAGE = 2000;

    /**
     * {@code t.getMessage()}, safe on a student's throwable: it may be overridden to
     * throw, or return far more than a hover can show, so it is cut and says so.
     */
    static String messageOf(Throwable t) {
        String message;
        try {
            message = t.getMessage();
        } catch (Throwable e) {
            return "<getMessage() threw " + e.getClass().getName() + ">";
        }
        if (message == null || message.length() <= MAX_MESSAGE) {
            return message;
        }
        return message.substring(0, MAX_MESSAGE) + "... (cut, " + message.length() + " chars in all)";
    }

    /**
     * Whether the parser stopped via {@code Errors.PanicMode}, the handout's error
     * path before error recovery; not a crash. Matched by name (student's loader).
     */
    static boolean isPanicMode(Throwable t) {
        return PANIC_MODE.equals(rootCauseOf(t).getClass().getName());
    }

    // --- Driving the compiler ----------------------------------------------

    /** A scanner over the buffer's text, not over a file on disk. */
    Object newScanner(String source) {
        return construct(scannerCtor, new StringReader(source));
    }

    Object newParser(Object scanner) {
        return construct(parserCtor, scanner);
    }

    void parse(Object parser) {
        invoke(parseMethod, parser);
    }

    /**
     * The code generator's {@code pc} and {@code mainpc}. Resolved per call, unlike
     * the rest, so a missing public {@code pc} fails only the {@code code} check.
     */
    int[] codeCounters(Object parser) {
        Object code = get(field(parser.getClass(), "code"), parser);
        if (code == null) {
            throw new CouplingException("the parser's code field is null after parsing", null);
        }
        Class<?> codeClass = code.getClass();
        return new int[] {
                (Integer) get(field(codeClass, "pc"), code),
                (Integer) get(field(codeClass, "mainpc"), code),
        };
    }

    /**
     * The handout's {@code Decoder} listing of the generated code, one "adr: instruction" per
     * line. Resolved per call like {@link #codeCounters}: a missing Decoder fails only `code`.
     */
    String decode(Object parser) {
        Object code = get(field(parser.getClass(), "code"), parser);
        if (code == null) {
            throw new CouplingException("the parser's code field is null after parsing", null);
        }
        Class<?> decoderClass = load(DECODER);
        Object decoder = construct(constructor(decoderClass));
        return (String) invoke(method(decoderClass, "decode", code.getClass()), decoder, code);
    }

    Object nextToken(Object scanner) {
        return invoke(nextMethod, scanner);
    }

    // --- Errors ------------------------------------------------------------

    /** The Errors instance the scanner and the parser both report into. */
    Object errorsOf(Object scanner) {
        return get(scannerErrorsField, scanner);
    }

    @SuppressWarnings("unchecked")
    List<String> errorMessages(Object errors) {
        // Pre-formatted strings only; the Message enum is not kept (hence MessageCodes).
        return (List<String>) invoke(getErrorsMethod, errors);
    }

    int errorCount(Object errors) {
        return (Integer) invoke(numErrorsMethod, errors);
    }

    // --- The trace ---------------------------------------------------------

    Object recorder() {
        return get(recorderField, null); // public static, injected
    }

    List<?> trace(Object recorder) {
        return (List<?>) invoke(getTraceMethod, recorder);
    }

    /**
     * Serialises the trace with the compiler jar's Gson, never re-marshalled. Its
     * dropped transient {@code parent} link is rebuilt from {@code in}.
     */
    String traceJson(Object trace) {
        return (String) invoke(toJsonMethod, gson, trace);
    }

    // --- The symbol table --------------------------------------------------

    Object tabOf(Object parser) {
        return get(parserTabField, parser);
    }

    /** The scope left after {@code parse()} (the universe); the whole tree is still reachable from it. */
    Object curScope(Object tab) {
        return get(curScopeField, tab);
    }

    @SuppressWarnings("unchecked")
    Map<String, Object> scopeLocals(Object scope) {
        return (Map<String, Object>) invoke(localsMethod, scope);
    }

    String objKind(Object obj) {
        return enumName(get(objKindField, obj));
    }

    String objName(Object obj) {
        return (String) get(objNameField, obj);
    }

    Object objType(Object obj) {
        return get(objTypeField, obj);
    }

    @SuppressWarnings("unchecked")
    Map<String, Object> objLocals(Object obj) {
        return (Map<String, Object>) get(objLocalsField, obj);
    }

    int objNPars(Object obj) {
        return (Integer) get(objNParsField, obj);
    }

    int objVal(Object obj) {
        return (Integer) get(objValField, obj);
    }

    int objAdr(Object obj) {
        return (Integer) get(objAdrField, obj);
    }

    int objLevel(Object obj) {
        return (Integer) get(objLevelField, obj);
    }

    String structKind(Object struct) {
        return enumName(get(structKindField, struct));
    }

    Object structElemType(Object struct) {
        return get(structElemTypeField, struct);
    }

    @SuppressWarnings("unchecked")
    Map<String, Object> structFields(Object struct) {
        return (Map<String, Object>) get(structFieldsField, struct);
    }

    // --- Tokens ------------------------------------------------------------

    Object tokenKind(Object token) {
        return get(tokenKindField, token);
    }

    /** The enum constant's name - `ident`, `lbrace`, `eof`. */
    String tokenKindName(Object token) {
        return enumName(tokenKind(token));
    }

    /** The kind's label (Kind.toString(), e.g. "identifier"), not its name. */
    String tokenKindLabel(Object kind) {
        return (String) invoke(labelMethod, kind);
    }

    int tokenLine(Object token) {
        return (Integer) get(tokenLineField, token);
    }

    int tokenCol(Object token) {
        return (Integer) get(tokenColField, token);
    }

    /** Null on a token the scanner rejected; literally "none" for punctuation. */
    String tokenVal(Object token) {
        return (String) get(tokenValField, token);
    }

    /** Every token kind the scanner can produce (TOKEN_EXPECTED carries a kind's label). */
    Object[] tokenKindValues() {
        return (Object[]) invoke(kindValuesMethod, null);
    }

    int tokenNumVal(Object token) {
        return (Integer) get(tokenNumValField, token);
    }

    // --- Error messages ----------------------------------------------------

    Object[] messageValues() {
        return (Object[]) invoke(messageValuesMethod, null);
    }

    String messageName(Object message) {
        return enumName(message);
    }

    /** Renders one message; the arity Error is propagated because MessageCodes probes arity with it. */
    String messageFormat(Object message, Object... params) throws Throwable {
        try {
            return (String) formatMethod.invoke(message, (Object) params);
        } catch (InvocationTargetException e) {
            throw e.getCause() == null ? e : e.getCause();
        } catch (IllegalAccessException e) {
            throw new CouplingException("cannot call " + MESSAGE + ".format: " + e, e);
        }
    }

    // --- Plumbing ----------------------------------------------------------

    private static String enumName(Object enumConstant) {
        // name(), not toString(): Token.Kind.toString() returns its label.
        return enumConstant == null ? null : ((Enum<?>) enumConstant).name();
    }

    private Object construct(Constructor<?> ctor, Object... args) {
        try {
            return ctor.newInstance(args);
        } catch (InvocationTargetException e) {
            throw asRuntime(e.getCause(), "constructing " + ctor.getDeclaringClass().getName());
        } catch (ReflectiveOperationException e) {
            throw new CouplingException("cannot construct "
                    + ctor.getDeclaringClass().getName() + ": " + e, e);
        }
    }

    private Object invoke(Method target, Object receiver, Object... args) {
        try {
            return target.invoke(receiver, args);
        } catch (InvocationTargetException e) {
            throw asRuntime(e.getCause(), "calling " + target.getName());
        } catch (IllegalAccessException e) {
            throw new CouplingException("cannot call " + target.getName() + ": " + e, e);
        }
    }

    private Object get(Field target, Object receiver) {
        try {
            return target.get(receiver);
        } catch (IllegalAccessException e) {
            throw new CouplingException("cannot read " + target.getName() + ": " + e, e);
        }
    }

    /**
     * Rethrows what the compiler threw, unwrapped from InvocationTargetException, so the
     * cause can be reported as a diagnostic. Errors pass through (e.g. StackOverflowError).
     */
    private static RuntimeException asRuntime(Throwable cause, String what) {
        if (cause instanceof RuntimeException runtime) {
            return runtime;
        }
        if (cause instanceof Error error) {
            throw error;
        }
        return new CouplingException("the compiler threw while " + what + ": " + cause, cause);
    }
}
