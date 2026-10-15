// Turns a compiler crash into one diagnostic: the Java line from the stack, the MicroJava
// line from the trace's deepest unclosed rule. See docs/ARCHITECTURE.md "Crash vs PanicMode".
import {
    Diagnostic,
    DiagnosticRelatedInformation,
    DiagnosticSeverity,
    Range,
} from 'vscode-languageserver';

import { AnalyzeResult, CompilerCrash, CrashFrame, widthOf } from '../adapter/protocol';
import { buildTraceTree, isRuleNode, TraceNode, TraceTree } from '../adapter/trace';
import { compilerRange } from './ranges';

/** Marks the diagnostic as the compiler's, alongside the errors it reported. */
export const COMPILER_SOURCE = 'microjava';

/** Distinguishes a crash from an `Errors.Message` code, which is an enum name. */
export const CRASH_CODE = 'compiler-crash';

/** Clickable frames; caps a `StackOverflowError` so it does not flood the Problems panel. */
const MAX_LINKED_FRAMES = 8;

export interface CrashContext {
    /** The frame's `.java` file as a URI, or null (the usual answer for the reference jar). */
    sourceUriOf?(frame: CrashFrame): string | null;
}

/** The crash as one diagnostic on the construct the parser died in (else 1:1), or null. */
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
 * The deepest unclosed rule node, ties to the later one. By depth, not trace order: a parser
 * that catches and rethrows leaves several unclosed runs. `scan`/`check` nodes are skipped.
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

/** The crash's token, measured from the token stream (the trace's own token has no width). */
function rangeOf(result: AnalyzeResult, line: number, col: number): Range {
    const token = result.tokens.find((candidate) => candidate.line === line && candidate.col === col);
    return compilerRange(line, col, token ? widthOf(token) : 1);
}

/** `NullPointerException at Parser.java:143 while parsing Statement (Crash.mj:4)`; clauses without a source are dropped. */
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
        lines.push(`${crash.omittedFrames} further frames not shown.`);
    }
    return lines.join('\n');
}

/** The topmost frame in the compiler itself, which is the one that threw. */
function topCompilerFrame(crash: CompilerCrash): CrashFrame | null {
    return crash.frames.find((frame) => frame.compiler) ?? null;
}

/** Compiler frames whose file was found, as clickable entries. */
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
