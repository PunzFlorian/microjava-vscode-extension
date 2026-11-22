// The token view's content: the student's own scanner output for one buffer, with its lexical
// errors in place. Plain data, no `vscode` import, so it is unit-testable; tokenTree.ts turns
// it into tree items. See docs/ARCHITECTURE.md "Token view".
import { CompilerDiagnostic, ScanResult, TokenInfo, widthOf } from '../adapter/protocol';
import { TokensResponse } from '../shared/tier';

export interface TokenNode {
    label: string;
    description?: string;
    tooltip?: string;
    /** A codicon id. */
    icon: string;
    /** 1-based, as the compiler counts; absent on rows that are about the scan, not a place. */
    at?: { line: number; col: number; width: number };
    /** Set on token rows only, so the cursor follows tokens and never lands on an error row. */
    token?: true;
}

export function tokenView(response: TokensResponse): TokenNode[] {
    if ('unavailable' in response) {
        return [{ label: response.unavailable, tooltip: response.unavailable, icon: 'info' }];
    }
    const scan = response.scan;
    const nodes: TokenNode[] = [summaryNode(scan)];
    // Each error goes before the first token at or after it: that is where the scanner was when it complained.
    const errors = [...scan.errors].sort(byPosition);
    for (const token of scan.tokens) {
        while (errors.length > 0 && byPosition(errors[0], token) <= 0) {
            nodes.push(errorNode(errors.shift()!));
        }
        nodes.push(tokenNode(token));
    }
    nodes.push(...errors.map(errorNode));
    const ending = endingNode(scan);
    if (ending) {
        nodes.push(ending);
    }
    return nodes;
}

/**
 * The token row under a caret (1-based), or -1. A caret right after a token counts as on it,
 * but one at the start of the next token wins, as in the editor's own word highlight.
 */
export function tokenIndexAt(nodes: readonly TokenNode[], line: number, col: number): number {
    let found = -1;
    nodes.forEach((node, index) => {
        if (
            node.token &&
            node.at &&
            node.at.line === line &&
            node.at.col <= col &&
            col <= node.at.col + node.at.width
        ) {
            found = index;
        }
    });
    return found;
}

function summaryNode(scan: ScanResult): TokenNode {
    const tokens = `${scan.tokens.length} token${scan.tokens.length === 1 ? '' : 's'}`;
    const errors =
        scan.errorCount === 0
            ? 'no lexical errors'
            : `${scan.errorCount} lexical error${scan.errorCount === 1 ? '' : 's'}`;
    return {
        label: tokens,
        description: errors,
        tooltip: `What your Scanner produced for this file, in ${scan.timings.totalMs} ms.`,
        icon: scan.errorCount === 0 ? 'symbol-key' : 'warning',
    };
}

function tokenNode(token: TokenInfo): TokenNode {
    // Keywords carry themselves as `val`; punctuation carries "none", so its label (`{`) is shown instead.
    const value =
        token.val === token.label
            ? undefined
            : token.val !== null && token.val !== 'none'
              ? quoted(token)
              : token.label;
    const where = `${token.line}:${token.col}`;
    const numeric = token.kind === 'number' || token.kind === 'charConst' ? `, numVal ${token.numVal}` : '';
    return {
        label: token.kind,
        description: value === undefined ? where : `${value}   ${where}`,
        tooltip: `${token.kind} (${token.label}${numeric}) at line ${token.line}, column ${token.col}`,
        icon: 'symbol-constant',
        at: { line: token.line, col: token.col, width: widthOf(token) },
        token: true,
    };
}

/** Control characters made visible: a char constant `'\n'` arrives as a real newline. */
function quoted(token: TokenInfo): string {
    const escaped = JSON.stringify(token.val).slice(1, -1);
    return token.kind === 'charConst' ? `'${escaped}'` : escaped;
}

function errorNode(error: CompilerDiagnostic): TokenNode {
    return {
        label: error.message,
        description: `${error.line}:${error.col}`,
        tooltip: `Lexical error from your Scanner${error.code ? ` (${error.code})` : ''}: ${error.message}`,
        icon: 'error',
        at: { line: error.line, col: error.col, width: 1 },
    };
}

/** Why the stream ended before `eof`, if it did. */
function endingNode(scan: ScanResult): TokenNode | undefined {
    const last = scan.tokens.at(-1);
    const at = last ? { line: last.line, col: last.col, width: widthOf(last) } : undefined;
    if (scan.crash) {
        const name = scan.crash.exception.split('.').pop();
        const frame = scan.crash.frames[0];
        return {
            label: `Your Scanner threw ${name}`,
            description: scan.crash.message ?? undefined,
            tooltip:
                `${scan.crash.exception}${scan.crash.message ? `: ${scan.crash.message}` : ''}` +
                (frame
                    ? `\n  at ${frame.className}.${frame.methodName}(${frame.fileName ?? '?'}:${frame.line ?? '?'})`
                    : '') +
                '\nThe tokens above are what it produced before.',
            icon: 'error',
            at,
        };
    }
    switch (scan.stopped) {
        case 'stalled':
            return {
                label: 'Your Scanner stopped advancing',
                description: last ? `${last.line}:${last.col}` : undefined,
                tooltip:
                    `It returned ${last?.kind ?? 'the same token'} at the same position twice, so the scan` +
                    ' was cut off there. Each call to next() must move on, and the last token must be eof.',
                icon: 'warning',
                at,
            };
        case 'limit':
            return {
                label: `Showing the first ${scan.tokens.length} tokens`,
                tooltip:
                    'The rest of the file was not scanned. If the file is not this long, your Scanner' +
                    ' may never be returning eof.',
                icon: 'info',
            };
        case 'null':
            return {
                label: 'Your Scanner returned null',
                tooltip:
                    'next() returned null instead of a token, so the scan ended there. The last token must be eof.',
                icon: 'warning',
                at,
            };
        default:
            return undefined;
    }
}

function byPosition(left: { line: number; col: number }, right: { line: number; col: number }): number {
    return left.line - right.line || left.col - right.col;
}
