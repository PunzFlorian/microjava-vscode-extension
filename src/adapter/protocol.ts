/**
 * The wire contract between the extension and the `mjlsp` Java adapter.
 * Transport-agnostic: compiler positions (1-based, `col` in characters) and plain paths, no LSP types.
 * The Java mirror of this file is mjlsp/PROTOCOL.md.
 */
import * as path from 'path';

/** Bumped whenever the wire format changes incompatibly; history in mjlsp/PROTOCOL.md. */
export const PROTOCOL_VERSION = 6;

/** Requests the adapter answers. */
export const AdapterMethod = {
    probe: 'mj/probe',
    analyze: 'mj/analyze',
    scan: 'mj/scan',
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

/** A soft deadline passed; the task is still running and only the client can end it. */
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

/** `unset`: no `--compiler` passed; `unreadable`: a file that is not a readable jar. */
export type CompilerKind = 'jar' | 'directory' | 'missing' | 'unset' | 'unreadable';

export interface ProbeResult {
    adapter: { version: string; protocol: number };
    java: { version: string; vendor: string };
    /** `path`/`kind` describe the primary (student's) entry; `entries` is the whole classpath. */
    compiler: { path: string | null; kind: CompilerKind; present: boolean; entries?: string[] };
    /** `ssw.mj.impl.{Scanner,Parser,Tab,Code}` -> present in the primary entry. Absent is not a defect. */
    classes: Record<string, boolean>;
    /** The institute's template classes -> present anywhere on the classpath. Absent is a defect. */
    infrastructure: Record<string, boolean>;
    /** `javassist`, `gson` -> present anywhere on the compiler's classpath. */
    libraries: Record<string, boolean>;
    /** Null until the adapter can load and run a parse. */
    tracing: {
        /** False when e.g. the `t`/`la` fields were renamed. */
        parserLoads: boolean | null;
        /** False when e.g. rule methods are lower-case: loads fine, traces nothing. */
        traceNonEmpty: boolean | null;
        /** Present after a deep probe. */
        traceEntries?: number;
        /** Why a check failed, when one did. */
        detail?: string;
    };
    /** One behaviour check per exercise; null on a shallow probe. See docs/ARCHITECTURE.md "Milestone detection". */
    behaviour?: BehaviourChecks | null;
    warnings: string[];
}

export interface BehaviourChecks {
    /** Scans a known-good program to `eof`, producing some token besides `none`. */
    scanner: boolean;
    /** Parses the smallest program without throwing, leaving a trace. */
    parser: boolean;
    /** Reports both of two syntax errors - a flag, not a milestone. */
    recovery: boolean;
    /** Puts `main` into the symbol table. */
    tab: boolean;
    /** Generates code for it: `Code.pc` and `Code.mainpc` moved. */
    code: boolean;
    /** Why each failing check failed, keyed by check. */
    details: Partial<Record<'scanner' | 'parser' | 'recovery' | 'tab' | 'code', string>>;
}

/**
 * Classpath entries joined with the platform delimiter, the student's own first.
 * One string identifies one JVM (see docs/ARCHITECTURE.md "Compiler resolution & classpath"); use the helpers.
 */
type CompilerClasspath = string;

const ENTRY_DELIMITER = path.delimiter;

/** Joins entries, primary first, dropping empty ones. */
export function joinEntries(entries: readonly string[]): CompilerClasspath {
    return entries.filter(entry => entry.length > 0).join(ENTRY_DELIMITER);
}

/** The entries of a classpath, primary first. */
export function splitEntries(classpath: CompilerClasspath): string[] {
    return classpath.split(ENTRY_DELIMITER).filter(entry => entry.length > 0);
}

/** The entry the student pointed at; user-facing text names this, not the whole classpath. */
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
    /** The `Errors.Message` enum name, or null if unclassified (the error must still be shown). */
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
    /** `"none"` for punctuation, null on a rejected token - switch on `kind`, not this. */
    val: string | null;
    numVal: number;
}

/**
 * The width of a token as written. `val` is the string `"none"` for punctuation
 * and null on a rejected lexeme, so the label (`(`, `==`) is measured instead;
 * `eof`'s label is prose ("end of file") and it occupies one character.
 */
export function widthOf(token: TokenInfo): number {
    if (token.val !== null && token.val !== 'none') {
        return token.val.length;
    }
    if (token.kind === 'eof') {
        return 1;
    }
    return Math.max(1, token.label.length);
}

export type SymbolKind = 'Con' | 'Var' | 'Type' | 'Meth' | 'Prog';

