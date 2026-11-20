// Goto-definition, references, hover, rename and semantic tokens over the compiler's resolution.
// Not gated here; `server.ts` applies the milestone gate. See docs/ARCHITECTURE.md
// "Trace model" and "Position conventions".
import {
    Hover,
    Location,
    Position,
    Range,
    SemanticTokens,
    SemanticTokensBuilder,
    SemanticTokensLegend,
    TextEdit,
    WorkspaceEdit,
} from 'vscode-languageserver';

import { AnalyzeResult, SymbolInfo } from '../adapter/protocol';
import { buildTraceTree } from '../adapter/trace';
import { joinAnalysis, joinSymbols, JoinResult, lookup } from '../adapter/join';
import { resolveUses, useAt, usesOf, UseBinding } from '../adapter/useResolution';
import { KEYWORDS } from './completions';
import { compilerRange } from './ranges';

/** A name's extent: 1-based inclusive in, 0-based half-open out. */
function rangeOf(name: string, line: number, col: number): Range {
    return compilerRange(line, col, name.length);
}

function locationOf(uri: string, name: string, line: number, col: number): Location {
    return { uri, range: rangeOf(name, line, col) };
}

/** Both directions of the analysis, computed once per request. */
interface Resolved {
    join: JoinResult;
    uses: UseBinding[];
}

/** One trace tree and one join for both directions; `usesOf` compares symbols by identity, so they must be shared. */
function resolve(result: AnalyzeResult): Resolved {
    const symtab = result.symtab;
    if (!symtab) {
        // The parse crashed before the table could be read; `joinAnalysis` returns the empty join.
        return { join: joinAnalysis(result), uses: [] };
    }
    const tree = buildTraceTree(result.trace);
    const join = joinSymbols(tree, symtab);
    return { join, uses: resolveUses(tree, symtab, join) };
}

/** The identifier under the caret and its symbol; hover and prepareRename need the occurrence's extent, not the declaration's. */
interface Occurrence {
    symbol: SymbolInfo;
    name: string;
    line: number;
    col: number;
}

/**
 * A caret right after a name counts as on it, as in VS Code's own word lookup: double-click and
 * F2 leave the caret there. Only when nothing starts at the caret, so `a|+b` stays `a`, `foo|(` `foo`.
 */
function occurrenceAt(resolved: Resolved, line: number, col: number): Occurrence | null {
    return occurrenceCovering(resolved, line, col) ?? (col > 1 ? occurrenceCovering(resolved, line, col - 1) : null);
}

function occurrenceCovering(resolved: Resolved, line: number, col: number): Occurrence | null {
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

/** Where the symbol under the caret was declared; null off an identifier, for unresolved or predeclared names. */
export function definitionAt(result: AnalyzeResult, uri: string, position: Position): Location | null {
    const resolved = resolve(result);
    const found = occurrenceAt(resolved, position.line + 1, position.character + 1);
    if (!found) {
        return null;
    }
    const declaration = resolved.join.bySymbol.get(found.symbol);
    return declaration ? locationOf(uri, declaration.name, declaration.line, declaration.col) : null;
}

/** Every use of the symbol under the caret, optionally with its declaration. Must be complete: rename builds on it. */
export function referencesAt(
    result: AnalyzeResult,
    uri: string,
    position: Position,
    includeDeclaration: boolean,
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

/** A symbol as MicroJava source, e.g. `int[] arr` or `void Math()`. */
function signatureOf(symbol: SymbolInfo, container: SymbolInfo | null): string {
    const type = symbol.type ?? '?';
    switch (symbol.kind) {
        case 'Meth': {
            // The first `parameterCount` members are the parameters; the rest are locals.
            const parameters = (symbol.members ?? [])
                .slice(0, symbol.parameterCount ?? 0)
                .map((parameter) => `${parameter.type ?? '?'} ${parameter.name}`)
                .join(', ');
            return `${type} ${symbol.name}(${parameters})`;
        }
        case 'Con':
            return `final ${type} ${symbol.name} = ${symbol.value ?? '?'}`;
        case 'Type':
            return `class ${symbol.name}`;
        case 'Prog':
            return `program ${symbol.name}`;
        default:
            return container && container.kind === 'Type'
                ? `${type} ${container.name}.${symbol.name}`
                : `${type} ${symbol.name}`;
    }
}

/** The declaration under the caret, rendered; null exactly where `definitionAt` is. */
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
            value: ['```microjava', signatureOf(found.symbol, declaration.container), '```'].join('\n'),
        },
        // The name under the caret, not the declaration.
        range: rangeOf(found.name, found.line, found.col),
    };
}

