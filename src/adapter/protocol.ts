/**
 * The wire contract between the extension and the `mjlsp` Java adapter.
 *
 * Deliberately transport-agnostic: no `vscode` import, and no LSP vocabulary.
 * Positions are `{ line, col }` as the MicroJava compiler reports them
 * (1-based, and `col` counts characters), never LSP `Range`s; sources are
 * plain paths, never URIs. Translating to LSP is the language server's job, so
 * that a stdio server, and later an MCP skin, can sit on the same core.
 *
 * The Java mirror of this file is mjlsp/PROTOCOL.md.
 */

/**
 * Bumped whenever the wire format changes incompatibly.
 *
 * 2: `classes` narrowed to the four classes a student writes, and the
 * institute's template classes moved to `infrastructure`, which is looked for
 * across the whole classpath rather than in the primary entry. A stale adapter
 * would answer the old shape, and the new client would read the absent
 * `infrastructure` as "the template is missing" and rule the compiler out with
 * a wrong reason - so the mismatch has to be refused rather than tolerated.
 *
 * 3: a parser that throws is answered rather than rejected. A stale adapter
 * still turns it into a `-32803`, which this client survives - it shows the
 * failure in the status bar as before - so the shape is not *misread* the way
 * version 2's was. It is bumped anyway, because the one case the change exists
 * for is a student actively debugging a compiler that crashes, and degrading
 * silently in exactly that case is worse than refusing and saying
 * `npm run build:java`.
 *
 * 4: a parser that throws `Errors.PanicMode` is answered with `panicked`
 * rather than `crash`, and a deep probe answers `behaviour`. A stale adapter
 * would report every syntax error of a student without error recovery as a
 * compiler crash, and would leave every stub-holding student at the `code`
 * row, so it is refused.
 */
export const PROTOCOL_VERSION = 4;

/** Requests the adapter answers. */
export const AdapterMethod = {
    probe: 'mj/probe',
    analyze: 'mj/analyze',
    recycle: 'mj/recycle',
    shutdown: 'mj/shutdown',
} as const;

/** Notifications the adapter sends, unprompted. */
export const AdapterNotification = {
    log: 'mj/log',
    status: 'mj/status',
} as const;

export interface LogNotification {
    level: 'info' | 'warn' | 'error';
    message: string;
}

/**
 * A soft deadline has passed and the adapter is saying so.
 *
 * The task is still running when this arrives and the adapter cannot stop it -
 * Java offers no way to abort a thread that is not cooperating. Ending it is
 * the client's job, which is the only reason this notification exists.
 */
export const DEADLINE_EXCEEDED = 'deadline-exceeded';

export interface StatusNotification {
    /** `deadline-exceeded` is the only state the adapter sends today. */
    state: string;
    detail?: string;
    /** The request that outstayed its deadline. */
    method?: string;
    elapsedMs?: number;
    deadlineMs?: number;
}

/**
 * How the configured compiler is laid out.
 *
 * `unset` means no `--compiler` was passed; `unreadable` means the path is a
 * file that is not a readable jar.
 */
export type CompilerKind = 'jar' | 'directory' | 'missing' | 'unset' | 'unreadable';

