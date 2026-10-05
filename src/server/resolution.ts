/**
 * Goto-definition, references, hover and rename, over the compiler's own
 * resolution.
 *
 * All four are one file because all four are one question - which declaration
 * does the name under the caret mean - asked four ways. Rename is the one
 * that cannot be approximately right: a jump to the wrong line is noticed
 * immediately, a rename that misses one occurrence leaves a program that
 * still compiles and means something else.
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
import { Hover, Location, Position, Range, TextEdit, WorkspaceEdit } from 'vscode-languageserver';

import { AnalyzeResult, SymbolInfo } from '../adapter/protocol';
import { buildTraceTree } from '../adapter/trace';
import { joinAnalysis, joinSymbols, JoinResult } from '../adapter/join';
import { resolveUses, useAt, usesOf, UseBinding } from '../adapter/useResolution';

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

/**
 * One trace tree, one join, both directions off them.
 *
 * The obvious spelling - `joinAnalysis(result)` beside `resolveAnalysis(result)`
 * - builds the trace tree twice and joins twice, because each of those entry
 * points is self-contained by design. Every request here needs both directions,
 * and `test.mj`'s trace is 2066 entries, so the obvious spelling costs four
 * walks to answer one hover. The symbols are the same objects either way, which
 * is what `usesOf`'s identity comparison rests on; sharing the join makes that
 * structural rather than incidental.
 */
function resolve(result: AnalyzeResult): Resolved {
    const symtab = result.symtab;
    if (!symtab) {
        // The parse crashed before the table could be read. `joinAnalysis`
        // answers the empty join without building a tree at all.
        return { join: joinAnalysis(result), uses: [] };
    }
    const tree = buildTraceTree(result.trace);
    const join = joinSymbols(tree, symtab);
    return { join, uses: resolveUses(tree, symtab, join) };
}

/**
 * The identifier the caret is inside, and the symbol it means.
 *
 * The *occurrence* is carried alongside the symbol, not just the symbol,
 * because two features need the extent of the name under the caret rather
 * than the extent of its declaration: hover highlights what it is describing,
 * and `prepareRename` tells the editor which characters the rename box is
 * editing. Answering either with the declaration's position puts the
 * highlight on the wrong line as soon as the caret is on a use.
 *
 * Declarations are checked first because they are the smaller set, and a
 * position cannot be both - `join` and `resolveUses` partition the identifier
 * tokens between them, measured on every clean fixture.
 */
interface Occurrence {
    symbol: SymbolInfo;
    name: string;
    line: number;
    col: number;
}

function occurrenceAt(resolved: Resolved, line: number, col: number): Occurrence | null {
    for (const binding of resolved.join.bindings) {
        if (binding.line === line && col >= binding.col && col <= binding.col + binding.name.length - 1) {
            return { symbol: binding.symbol, name: binding.name, line: binding.line, col: binding.col };
        }
    }
    const use = useAt(resolved.uses, line, col);
    if (!use?.symbol) {
        return null;
    }
    return { symbol: use.symbol, name: use.name, line: use.line, col: use.col };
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
    const found = occurrenceAt(resolved, position.line + 1, position.character + 1);
    if (!found) {
        return null;
    }
    const declaration = resolved.join.bySymbol.get(found.symbol);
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
    const found = occurrenceAt(resolved, position.line + 1, position.character + 1);
    if (!found) {
        return [];
    }
    const out: Location[] = [];
    if (includeDeclaration) {
        const declaration = resolved.join.bySymbol.get(found.symbol);
        if (declaration) {
            out.push(locationOf(uri, declaration.name, declaration.line, declaration.col));
        }
    }
    for (const use of usesOf(resolved.uses, found.symbol)) {
        out.push(locationOf(uri, use.name, use.line, use.col));
    }
    return out;
}

// ------------------------------------------------------------------- hover

/**
 * How a symbol reads back to the student, in their own language's syntax.
 *
 * Deliberately the declaration as they would have written it - `int[] arr`,
 * `void Math()` - rather than a description of it. A student learning the
 * language is better served by the form they are being taught than by prose
 * about it, and it is also the form that makes a wrong type obvious.
 */