/** `IDENT : [a-zA-Z_] [a-zA-Z_0-9]*;` - the grammar's own rule. */
const IDENT_PATTERN = /^[a-zA-Z_][a-zA-Z_0-9]*$/;

const KEYWORD_SET: ReadonlySet<string> = new Set(KEYWORDS);

/** Why a rename was refused, phrased for the student rather than for a log. */
type RenameRefusal = string;

/**
 * Refuses when an `ident` token named `name` is neither a declaration nor a use (e.g. read by
 * a parser method with an unrecognised rule name), since the rename would silently skip it.
 * Checked by name, not symbol: an unclaimed `x` could be any `x`.
 */
function unclaimedOccurrence(result: AnalyzeResult, resolved: Resolved, name: string): RenameRefusal | null {
    const claimed = new Set<string>();
    for (const site of [...resolved.join.bindings, ...resolved.uses]) {
        claimed.add(`${site.line}:${site.col}`);
    }
    const missed = result.tokens.find(
        (token) => token.kind === 'ident' && token.val === name && !claimed.has(`${token.line}:${token.col}`),
    );
    if (!missed) {
        return null;
    }
    const where = `line ${missed.line}, column ${missed.col}`;
    // `in` is the consuming rule's uniquified name, e.g. `Designator$12`.
    const consumer = result.trace.find(
        (entry) =>
            entry.type === 'check' &&
            entry.operation === 'exit' &&
            entry.token?.line === missed.line &&
            entry.token?.col === missed.col,
    );
    const rule = consumer?.in?.replace(/\$\d+$/, '');
    return rule
        ? `\`${name}\` at ${where} is read by your parser method \`${rule}\`, which this extension does not recognise, so a rename could miss it.`
        : `\`${name}\` at ${where} was never reached by the parser, so a rename could miss it.`;
}

/** The occurrence under the caret and its declaration, or why it cannot be renamed. */
function renameTarget(result: AnalyzeResult, resolved: Resolved, position: Position) {
    const found = occurrenceAt(resolved, position.line + 1, position.character + 1);
    if (!found) {
        return 'There is nothing here to rename.';
    }
    const declaration = resolved.join.bySymbol.get(found.symbol);
    if (!declaration) {
        return `\`${found.name}\` is not declared in this file, so it cannot be renamed here.`;
    }
    return unclaimedOccurrence(result, resolved, found.name) ?? { found, declaration };
}

/**
 * Whether the caret is on something this can rename, and its extent.
 * A string is a refusal shown to the student.
 */
export function prepareRenameAt(result: AnalyzeResult, position: Position): Range | RenameRefusal {
    const target = renameTarget(result, resolve(result), position);
    if (typeof target === 'string') {
        return target;
    }
    return rangeOf(target.found.name, target.found.line, target.found.col);
}

/**
 * Edits for the declaration and every use bound to it, or a refusal string. Refuses rather
 * than guesses: a missed occurrence still compiles and silently means something else.
 */
export function renameAt(
    result: AnalyzeResult,
    uri: string,
    position: Position,
    newName: string,
): WorkspaceEdit | RenameRefusal {
    const trimmed = newName.trim();
    if (!IDENT_PATTERN.test(trimmed)) {
        return `\`${trimmed}\` is not a MicroJava identifier: a letter or underscore, then letters, digits or underscores.`;
    }
    if (KEYWORD_SET.has(trimmed)) {
        return `\`${trimmed}\` is a MicroJava keyword.`;
    }

    const resolved = resolve(result);
    const target = renameTarget(result, resolved, position);
    if (typeof target === 'string') {
        return target;
    }
    const { declaration } = target;
    const symbol = target.found.symbol;
    if (trimmed === symbol.name) {
        return { changes: { [uri]: [] } };
    }

    // Same-container collisions would be DECL_NAME; predeclared names are refused too (no accidental shadowing).
    const container = declaration.container;
    if (container?.members?.some((member) => member.name === trimmed)) {
        return `\`${container.name}\` already declares \`${trimmed}\`.`;
    }
    if (result.symtab?.predeclared.includes(trimmed)) {
        return `\`${trimmed}\` is predeclared in MicroJava.`;
    }
    const capture = captureBy(resolved.uses, symbol, container, trimmed);
    if (capture) {
        return capture;
    }
    // A field's container is a class (`Type`) or a singleton (`Var`); `x.f` with `x` unresolved could be it.
    if (container?.kind === 'Type' || container?.kind === 'Var') {
        const unknown = resolved.uses.find((use) => use.kind === 'field' && !use.symbol && use.name === symbol.name);
        if (unknown) {
            return `\`${unknown.name}\` at ${unknown.line}:${unknown.col} belongs to something the compiler could not resolve, so it may be this field; fix that error first.`;
        }
    }

    const edits: TextEdit[] = [
        { range: rangeOf(declaration.name, declaration.line, declaration.col), newText: trimmed },
    ];
    for (const use of usesOf(resolved.uses, symbol)) {
        edits.push({ range: rangeOf(use.name, use.line, use.col), newText: trimmed });
    }
    return { changes: { [uri]: edits } };
}