export interface ProbeResult {
    adapter: { version: string; protocol: number };
    java: { version: string; vendor: string };
    /**
     * `path` and `kind` describe the *primary* entry - the student's own
     * compiler - because that is what decides which milestone they are at.
     * `entries` is the whole classpath the adapter ran with.
     */
    compiler: { path: string | null; kind: CompilerKind; present: boolean; entries?: string[] };
    /**
     * The four classes the student writes -> present in the **primary entry**.
     *
     * `ssw.mj.impl.{Scanner,Parser,Tab,Code}`, and nothing else: these decide
     * the milestone, so they are counted only where the student's own build
     * output is. An absent one is not a defect.
     */
    classes: Record<string, boolean>;
    /**
     * The institute's template classes -> present **anywhere** on the
     * classpath.
     *
     * Not milestone-scoped: whether the template lands in a student's
     * `target/classes` or stays a dependency is not the extension's business,
     * and the reference jar behind them supplies it either way. Missing from
     * the whole classpath is a real defect.
     */
    infrastructure: Record<string, boolean>;
    /** `javassist`, `gson` -> present anywhere on the compiler's classpath. */
    libraries: Record<string, boolean>;
    /**
     * Null until the adapter can load and run a parse.
     *
     * Both checks are needed and they fail differently: a renamed `t`/`la`
     * field makes the parser fail to load at all, while a lower-case rule
     * method loads cleanly and produces an empty trace - silently.
     */
    tracing: {
        parserLoads: boolean | null;
        traceNonEmpty: boolean | null;
        /** Present after a deep probe. */
        traceEntries?: number;
        /** Why a check failed, when one did. */
        detail?: string;
    };
    /**
     * What the student's compiler can *do*, one check per exercise - null on a
     * shallow probe, since every check runs it.
     *
     * Presence alone says nothing on the course handout, which ships all four
     * `ssw.mj.impl` classes as compilable stubs. Each check runs the compiler
     * over a fixture of the adapter's own; `details` says why each failing one
     * failed. `recovery` is a flag, not a milestone.
     */
    behaviour?: BehaviourChecks | null;
    warnings: string[];
}

export interface BehaviourChecks {
    /** Scans a known-good program to `eof`, with no `none` token. */
    scanner: boolean;
    /** Parses it with no error, no throw, and a trace. */
    parser: boolean;
    /** Reports both of two syntax errors - the error-recovery exercise. */
    recovery: boolean;
    /** Puts its declarations in the symbol table and reports an undeclared name. */
    tab: boolean;
    /** Generates code for it: `Code.pc` and `Code.mainpc` moved. */
    code: boolean;
    /** Why each failing check failed, keyed by check. */
    details: Partial<Record<'scanner' | 'parser' | 'recovery' | 'tab' | 'code', string>>;
}

/**
 * One compiler, as the JVM has to see it: classpath entries joined with the
 * platform's path delimiter, the student's own first.
 *
 * A student's compiler is a directory of loose `.class` files holding their
 * `ssw.mj.impl.*` and nothing else - javassist, gson and the institute's
 * template are dependencies, not build output - so it only runs when the
 * reference jar is behind it on the classpath. Measured in the M0 self-test:
 * `TracingClassLoader` honours that order, and a parser loaded from a
 * directory is still instrumented.
 *
 * It stays a single string because that is what identifies a JVM: the
 * supervisor keys one process per compiler, and two different entry lists must
 * be two different processes. Use the helpers rather than splitting by hand.
 */
export type CompilerClasspath = string;

/** The delimiter `java -cp` uses, which is what this string is destined for. */
const ENTRY_DELIMITER = process.platform === 'win32' ? ';' : ':';

/** Joins entries, primary first, dropping empty ones. */
export function joinEntries(entries: readonly string[]): CompilerClasspath {
    return entries.filter(entry => entry.length > 0).join(ENTRY_DELIMITER);
}

/** The entries of a classpath, primary first. */
export function splitEntries(classpath: CompilerClasspath): string[] {
    return classpath.split(ENTRY_DELIMITER).filter(entry => entry.length > 0);
}

/**
 * The entry the student pointed at - the one whose capabilities are theirs.
 *
 * Everything user-facing names this rather than the whole classpath: the
 * reference jar behind it is plumbing, and a status bar reading
 * `/home/me/mj/target/classes:/opt/MicroJava.jar` teaches nobody anything.
 */
export function primaryOf(classpath: CompilerClasspath): string {
    return splitEntries(classpath)[0] ?? classpath;
}

/** One error, as the compiler reported it. */
export interface CompilerDiagnostic {
    /** 1-based, as the compiler counts. */
    line: number;
    col: number;
    /** The formatted text, exactly as the compiler produced it. */
    message: string;
    /**
     * The `Errors.Message` enum name, recovered from the text.
     *
     * Null when no message pattern matched - the error is still real and must
     * still be shown; only its classification is missing.
     */
    code: string | null;
    /** The one argument the message interpolated, when it takes one. */
    argument: string | null;
}

