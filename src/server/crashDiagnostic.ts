/**
 * A compiler that threw, as something the student can read and click.
 *
 * The whole point of M6: a student's parser crashing is the most common way it
 * fails, and until now it said so in the status bar as
 * `the last analysis failed: java.lang.NullPointerException: ...` - a sentence
 * that names neither the line in their Java that threw nor the line in their
 * MicroJava that provoked it, which are the only two things they need.
 *
 * Both are recoverable, from two different sources, and neither is a guess:
 *
 * - **The Java line comes from the throwable's own stack.** Measured: javassist
 *   instruments the parser without disturbing its line-number table, so the
 *   top frame is the student's real `Parser.java:143`. Frames below `ssw.*` are
 *   the reflective call and the adapter, and are never offered as a jump.
 * - **The MicroJava line comes from the recorder trace.** An exception escaping
 *   a rule method skips its `exit` entry - javassist's `insertAfter` is not
 *   `asFinally` - so the rules it unwound through are exactly the trace's
 *   unclosed nodes, and the deepest of them is the rule it died in. Its enter
 *   entry's lookahead token is where that construct began. What every other
 *   part of this codebase treats as damage is the signal here.
 *
 * Pure: no `vscode`, no connection, no filesystem. Resolving a frame to a file
 * is injected, because that needs to look at the disk and this has to stay
 * unit-testable. See `javaSource.ts` for the search.
 */
import {
    Diagnostic,
    DiagnosticRelatedInformation,
    DiagnosticSeverity,
    Range,
} from 'vscode-languageserver';

import { AnalyzeResult, CompilerCrash, CrashFrame } from '../adapter/protocol';
import { buildTraceTree, isRuleNode, TraceNode, TraceTree } from '../adapter/trace';

/** Marks the diagnostic as the compiler's, alongside the errors it reported. */
export const COMPILER_SOURCE = 'microjava';

/** Distinguishes a crash from an `Errors.Message` code, which is an enum name. */
export const CRASH_CODE = 'compiler-crash';

/**
 * How many frames get a clickable entry.
 *
 * Enough to show the rule chain a recursive-descent parser died down, few
 * enough that a `StackOverflowError` does not put a thousand lines in the
 * Problems panel. The ones past this are still counted in the message.
 */
const MAX_LINKED_FRAMES = 8;

export interface CrashContext {
    /**
     * The frame's `.java` file as a URI, or null when it cannot be found.
     *
     * Null is the ordinary answer for the reference jar, whose source is not on
     * the student's disk - so a crash inside it still reports, just without a
     * jump.
     */
    sourceUriOf?(frame: CrashFrame): string | null;
}

/**
 * The crash in an analysis as one diagnostic, or null if it did not crash.
 *
 * Placed on the construct the parser died in rather than at the top of the
 * file: a student whose `Statement` rule throws needs to see *which* statement,
 * and the trace knows. With no usable position it falls back to the first
 * character, which is honest about knowing nothing rather than pointing
 * somewhere arbitrary.
 */
export function crashDiagnostic(result: AnalyzeResult, context: CrashContext = {}): Diagnostic | null {
    const crash = result.crash;
    if (!crash) {
        return null;
    }

    const rule = crashedRule(buildTraceTree(result.trace));
    const at = rule?.enter?.laToken ?? null;

    const diagnostic: Diagnostic = {
        severity: DiagnosticSeverity.Error,
        range: rangeOf(result, at?.line ?? 1, at?.col ?? 1),
        message: messageOf(crash, rule, result, at?.line ?? null),
        source: COMPILER_SOURCE,
        code: CRASH_CODE,
    };

    const related = relatedFrames(crash, context);
    if (related.length > 0) {
        diagnostic.relatedInformation = related;
    }
    return diagnostic;
}

/**
 * The deepest rule the exception unwound through.
 *
 * Depth rather than trace order, because the unclosed nodes are not guaranteed
 * to be one chain: a student whose parser catches an exception, recovers, and
 * throws again later leaves two separate unclosed runs, and the one that
 * matters is the deepest of the last. Ties go to the later entry, which is the
 * later of the two in source.
 *
 * Non-rule entries are skipped. A `scan` or `check` left unclosed says the
 * throw happened inside one, which is true and useless - the student wrote the
 * rule, not the scan.
 */