/**
 * A use whose meaning the rename would change, as a refusal. Same-container clashes are
 * refused before this; what is left is shadowing across the scope chain, in two directions:
 * another `newName` the renamed symbol would now hide, and a use of the renamed symbol that
 * an inner `newName` would now hide.
 */
function captureBy(
    uses: readonly UseBinding[],
    symbol: SymbolInfo,
    container: SymbolInfo | null,
    newName: string,
): RenameRefusal | null {
    for (const use of uses) {
        const at = container ? use.chain.indexOf(container) : -1;
        if (at < 0) {
            continue;
        }
        if (use.symbol === symbol) {
            const inner = use.chain.slice(0, at).find((scope) => lookup(scope, newName));
            if (inner) {
                return `\`${use.name}\` at ${use.line}:${use.col} would then mean \`${inner.name}\`'s own \`${newName}\`.`;
            }
        } else if (use.name === newName) {
            // Unresolved today counts too: the rename would silently make it resolve.
            const current = use.chain.findIndex((scope) => lookup(scope, newName));
            if (current < 0 || at < current) {
                return `\`${newName}\` at ${use.line}:${use.col} would then mean the renamed \`${symbol.name}\`.`;
            }
        }
    }
    return null;
}

/** Standard LSP names, so every theme colours them; the client indexes into these arrays. */
export const SEMANTIC_TOKENS_LEGEND: SemanticTokensLegend = {
    tokenTypes: ['namespace', 'class', 'method', 'property', 'parameter', 'variable'],
    tokenModifiers: ['declaration', 'readonly', 'static'],
};

const DECLARATION = 1 << 0;
const READONLY = 1 << 1;
/** A global: MicroJava's globals are the program's statics. */
const STATIC = 1 << 2;

function tokenTypeOf(symbol: SymbolInfo, container: SymbolInfo | null): [type: string, modifiers: number] {
    const global = container?.kind === 'Prog' ? STATIC : 0;
    switch (symbol.kind) {
        case 'Prog':
            return ['namespace', 0];
        case 'Type':
            return ['class', 0];
        case 'Meth':
            return ['method', 0];
        case 'Con':
            return ['variable', READONLY | global];
        default:
            if (container?.kind === 'Type') {
                return ['property', 0];
            }
            return symbol.parameter ? ['parameter', 0] : ['variable', global];
    }
}

/**
 * Every declared or resolved identifier, classified by the student's symbol table. Unresolved
 * and predeclared names are left out, so the editor's grammar colours them as before.
 */
export function semanticTokensOf(result: AnalyzeResult): SemanticTokens {
    const resolved = resolve(result);
    const sites: { name: string; line: number; col: number; type: string; modifiers: number }[] = [];
    for (const binding of resolved.join.bindings) {
        const [type, modifiers] = tokenTypeOf(binding.symbol, binding.container);
        sites.push({ ...binding, type, modifiers: modifiers | DECLARATION });
    }
    for (const use of resolved.uses) {
        const declaration = use.symbol && resolved.join.bySymbol.get(use.symbol);
        if (declaration) {
            const [type, modifiers] = tokenTypeOf(declaration.symbol, declaration.container);
            sites.push({ ...use, type, modifiers });
        }
    }
    // The builder encodes deltas, so it needs source order.
    sites.sort((left, right) => left.line - right.line || left.col - right.col);
    const builder = new SemanticTokensBuilder();
    for (const site of sites) {
        builder.push(
            site.line - 1,
            site.col - 1,
            site.name.length,
            SEMANTIC_TOKENS_LEGEND.tokenTypes.indexOf(site.type),
            site.modifiers,
        );
    }
    return builder.build();
}