export interface TokenInfo {
    /** The enum constant's name: `ident`, `lbrace`, `eof`. */
    kind: string;
    /** The kind's label: `ident` labels as "identifier". Not the same string. */
    label: string;
    line: number;
    col: number;
    /**
     * Literally `"none"` for punctuation, and null on a token the scanner
     * rejected. Switch on `kind`; do not read this to decide what a token is.
     */
    val: string | null;
    numVal: number;
}

export type SymbolKind = 'Con' | 'Var' | 'Type' | 'Meth' | 'Prog';

/**
 * One entry of the compiler's symbol table.
 *
 * Carries no position: an `Obj` has none, and inventing one would be worse
 * than omitting it. Positions come from joining this against the trace.
 */
export interface SymbolInfo {
    name: string;
    kind: SymbolKind;
    type: string | null;
    level: number;
    /** Constants only. */
    value?: number;
    /** Variables only. */
    adr?: number;
    /** Set on a method's first `parameterCount` members. */
    parameter?: boolean;
    /** Methods only. */
    parameterCount?: number;
    /** A program's globals, a class's fields, a method's parameters+locals. */
    members?: SymbolInfo[];
}

export interface Symtab {
    /** The compiler's own names: int, char, null, chr, ord, len. */
    predeclared: string[];
    /** Null when the parse never got as far as `program <ident>`. */
    program: SymbolInfo | null;
}

/** A token as the recorder serialised it - not the same shape as TokenInfo. */
export interface TraceToken {
    kind: string;
    line: number;
    col: number;
    numVal: number;
    val: string;
}

/**
 * One recorder entry.
 *
 * The tree link is `in`, not a parent pointer: `parent` is transient and does
 * not survive serialisation, while `name` is uniquified (`Statement$7`) and
 * `in` holds the enclosing entry's unique name. A rule's inclusive span ends
 * at its exit entry's `token`; `laToken` is the next *unconsumed* token, so
 * using it as the end overshoots by one token.
 */
export interface TraceEntry {
    in: string | null;
    name: string;
    params?: Record<string, string>;
    type: 'check' | 'error' | 'scan' | 'custom' | 'recover';
    operation: 'enter' | 'exit';
    laToken: TraceToken | null;
    token: TraceToken | null;
}

/** One frame of a stack the student's compiler threw from. */
export interface CrashFrame {
    className: string;
    methodName: string;
    /** Null on a synthetic frame, or a class compiled with no source attribute. */
    fileName: string | null;
    /** Null when the class carries no line-number table. */
    line: number | null;
    /**
     * The frame is in the compiler - `ssw.*` - rather than in the adapter, the
     * reflective call between them, or the JDK.
     *
     * Deliberately the whole `ssw` tree and not just `ssw.mj.impl`: whether the
     * institute's template ships as source or as a dependency is the handout's
     * business and still unanswered, so a frame in `ssw.mj.Errors` is claimed
     * as compiler code and looking for its file is allowed to fail.
     */
    compiler: boolean;
}

/**
 * The student's compiler threw, and the analysis says so.
 *
 * Not an error of the request: the parse that died still reported errors,
 * still produced a token stream, and above all left a recorder trace whose
 * unclosed rules say *which rule* it was in - none of which survives a
 * `-32803`. See `src/server/crashDiagnostic.ts` for what is made of it.
 *
 * The exception reported is the **root cause**, because that is where the line
 * number worth showing is; `wrappedBy` names the outer one when there was one.
 */
export interface CompilerCrash {
    /** The fully qualified class: `java.lang.NullPointerException`. */
    exception: string;
    message: string | null;
    /** Set when the throwable as caught wrapped the one reported here. */
    wrappedBy?: string;
    /** Innermost first, capped - a `StackOverflowError` arrives with a thousand. */
    frames: CrashFrame[];
    /** How many frames the cap dropped, so a truncated stack says so. */
    omittedFrames: number;
}

