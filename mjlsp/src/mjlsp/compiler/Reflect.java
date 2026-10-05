package mjlsp.compiler;

import java.io.Reader;
import java.io.StringReader;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Every assumption the adapter makes about the MicroJava compiler, in one
 * place, with one failure mode.
 *
 * No other class in the adapter calls {@code getField} or {@code getMethod}.
 * That is the point: the reflection surface is wide - a dozen class names,
 * field names and method names, several of them on code that students write
 * themselves - so it is kept where it can be read in one sitting and where a
 * failure says which coupling broke.
 *
 * Why reflection at all: {@code TracingClassLoader.loadClass} intercepts every
 * name beginning with {@code ssw} and defines it itself rather than delegating
 * to its parent, so the compiler's classes land in a namespace that is not
 * assignment-compatible with the adapter's own. Casting one of them throws
 * {@code ClassCastException} even though the names match, so everything stays
 * {@code Object} and {@code Method}. A consequence worth having: the adapter
 * compiles against a bare JDK and can therefore ship inside the .vsix.
 *
 * One instance holds one loader and is reused across requests. That is safe -
 * {@code Recorder.reset()} is injected into {@code parse()} and the parser's
 * static fields are constants - and it is the cheaper choice, because a fresh
 * loader defines a new {@code Parser} class every time and leaks classes. The
 * loader is replaced only to pick up a recompile, via {@link Pipeline#recycle}.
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

    /** The recorder field the tracing loader injects into the parser. */
    private static final String RECORDER_FIELD = "__recorder__";

    /**
     * Thrown when the compiler is not shaped the way the adapter needs.
     *
     * Always names the coupling, because that is the actionable part: a
     * student who renamed a field can act on "Parser has no field `tab`" and
     * cannot act on "NoSuchFieldException".
     */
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
     * Builds a tracing class loader over the compiler on the classpath and
     * resolves everything the adapter will need.
     *
     * Resolving eagerly is deliberate: a coupling that is going to fail should
     * fail while the adapter is describing itself, not halfway through a
     * student's first analysis.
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
     * Makes the next tracing loader read {@code Parser.class} from disk again.
     *
     * {@code TracingClassLoader} takes its bytecode from javassist's
     * {@code ClassPool.getDefault()}, a JVM-wide singleton that caches one
     * {@code CtClass} per name. Classes it merely passes through are re-read
     * on every {@code toBytecode()}, but the parser is the one class it
     * modifies, and a modified, frozen {@code CtClass} keeps its in-memory
     * bytecode. So without this a new loader after a rebuild would define the
     * <em>old</em> parser, instrumented, and the student's edit would be
     * ignored until the process restarted. Detaching drops the cached entry.
     *
     * Reflective for the same reason as everything else here: javassist comes
     * with the compiler, not with the adapter.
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
            // No javassist means no tracing loader either, and constructing
            // the next Reflect says so with a coupling message.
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
            // The loader wraps javassist's complaints in ClassNotFoundException,
            // so this is also where a renamed parser field surfaces - as
            // "[source error] no such field: t" further down the cause chain.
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

    static String rootCause(Throwable t) {
        return rootCauseOf(t).toString();
    }

    /**
     * The innermost cause, or {@code t} itself.
     *
     * <p>The guard is a <em>set</em> of throwables already walked, not a
     * comparison against the previous one. {@code initCause} refuses to make a
     * throwable its own cause, so self-reference cannot occur - but nothing
     * stops {@code a.initCause(b); b.initCause(a)}, and a student's compiler is
     * exactly the place where that gets written by accident. Walking that with
     * a one-step guard never terminates, and it would hang the adapter thread
     * rather than report the crash it was called to describe.
     *
     * <p>Shared with {@link Crash}, which needs the throwable for its stack
     * while everything here needs the text.
     */
    static Throwable rootCauseOf(Throwable t) {
        Set<Throwable> seen = new HashSet<>();
        Throwable cause = t;
        while (seen.add(cause) && cause.getCause() != null) {
            cause = cause.getCause();
        }
        return cause;
    }

    /**
     * Whether the parser stopped by panicking, the handout's own error path.
     *
     * <p>Until the error-recovery exercise, the skeleton's {@code
     * Parser.error()} records the error and then throws {@code
     * Errors.PanicMode} to abandon the parse. That is the parser working as
     * designed, not crashing: the error it stopped on is already in {@code
     * Errors}. Matched by name, because the class lives in the student's
     * loader, not this one.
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
     * The code generator's {@code pc} and {@code mainpc}, after a parse.
     *
     * <p>Resolved per call rather than in the constructor, like nothing else
     * here, because only the {@code code} behaviour check reads them: a
     * student whose {@code Code} has no public {@code pc} should fail that one
     * check, not lose every analysis. The handout's stub leaves them at 0 and
     * -1; a code generator that ran over a program with a {@code main} moves
     * both.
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
        // Pre-formatted strings only: "-- line {l} col {c}: " + msg.format(...).
        // The Message enum is not retained, which is why MessageCodes exists.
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
     * Serialises the trace with the Gson instance inside the compiler jar.
     *
     * The adapter never re-marshals this. Gson is what the institute's own
     * Visualizer uses, the entries' shape is Gson's to define, and the
     * transient {@code parent} link it drops is precisely the one that must
     * not survive - the tree is rebuilt from {@code in} instead.
     */
    String traceJson(Object trace) {
        return (String) invoke(toJsonMethod, gson, trace);
    }

    // --- The symbol table --------------------------------------------------

    Object tabOf(Object parser) {
        return get(parserTabField, parser);
    }

    /**
     * The scope the table is left in after {@code parse()}.
     *
     * That is the universe, because the program scope is closed on the way
     * out - but nothing is discarded: {@code closeScope()} only walks
     * {@code curScope = curScope.outer()}, and each declaration rule copies
     * its scope's map out first. So the whole tree is still reachable.
     */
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

    /**
     * The kind's human label, which is *not* its name: `Kind.toString()`
     * returns the label, so `ident` prints as "identifier". Both are reported,
     * because the trace's `params.expected` carries the label while its
     * `laToken.kind` carries the name.
     */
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

    /**
     * Every token kind the scanner can produce.
     *
     * Needed to sweep the error-message reverse map, because
     * {@code TOKEN_EXPECTED} carries a kind's *label* - and it is also the
     * legend a token view would need.
     */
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

    /**
     * Renders one message, propagating the arity check rather than hiding it.
     *
     * {@code Message.format} throws {@code java.lang.Error} when the argument
     * count does not match ({@code params.length != (pattern.contains("{0}")
     * ? 1 : 0)}), and MessageCodes uses that to discover which messages take an
     * argument. So the throw is information, not a fault.
     */
    String messageFormat(Object message, Object... params) throws Throwable {
        try {
            return (String) formatMethod.invoke(message, (Object) params);
        } catch (InvocationTargetException e) {
            throw e.getCause() == null ? e : e.getCause();
        } catch (IllegalAccessException e) {
            throw new CouplingException("cannot call " + MESSAGE + ".format: " + e, e);
        }
    }

    Class<?> messageClass() {
        return messageClass;
    }

    // --- Plumbing ----------------------------------------------------------

    private static String enumName(Object enumConstant) {
        // Enum.name() rather than toString(): Token.Kind overrides toString()
        // to return its label, and the two are not interchangeable.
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
     * Rethrows what the compiler threw, unwrapped.
     *
     * A student's compiler throwing is a normal outcome, not an adapter bug,
     * and the caller reports it as a diagnostic - so the cause has to survive
     * rather than being buried under an InvocationTargetException. Errors are
     * passed through for the same reason the dispatch loop catches Throwable:
     * Struct.toString() raises StackOverflowError on a self-referential class.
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
