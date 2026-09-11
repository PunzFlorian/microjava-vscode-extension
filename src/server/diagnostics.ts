/**
 * Turns what the compiler reported into LSP diagnostics.
 *
 * Pure, and free of `vscode` and of any connection, so it is unit-testable -
 * the same reason `client/runOutput.ts` and `completions.ts` are separate files.
 * It imports only `vscode-languageserver`, never `/node`, which would open a
 * connection on load.
 *
 * Three conversions matter, and all three were measured against recorded
 * compiler output rather than assumed:
 *
 * - **The compiler counts from 1 in both axes, LSP counts from 0.** Getting
 *   this wrong puts every diagnostic one line and one column out.
 * - **A diagnostic needs a width, and the compiler reports only a point.** The
 *   token stream from the same analysis has the width, so it is used rather
 *   than guessed - a one-character squiggle under a long identifier reads as a
 *   different error than the one that was reported.
 * - **The reported position is the *lookahead* token, not the token the
 *   message is about.** `x = undefinedVar;` reports `undefinedVar not found`
 *   at column 21, which is the `;`, while the identifier starts at column 9.
 *   Placing the squiggle where the compiler said puts it under the semicolon.
 *   See {@link offendingToken}.
 *
 * A **crash** is converted here too, by {@link crashDiagnostic}, because that
 * keeps it impossible to forget: a caller that renders an analysis renders
 * everything the analysis found, and a compiler that threw is the single most
 * important thing it can have found.
 */
import { Diagnostic, DiagnosticSeverity, Range } from 'vscode-languageserver';

import { AnalyzeResult, CompilerDiagnostic, TokenInfo } from '../adapter/protocol';
import { COMPILER_SOURCE, CrashContext, crashDiagnostic } from './crashDiagnostic';

export { COMPILER_SOURCE };

/**
 * The width of a token as written.
 *
 * `val` is literally the string `"none"` for punctuation and null on a lexeme
 * the scanner rejected, so it cannot be measured directly - the label is used
 * for punctuation instead, which is the operator or bracket as written.
 */
function widthOf(token: TokenInfo): number {
    if (token.val !== null && token.val !== 'none') {
        return token.val.length;
    }
    // End of file occupies no text, and its label is prose - "end of file",
    // eleven characters, which underlined the whole width of an empty last
    // line. Measured: across the eight recorded analyses it is the only one of
    // the 35 token kinds appearing in them whose label is not the token as
    // written. Keywords and literals carry a real `val` and never reach here.
    if (token.kind === 'eof') {
        return 1;
    }
    // `label` is otherwise the kind's own text: "(" for lparen, "==" for eql.
    return Math.max(1, token.label.length);
}

/** Tokens by line, each line in column order. */
function tokensByLine(tokens: readonly TokenInfo[]): Map<number, TokenInfo[]> {
    const byLine = new Map<number, TokenInfo[]>();
    for (const token of tokens) {
        const line = byLine.get(token.line);
        if (line) {
            line.push(token);
        } else {
            byLine.set(token.line, [token]);
        }
    }
    for (const line of byLine.values()) {
        line.sort((left, right) => left.col - right.col);
    }
    return byLine;
}

/**
 * The token an error is actually about.
 *
 * `Errors.error` is called with the parser's *current* position, which by then
 * has moved past the token the message names - measured on
 * `x = undefinedVar;`, where `undefinedVar not found` is reported at the
 * semicolon. So when the message interpolated an argument and the token
 * immediately before the reported position is literally that argument, the
 * squiggle belongs there instead.
 *
 * Deliberately narrow. It fires only on an exact match against the *preceding*
 * token, so it cannot wander:
 *
 * - `TOKEN_EXPECTED` carries the token that is *missing* as its argument, and
 *   the reported position is the token the parser tripped over - which is where
 *   the fix goes, so it must not be shifted. It never matches, because
 *   punctuation's `val` is the string `"none"` and never a `;`.
 *
 * - A message with no argument (47 of the 55) never matches either, and stays
 *   exactly where the compiler put it.
 */
function offendingToken(
    byLine: Map<number, TokenInfo[]>,
    error: CompilerDiagnostic
): TokenInfo | undefined {
    const line = byLine.get(error.line);
    if (!line) {
        // A lexical error is reported at a position no token came out of, by
        // definition - the lexeme was rejected.
        return undefined;
    }

    const atPosition = line.find((token) => token.col === error.col);
    if (error.argument === null) {
        return atPosition;
    }

    let previous: TokenInfo | undefined;
    for (const token of line) {
        if (token.col >= error.col) {
            break;
        }
        previous = token;
    }
    if (previous?.val === error.argument) {
        return previous;
    }
    return atPosition;
}

function rangeOf(error: CompilerDiagnostic, token: TokenInfo | undefined): Range {
    const anchor = token ?? { line: error.line, col: error.col };
    const line = Math.max(0, anchor.line - 1);
    const character = Math.max(0, anchor.col - 1);
    return {
        start: { line, character },
        end: { line, character: character + (token ? widthOf(token) : 1) }
    };
}

/**
 * Every error the compiler reported, as diagnostics.
 *
 * `errorCount` is the compiler's own count and is *not* used to filter or pad
 * this list: it is reported separately by the adapter so that a mismatch is
 * visible rather than assumed away. See {@link unreportedErrorCount}.
 */
export function toDiagnostics(result: AnalyzeResult, context: CrashContext = {}): Diagnostic[] {
    const byLine = tokensByLine(result.tokens);
    // First, and deliberately: the errors below are what the compiler managed
    // to report before it died, and reading them ahead of the crash invites
    // the student to debug their MicroJava when the problem is their Java.
    const crash = crashDiagnostic(result, context);
    const errors = result.errors.map((error) => {
        const diagnostic: Diagnostic = {
            severity: DiagnosticSeverity.Error,
            range: rangeOf(error, offendingToken(byLine, error)),
            message: error.message,
            source: COMPILER_SOURCE
        };
        if (error.code) {
            // The `Errors.Message` enum name, recovered from the formatted
            // text. Null only means unclassified - the error is still real.
            diagnostic.code = error.code;
        }
        return diagnostic;
    });
    return crash ? [crash, ...errors] : errors;
}

/**
 * How many errors the compiler counted that produced no diagnostic here.
 *
 * Should always be zero. It is not asserted away because both numbers come
 * from the same list on the adapter side, so a difference means something about
 * that list is not understood - and an error nobody could place is still an
 * error the student has.
 */
export function unreportedErrorCount(result: AnalyzeResult): number {
    return Math.max(0, result.errorCount - result.errors.length);
}