export interface AnalyzeResult {
    path: string;
    errors: CompilerDiagnostic[];
    /**
     * The compiler's own count, which is authoritative over `errors.length`
     * only in the sense that both come from the same list - it is reported
     * separately so a mismatch is visible rather than assumed away.
     */
    errorCount: number;
    tokens: TokenInfo[];
    /**
     * Every rule, check, scan, error and recovery the parser went through -
     * including errors that `errDist` suppressed and the compiler never
     * printed. **Not a diagnostic source**; use `errors` for that.
     */
    trace: TraceEntry[];
    /**
     * Null when the parse crashed before the symbol table could be walked, or
     * when walking the wreckage threw in turn.
     */
    symtab: Symtab | null;
    /** Ambiguities hit while classifying errors. Normally empty. */
    messageWarnings: string[];
    /**
     * The compiler threw out of `parse()`.
     *
     * Absent on every ordinary analysis. When present the other fields hold
     * whatever the half-finished parse managed to produce: `errors` are the
     * ones it reported before dying, `tokens` come from an independent scanner
     * pass and are unaffected, and `trace` is unbalanced by construction -
     * which is the signal, not the damage.
     */
    crash?: CompilerCrash;
    /**
     * The parser abandoned the parse by throwing `Errors.PanicMode` - the
     * handout's own error path until the error-recovery exercise, not a crash.
     *
     * Absent otherwise. The error it stopped on is in `errors`; `trace` is
     * unbalanced exactly as after a crash, and `symtab` may be null.
     */
    panicked?: true;
    timings: { parseMs: number; totalMs: number };
}

/**
 * A soft deadline, in milliseconds, that the adapter only *reports* on.
 *
 * It cannot enforce one: a student's parser can loop forever inside `parse()`
 * and Java cannot abort it. Passing this buys an `mj/status` notification
 * saying so, which is how a client tells a slow compile from one that is never
 * coming back without inferring it from silence. Omitting it asks for no
 * report. Enforcement is always the client killing the process.
 */
export interface SoftDeadline {
    deadlineMs?: number;
}

export interface ProbeParams extends SoftDeadline {
    /**
     * Load the parser and parse a fixture, filling in the tracing checks.
     *
     * Not side-effect free - the parser ends up instrumented and frozen in the
     * compiler's shared `ClassPool` - so it is opt-in.
     */
    deep?: boolean;
}

export interface AnalyzeParams extends SoftDeadline {
    /** Path of the file being analysed, for the compiler's own messages. */
    path: string;
    /** The current buffer contents - not read from disk. */
    source: string;
}

/** Whether an adapter speaks a wire format this client understands. */
export function isProtocolCompatible(probe: ProbeResult): boolean {
    return probe.adapter.protocol === PROTOCOL_VERSION;
}

/**
 * The infrastructure without which nothing can be analysed, whatever the
 * milestone. `Probe` warns about each one it cannot find; this is the
 * client-side view.
 *
 * Deliberately excludes `ssw.mj.impl.*`. A student who has not written their
 * parser yet is at a milestone, not misconfigured, and reporting that as a
 * missing essential is what would have made the capability model unreachable:
 * every row below `parser` would have been ruled out before it could be named.
 * Which row they are at is {@link Milestone}'s question; whether the classpath
 * can run *anything* is this one's.
 */
export function missingEssentials(probe: ProbeResult): string[] {
    const missing = Object.entries(probe.infrastructure ?? {})
        .filter(([, present]) => present !== true)
        .map(([name]) => name);
    // The tracing loader cannot instrument without javassist, and cannot
    // serialise a trace without gson, so their absence is the same class of
    // failure as a missing template class - measured: the analysis dies with
    // `NoClassDefFoundError: javassist/NotFoundException`.
    for (const [library, present] of Object.entries(probe.libraries ?? {})) {
        if (present !== true) {
            missing.push(library);
        }
    }
    return missing;
}
