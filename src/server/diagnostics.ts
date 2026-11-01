// Turns compiler errors (and a crash) into LSP diagnostics, widened to the token they name.
// Imports `vscode-languageserver`, never `/node` (that opens a connection). See
// docs/ARCHITECTURE.md "Position conventions".
import { Diagnostic, DiagnosticSeverity, Range } from 'vscode-languageserver';

import { AnalyzeResult, CompilerDiagnostic, TokenInfo, widthOf } from '../adapter/protocol';
import { COMPILER_SOURCE, CrashContext, crashDiagnostic } from './crashDiagnostic';
import { compilerRange } from './ranges';

export { COMPILER_SOURCE };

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
 * The token an error is about. Errors are reported at the lookahead (`undefinedVar not found`
 * lands on the `;`), so shift to the preceding token only when it equals the message argument.
 * `TOKEN_EXPECTED` never matches (punctuation `val` is `"none"`), so it stays where the fix goes.
 */
function offendingToken(
    byLine: Map<number, TokenInfo[]>,
    error: CompilerDiagnostic
): TokenInfo | undefined {
    const line = byLine.get(error.line);
    if (!line) {
        // A lexical error: the lexeme was rejected, so no token is there.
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
    return token ? compilerRange(token.line, token.col, widthOf(token)) : compilerRange(error.line, error.col, 1);
}

/** Every reported error as a diagnostic, crash first; `errorCount` is not used here, see {@link unreportedErrorCount}. */
export function toDiagnostics(result: AnalyzeResult, context: CrashContext = {}): Diagnostic[] {
    // Crash goes first: errors before it would send the student debugging MicroJava, not their Java.
    const crash = crashDiagnostic(result, context);
    const errors = errorDiagnostics(result);
    return crash ? [crash, ...errors] : errors;
}

/** The errors alone, each widened to its token; also what a scan's lexical errors become. */
export function errorDiagnostics(result: Pick<AnalyzeResult, 'tokens' | 'errors'>): Diagnostic[] {
    const byLine = tokensByLine(result.tokens);
    return result.errors.map((error) => {
        const diagnostic: Diagnostic = {
            severity: DiagnosticSeverity.Error,
            range: rangeOf(error, offendingToken(byLine, error)),
            message: error.message,
            source: COMPILER_SOURCE
        };
        if (error.code) {
            // `Errors.Message` enum name; null only means unclassified.
            diagnostic.code = error.code;
        }
        return diagnostic;
    });
}

/** Errors the compiler counted but did not report; should be zero, surfaced rather than asserted. */
export function unreportedErrorCount(result: AnalyzeResult): number {
    return Math.max(0, result.errorCount - result.errors.length);
}