function signatureOf(symbol: SymbolInfo, container: SymbolInfo | null): string {
    const type = symbol.type ?? '?';
    switch (symbol.kind) {
        case 'Meth': {
            // The first `parameterCount` members are the parameters, in order;
            // everything after them is a local and belongs to nobody's
            // signature. `parameterCount` is the compiler's own count, so a
            // method whose body declares locals cannot confuse it.
            const parameters = (symbol.members ?? [])
                .slice(0, symbol.parameterCount ?? 0)
                .map((parameter) => `${parameter.type ?? '?'} ${parameter.name}`)
                .join(', ');
            return `${type} ${symbol.name}(${parameters})`;
        }
        case 'Con':
            // `value` is the constant's own, and showing it is the point: a
            // student reading `const1` wants the 3, not the `int`.
            return `final ${type} ${symbol.name} = ${symbol.value ?? '?'}`;
        case 'Type':
            return `class ${symbol.name}`;
        case 'Prog':
            return `program ${symbol.name}`;
        default:
            // A field reads better qualified by the class that holds it,
            // because that is the thing the student had to resolve to get here.
            return container && container.kind === 'Type'
                ? `${type} ${container.name}.${symbol.name}`
                : `${type} ${symbol.name}`;
    }
}

/**
 * The declaration under the caret, rendered.
 *
 * Null in exactly the cases goto-definition gives no jump, and for the same
 * reasons: nothing under the caret, a name the compiler could not resolve
 * either, or a predeclared name that exists nowhere in the file. Showing
 * `int` on hover over `int` would be a tooltip that says the word it is
 * covering.
 */
export function hoverAt(result: AnalyzeResult, position: Position): Hover | null {
    const resolved = resolve(result);
    const found = occurrenceAt(resolved, position.line + 1, position.character + 1);
    if (!found) {
        return null;
    }
    const declaration = resolved.join.bySymbol.get(found.symbol);
    if (!declaration) {
        return null;
    }
    return {
        contents: {
            kind: 'markdown',
            value: ['```microjava', signatureOf(found.symbol, declaration.container), '```'].join('\n')
        },
        // The name under the caret, not the declaration's: hover highlights
        // what it is describing, and the two are on different lines whenever
        // the caret is on a use.
        range: rangeOf(found.name, found.line, found.col)
    };
}

// ------------------------------------------------------------------ rename

/** `IDENT : [a-zA-Z_] [a-zA-Z_0-9]*;` - the grammar's own rule. */
const IDENT_PATTERN = /^[a-zA-Z_][a-zA-Z_0-9]*$/;

/**
 * The words the scanner will not hand back as an identifier.
 *
 * Taken from the grammar's literals. Renaming to one of these produces a file
 * that no longer lexes the way the student meant, and the compiler's
 * complaint would point at the rename's *result* rather than at the rename.
 */
const KEYWORDS = new Set([
    'break',
    'class',
    'else',
    'final',
    'if',
    'new',
    'print',
    'program',
    'read',
    'return',
    'singleton',
    'void',
    'while'
]);

/** Why a rename was refused, phrased for the student rather than for a log. */
export type RenameRefusal = string;

/**
 * Why a rename of `name` might miss an occurrence, or null when it cannot.
 *
 * Rename is only as complete as the join and the use list, and both key on
 * the reference parser's rule names (`DECLARATION_RULES`, `USE_RULES`). A
 * student whose `Designator` is called `designator`, or a construct a later
 * year's spec adds, consumes identifiers no rule claims - and the rename
 * would then skip them silently. The scanner's own token list is independent
 * of the parser, so every `ident` token there with this name has to be either
 * a declaration or a use; one that is neither is an occurrence the rename
 * cannot see, and the honest answer is to refuse.
 *
 * Checked by name, not by symbol: an unclaimed `x` might be any `x`, so it
 * blocks renaming every `x`, while an unclaimed `y` cannot be an occurrence of
 * `x` and blocks nothing.
 */