/** One symbol table entry. No position: an `Obj` has none; positions come from the trace join. */
export interface SymbolInfo {
    name: string;
    kind: SymbolKind;
    type: string | null;
    level: number;
    /** Constants only. */
    value?: number;
    /** Variables: their address. Methods: the code address they start at. */
    adr?: number;
    /** Set on a method's first `parameterCount` members. */
    parameter?: boolean;
    /** Methods only. */
    parameterCount?: number;
    /** A program's globals, a class's fields, a method's parameters+locals, a singleton's fields (type `class`). */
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

/** One recorder entry. See docs/ARCHITECTURE.md "Trace model" for `in`/`name` and spans. */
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
    /** The frame is in `ssw.*` (whole tree, template included), not the adapter or JDK. */
    compiler: boolean;
}

/** The student's compiler threw; the root cause is reported. See mjlsp/PROTOCOL.md "Crash and panic". */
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
    /** The compiler's own count, reported separately so a mismatch with `errors.length` is visible. */
    errorCount: number;
    tokens: TokenInfo[];
    /** Every rule/check/scan/error/recovery, including `errDist`-suppressed errors. Not a diagnostic source. */
    trace: TraceEntry[];
    /** Null when the parse crashed before the symbol table could be walked, or walking it threw. */
    symtab: Symtab | null;
    /** The generated code; null after a crash or panic. A stale adapter omits it (protocol 6). */
    code?: GeneratedCode | null;
    /** Ambiguities hit while classifying errors. Normally empty. */
    messageWarnings: string[];
    /** The compiler threw out of `parse()`; other fields hold the partial result. */
    crash?: CompilerCrash;
    /** The parser threw `Errors.PanicMode` - the handout's error path, not a crash. */
    panicked?: true;
    timings: { parseMs: number; totalMs: number };
}

/** One instruction as the handout's `Decoder` lists it: `{adr: 8, text: "call -8 (=0)"}`. */
export interface Instruction {
    adr: number;
    text: string;
}

/** `Code.pc`/`mainpc` and the decoded buffer, or why the student's `Code`/`Decoder` could not give them. */
export type GeneratedCode =
    | { pc: number; mainpc: number; instructions: Instruction[] }
    | { error: string };

/** `mj/scan`: the scanner alone, for the token view - it works below the `parser` row. */
export interface ScanResult {
    path: string;
    tokens: TokenInfo[];
    /** The scanner's own lexical errors (`mj/analyze` takes them from the parse pass instead). */
    errors: CompilerDiagnostic[];
    errorCount: number;
    /**
     * Why the scan ended before `eof`: the `limit` was reached, the scanner returned the same
     * token at the same position twice (`stalled`, the handout's stub), or it returned `null`.
     */
    stopped?: 'limit' | 'stalled' | 'null';
    /** The scanner threw; `tokens` holds what it produced before. */
    crash?: CompilerCrash;
    timings: { totalMs: number };
}

/** A soft deadline the adapter only reports on (`mj/status`); the client enforces it. */
interface SoftDeadline {
    deadlineMs?: number;
}

export interface ProbeParams extends SoftDeadline {
    /** Load the parser and parse a fixture. Opt-in: it instruments and freezes the parser in the ClassPool. */
    deep?: boolean;
}

export interface AnalyzeParams extends SoftDeadline {
    /** Path of the file being analysed, for the compiler's own messages. */
    path: string;
    /** The current buffer contents - not read from disk. */
    source: string;
}

export interface ScanParams extends SoftDeadline {
    path: string;
    source: string;
    /** At most this many tokens; the adapter defaults to 10,000 and never exceeds 200,000. */
    limit?: number;
}

/** Whether an adapter speaks a wire format this client understands. */
export function isProtocolCompatible(probe: ProbeResult): boolean {
    return probe.adapter.protocol === PROTOCOL_VERSION;
}

/**
 * Infrastructure without which nothing can be analysed, at any milestone.
 * Excludes `ssw.mj.impl.*`: a missing parser means an early milestone, not a broken setup.
 */
export function missingEssentials(probe: ProbeResult): string[] {
    const missing = Object.entries(probe.infrastructure ?? {})
        .filter(([, present]) => present !== true)
        .map(([name]) => name);
    // The tracing loader needs javassist to instrument and gson to serialise.
    for (const [library, present] of Object.entries(probe.libraries ?? {})) {
        if (present !== true) {
            missing.push(library);
        }
    }
    return missing;
}
