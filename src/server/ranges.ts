import { Range } from 'vscode-languageserver';

/** A compiler position (1-based line and column) and a width, as an LSP range. */
export function compilerRange(line: number, col: number, width: number): Range {
    const start = { line: Math.max(0, line - 1), character: Math.max(0, col - 1) };
    return { start, end: { line: start.line, character: start.character + width } };
}