function crashedRule(tree: TraceTree): TraceNode | null {
    let deepest: TraceNode | null = null;
    let deepestDepth = -1;
    for (const name of tree.unclosed) {
        const node = tree.byName.get(name);
        if (!node || !isRuleNode(node)) {
            continue;
        }
        let depth = 0;
        for (let parent = node.parent; parent; parent = parent.parent) {
            depth++;
        }
        if (depth >= deepestDepth) {
            deepest = node;
            deepestDepth = depth;
        }
    }
    return deepest;
}

/**
 * The width of the token the crash is placed on, from the analysis's own token
 * stream.
 *
 * The trace's own token carries `val`, which is the string `"none"` for
 * punctuation and therefore no width at all - so the position is looked up in
 * the token stream instead, which has the label to measure. A position with no
 * token behind it gets one character rather than an invented span.
 */
function rangeOf(result: AnalyzeResult, line: number, col: number): Range {
    const token = result.tokens.find((candidate) => candidate.line === line && candidate.col === col);
    const start = { line: Math.max(0, line - 1), character: Math.max(0, col - 1) };
    let width = 1;
    if (token) {
        if (token.val !== null && token.val !== 'none') {
            width = token.val.length;
        } else if (token.kind !== 'eof') {
            width = Math.max(1, token.label.length);
        }
    }
    return { start, end: { line: start.line, character: start.character + width } };
}

/**
 * `NullPointerException at Parser.java:143 while parsing Statement (Crash.mj:4)`
 *
 * Every clause is dropped rather than faked when its source is missing: a
 * crash with no compiler frame loses the Java location, one with no unclosed
 * rule loses the rule, and one with neither still names the exception, which
 * is more than the status bar managed.
 */
function messageOf(
    crash: CompilerCrash,
    rule: TraceNode | null,
    result: AnalyzeResult,
    line: number | null
): string {
    const parts = [simpleName(crash.exception)];

    const frame = topCompilerFrame(crash);
    if (frame?.fileName && frame.line !== null) {
        parts.push(`at ${frame.fileName}:${frame.line}`);
    }
    if (rule) {
        parts.push(`while parsing ${rule.rule}`);
    }
    if (line !== null) {
        parts.push(`(${fileNameOf(result.path)}:${line})`);
    }

    const lines = [parts.join(' ')];
    if (crash.message) {
        lines.push(crash.message);
    }
    if (crash.wrappedBy) {
        lines.push(`Thrown as ${simpleName(crash.wrappedBy)}.`);
    }
    if (crash.omittedFrames > 0) {
        // The count is the evidence for a StackOverflowError, where the
        // exception name says what happened and only the depth says where.
        lines.push(`${crash.omittedFrames} further frames not shown.`);
    }
    return lines.join('\n');
}

/** The topmost frame in the compiler itself, which is the one that threw. */
function topCompilerFrame(crash: CompilerCrash): CrashFrame | null {
    return crash.frames.find((frame) => frame.compiler) ?? null;
}

/**
 * The compiler frames that resolved to a file, as clickable entries.
 *
 * Only compiler frames, and only ones whose file was found: the adapter's own
 * frames and the JDK's are not the student's code, and a link to a file that is
 * not there is worse than no link.
 */
function relatedFrames(crash: CompilerCrash, context: CrashContext): DiagnosticRelatedInformation[] {
    const resolve = context.sourceUriOf;
    if (!resolve) {
        return [];
    }
    const related: DiagnosticRelatedInformation[] = [];
    for (const frame of crash.frames) {
        if (related.length >= MAX_LINKED_FRAMES) {
            break;
        }
        if (!frame.compiler || frame.line === null) {
            continue;
        }
        const uri = resolve(frame);
        if (!uri) {
            continue;
        }
        const line = Math.max(0, frame.line - 1);
        related.push({
            location: { uri, range: { start: { line, character: 0 }, end: { line, character: 0 } } },
            message: `${simpleName(frame.className)}.${frame.methodName}(${frame.fileName}:${frame.line})`,
        });
    }
    return related;
}

/** `java.lang.NullPointerException` -> `NullPointerException`. */
function simpleName(className: string): string {
    const lastDot = className.lastIndexOf('.');
    return lastDot < 0 ? className : className.slice(lastDot + 1);
}

/** The analysed file's name, for the message. `<buffer>` has none. */
function fileNameOf(path: string): string {
    const separator = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
    return separator < 0 ? path : path.slice(separator + 1);
}
