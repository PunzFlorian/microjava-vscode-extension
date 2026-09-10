/**
 * Goto-definition and find-references, over the compiler's own resolution.
 *
 * Three conversions, and getting any of them wrong is silent:
 *
 * - **The compiler counts from 1 and LSP counts from 0**, in both axes. Same
 *   trap `diagnostics.ts` carries.
 * - **A caret is not a name.** A request arrives as a position, so it has to
 *   be turned back into the use or declaration it sits inside. `col` is
 *   inclusive, so a name at column 9 occupies 9 through `9 + length - 1`.
 * - **The caret can be on either end.** Goto-definition is asked from a use,
 *   but find-references is asked from the *declaration* at least as often, so
 *   both entry points resolve to the same symbol before anything else.
 *
 * `vscode`-free and connection-free, so it is unit-testable; `server.ts`
 * cannot be imported by a test because it opens a connection on load.
 *
 * This file does not gate itself. Whether the student's compiler is far
 * enough along for any of this to be trustworthy is the milestone row's
 * answer - `supports(row, 'resolution')` - and it is applied in `server.ts`,
 * where the row lives.
 */
import { Location, Position, Range } from 'vscode-languageserver';

import { AnalyzeResult, SymbolInfo } from '../adapter/protocol';
import { joinAnalysis, JoinResult } from '../adapter/join';
import { resolveAnalysis, useAt, usesOf, UseBinding } from '../adapter/useResolution';

/** A name's extent: 1-based inclusive in, 0-based half-open out. */
function rangeOf(name: string, line: number, col: number): Range {
    const start = { line: Math.max(0, line - 1), character: Math.max(0, col - 1) };
    return { start, end: { line: start.line, character: start.character + name.length } };
}

function locationOf(uri: string, name: string, line: number, col: number): Location {
    return { uri, range: rangeOf(name, line, col) };
}

/** Both directions of the analysis, computed once per request. */
interface Resolved {
    join: JoinResult;
    uses: UseBinding[];
}

function resolve(result: AnalyzeResult): Resolved {
    return { join: joinAnalysis(result), uses: resolveAnalysis(result) };
}

/**
 * The symbol the caret is on, whether it sits on a use or on the declaration.
 *
 * Declarations are checked first because they are the smaller set and because
 * a position cannot be both - `join` and `resolveUses` partition the
 * identifier tokens between them, measured on every clean fixture.
 */
function symbolAt(resolved: Resolved, line: number, col: number): SymbolInfo | null {
    for (const binding of resolved.join.bindings) {
        if (binding.line === line && col >= binding.col && col <= binding.col + binding.name.length - 1) {
            return binding.symbol;
        }
    }
    return useAt(resolved.uses, line, col)?.symbol ?? null;
}

/**
 * Where the symbol under the caret was declared.
 *
 * Null rather than a guess in three cases, all of them real: the caret is not
 * on an identifier at all; the name resolved to nothing, which is what the
 * compiler also reports for an undeclared name; or the name is predeclared -
 * `int`, `len`, `ord` exist with no declaration site anywhere, so there is
 * nowhere to jump and saying so beats jumping somewhere plausible.
 */
export function definitionAt(result: AnalyzeResult, uri: string, position: Position): Location | null {
    const resolved = resolve(result);
    const symbol = symbolAt(resolved, position.line + 1, position.character + 1);
    if (!symbol) {
        return null;
    }
    const declaration = resolved.join.bySymbol.get(symbol);
    return declaration ? locationOf(uri, declaration.name, declaration.line, declaration.col) : null;
}

/**
 * Every use of the symbol under the caret, and optionally its declaration.
 *
 * Complete rather than best-effort, which is the only reason this is offered
 * at all: every identifier token in a fixture is either a declaration or a
 * use, measured at 108/108, 30/30 and 14/14 in the use-resolution spike. A
 * partial list is worse than none here, because rename is built on it and a
 * dropped occurrence is a silent miscompile of the student's program.
 */
export function referencesAt(
    result: AnalyzeResult,
    uri: string,
    position: Position,
    includeDeclaration: boolean
): Location[] {
    const resolved = resolve(result);
    const symbol = symbolAt(resolved, position.line + 1, position.character + 1);
    if (!symbol) {
        return [];
    }
    const out: Location[] = [];
    if (includeDeclaration) {
        const declaration = resolved.join.bySymbol.get(symbol);
        if (declaration) {
            out.push(locationOf(uri, declaration.name, declaration.line, declaration.col));
        }
    }
    for (const use of usesOf(resolved.uses, symbol)) {
        out.push(locationOf(uri, use.name, use.line, use.col));
    }
    return out;
}
