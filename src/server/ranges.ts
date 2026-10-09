import { Range } from 'vscode-languageserver';

import { TokenInfo } from '../adapter/protocol';

/** A compiler position (1-based line and column) and a width, as an LSP range. */
export function compilerRange(line: number, col: number, width: number): Range {
    const start = { line: Math.max(0, line - 1), character: Math.max(0, col - 1) };
    return { start, end: { line: start.line, character: start.character + width } };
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