function unclaimedOccurrence(result: AnalyzeResult, resolved: Resolved, name: string): RenameRefusal | null {
    const claimed = new Set<string>();
    for (const site of [...resolved.join.bindings, ...resolved.uses]) {
        claimed.add(`${site.line}:${site.col}`);
    }
    const missed = result.tokens.find(
        (token) => token.kind === 'ident' && token.val === name && !claimed.has(`${token.line}:${token.col}`)
    );
    if (!missed) {
        return null;
    }
    const where = `line ${missed.line}, column ${missed.col}`;
    // The rule that consumed it, if any did: `in` is the enclosing rule's
    // uniquified name, `Designator$12`.
    const consumer = result.trace.find(
        (entry) =>
            entry.type === 'check' &&
            entry.operation === 'exit' &&
            entry.token?.line === missed.line &&
            entry.token?.col === missed.col
    );
    const rule = consumer?.in?.replace(/\$\d+$/, '');
    return rule
        ? `\`${name}\` at ${where} is read by your parser method \`${rule}\`, which this extension does not recognise, so a rename could miss it.`
        : `\`${name}\` at ${where} was never reached by the parser, so a rename could miss it.`;
}

/**
 * Whether the caret is on something this can rename, and what its extent is.
 *
 * A string is a refusal and is shown to the student. Refusing up front is the
 * whole point of `prepareRename`: the alternative is accepting the rename and
 * then producing an edit that silently does less than it looks like it did.
 */
export function prepareRenameAt(
    result: AnalyzeResult,
    position: Position
): Range | RenameRefusal {
    const resolved = resolve(result);
    const found = occurrenceAt(resolved, position.line + 1, position.character + 1);
    if (!found) {
        return 'There is nothing here to rename.';
    }
    if (!resolved.join.bySymbol.has(found.symbol)) {
        // Predeclared names - `int`, `len`, `ord` - and names the compiler
        // could not resolve. Neither has a declaration in this file, so there
        // is nothing a rename could correctly rewrite.
        return `\`${found.name}\` is not declared in this file, so it cannot be renamed here.`;
    }
    const unclaimed = unclaimedOccurrence(result, resolved, found.name);
    if (unclaimed) {
        return unclaimed;
    }
    // The occurrence under the caret, which is what the rename box edits. The
    // declaration's range would put the box on another line.
    return rangeOf(found.name, found.line, found.col);
}

/**
 * Every edit one rename needs: the declaration, and every use that binds to it.
 *
 * This is the feature that cashes in the completeness measurement. Goto-
 * definition being wrong sends the student to the wrong line and they notice
 * immediately; a rename that misses one occurrence leaves a program that
 * still compiles and means something else, and they notice much later. So
 * this is built on the same use list that was measured to account for every
 * identifier token, and it refuses rather than guesses in every case where
 * that list might not be the whole story.
 *
 * Returns a string when the rename is refused.
 */
export function renameAt(
    result: AnalyzeResult,
    uri: string,
    position: Position,
    newName: string
): WorkspaceEdit | RenameRefusal {
    const trimmed = newName.trim();
    if (!IDENT_PATTERN.test(trimmed)) {
        return `\`${trimmed}\` is not a MicroJava identifier: a letter or underscore, then letters, digits or underscores.`;
    }
    if (KEYWORDS.has(trimmed)) {
        return `\`${trimmed}\` is a MicroJava keyword.`;
    }

    const resolved = resolve(result);
    const found = occurrenceAt(resolved, position.line + 1, position.character + 1);
    if (!found) {
        return 'There is nothing here to rename.';
    }
    const symbol = found.symbol;
    const declaration = resolved.join.bySymbol.get(symbol);
    if (!declaration) {
        return `\`${found.name}\` is not declared in this file, so it cannot be renamed here.`;
    }
    const unclaimed = unclaimedOccurrence(result, resolved, symbol.name);
    if (unclaimed) {
        return unclaimed;
    }
    if (trimmed === symbol.name) {
        return { changes: { [uri]: [] } };
    }

    // A name already taken in the same container is a collision the compiler
    // would report as DECL_NAME, and the rename would have produced it. The
    // predeclared names are checked too: they are not in any container's
    // members, but shadowing `len` or `int` is not something to do by
    // accident during a rename.
    const container = declaration.container;
    if (container?.members?.some((member) => member.name === trimmed)) {
        return `\`${container.name}\` already declares \`${trimmed}\`.`;
    }
    if (result.symtab?.predeclared.includes(trimmed)) {
        return `\`${trimmed}\` is predeclared in MicroJava.`;
    }

    const edits: TextEdit[] = [
        { range: rangeOf(declaration.name, declaration.line, declaration.col), newText: trimmed }
    ];
    for (const use of usesOf(resolved.uses, symbol)) {
        edits.push({ range: rangeOf(use.name, use.line, use.col), newText: trimmed });
    }
    return { changes: { [uri]: edits } };
}
