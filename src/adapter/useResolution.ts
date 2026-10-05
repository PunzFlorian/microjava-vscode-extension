/**
 * Resolves a *use* of an identifier to the declaration it binds to.
 *
 * `join.ts` answers the other end - "where was this symbol declared" - which
 * is what an outline or a hover of a declaration needs. Goto-definition needs
 * this direction: the student clicks a name in an expression and the editor
 * has to find the one declaration it refers to. `test.mj` shadows `arr` (a
 * global `int[]`, a local `Inner[]` inside `Math`), so a plain name lookup
 * lands on the wrong one.
 *
 * Measured before it was built, in the use-resolution spike (slice
 * `dadd0816`): 109 of 109 uses resolved on every fixture the compiler
 * accepted, shadowing included, and every identifier token in those fixtures
 * is accounted for as either a declaration or a use - 108/108, 30/30, 14/14.
 * That completeness is what makes a *references* list complete rather than
 * best-effort, which is the difference between rename being safe and rename
 * silently dropping an occurrence.
 *
 * Deliberately built *on top of* `joinSymbols` rather than re-walking the
 * trace beside it. A second walk would be a second implementation of the
 * container logic that was measured at 100%, free to drift from it.
 */
import { AnalyzeResult, SymbolInfo, Symtab } from './protocol';
import { buildTraceTree, TraceNode, TraceTree } from './trace';
import { joinSymbols, JoinResult, SCOPE_RULES, SymbolBinding } from './join';

/** `check` records what it expected as a *label*, so `ident` reads as this. */
const IDENT_LABEL = 'identifier';

/**
 * Rules inside which an identifier is being *used*, and what kind of use it is.
 *
 * Measured on `test.json`, the only fixture carrying every shape: 58
 * `Designator`, 18 `Type`, 3 `Factor`, and no other rule consumes an
 * identifier that is not a declaration.
 *
 * `Designator` is the only one needing a scope chain. `Type` (`Inner in;`) and
 * `Factor` (`new Inner`) both name a *type*, which is program-level or
 * predeclared - no chain, no ambiguity.
 *
 * These are the reference parser's method names, the same coupling
 * `DECLARATION_RULES` already has. A student who renames a rule loses use
 * resolution for it, and the tracing probe already reports that class of
 * divergence.
 */
export const USE_RULES: ReadonlyMap<string, 'value' | 'type'> = new Map([
    ['Designator', 'value' as const],
    ['Type', 'type' as const],
    ['Factor', 'type' as const],
]);

export type UseKind = 'base' | 'field' | 'type';

/**
 * How a use resolved.
 *
 * `predeclared` is a real answer and not a failure: `int`, `len` and `ord`
 * exist with no declaration site, so there is nowhere to jump and the editor
 * must say so rather than jump somewhere wrong.
 */
export type UseResolution = 'scope-chain' | 'field' | 'program-type' | 'predeclared' | 'unresolved';

export interface UseSite {
    name: string;
    /** 1-based, as the compiler counts. */
    line: number;
    col: number;
    kind: UseKind;
    /** The rule the ident sat directly inside. */
    rule: string;
}

export interface UseBinding extends UseSite {
    /** Null when nothing in scope carried the name, and for anything predeclared. */
    symbol: SymbolInfo | null;
    via: UseResolution;
    /** The containers searched, innermost first. */
    chain: SymbolInfo[];
}

interface Ident {
    name: string;
    line: number;
    col: number;
}

/**
 * The identifier a `check` node consumed, if it consumed one at all.
 *
 * Two guards, the same two `join.ts`'s `declarationSite` carries and
 * load-bearing for the same reasons. `expected` is the token kind's *label*,
 * so an identifier reads as `"identifier"` and filtering on `"ident"` finds
 * nothing at all. And `check(k)` is `if (sym == k) scan(); else error(...)`,
 * so on the error path it consumed nothing and `exit.token` is the *previous*
 * token - taking it would report a use at a confidently wrong position, which
 * is worse for an editor than reporting none.
 */
function consumedIdent(node: TraceNode): Ident | null {
    const expected = node.enter?.params?.expected ?? node.exit?.params?.expected;
    if (expected !== IDENT_LABEL) {
        return null;
    }
    const token = node.exit?.token;
    if (!token || token.kind !== 'ident' || !token.val) {
        return null;
    }
    return { name: token.val, line: token.line, col: token.col };
}

/**
 * Maps each scope-opening trace node to the symbol it opened.
 *
 * Read off the join's own bindings rather than recomputed: a `MethodDecl`'s
 * name-check binds to the method symbol, and that check node's parent *is* the
 * `MethodDecl` node. So the join has already done this work and this indexes
 * it, which is why the two cannot disagree.
 */
function scopeSymbols(bindings: readonly SymbolBinding[]): Map<TraceNode, SymbolInfo> {
    const out = new Map<TraceNode, SymbolInfo>();
    for (const binding of bindings) {
        if (!SCOPE_RULES.has(binding.rule)) {
            continue;
        }
        const scopeNode = binding.node.parent;
        if (scopeNode && !out.has(scopeNode)) {
            out.set(scopeNode, binding.symbol);
        }
    }
    return out;
}

/**
 * The containers a name at this node is looked up in, innermost first.
 *
 * MicroJava has no block-level scope - a method's locals sit between its
 * signature and its block - so this is at most `[method, program]`. Walking
 * the trace's own nesting is what makes that true without assuming it.
 */
function containerChain(node: TraceNode, scopes: Map<TraceNode, SymbolInfo>): SymbolInfo[] {
    const chain: SymbolInfo[] = [];
    for (let at: TraceNode | null = node; at; at = at.parent) {
        const symbol = scopes.get(at);
        if (symbol) {
            chain.push(symbol);
        }
    }
    return chain;
}

function memberNamed(container: SymbolInfo | null, name: string): SymbolInfo | null {
    return container?.members?.find((member) => member.name === name) ?? null;
}

/** `Inner[]` names the class `Inner`; the array-ness is not part of the name. */
function elementTypeName(type: string | null): string | null {
    return type ? type.replace(/(\[\])+$/, '') : null;
}

/** A type name resolves to a program-level class, or to nothing at all. */
function classNamed(program: SymbolInfo | null, name: string | null): SymbolInfo | null {
    if (!name) {
        return null;
    }
    const found = memberNamed(program, name);
    return found && found.kind === 'Type' ? found : null;
}

/**
 * Every use in the analysis, in source order.
 *
 * `join` is accepted rather than computed because the caller usually has one
 * already: `resolution.ts` needs the declaration direction for the same
 * request, and joining twice over a 2000-entry trace to answer one hover is
 * work nobody asked for. Passing it in is also what keeps the two directions
 * agreeing - `usesOf` compares symbols by identity, so both sides have to be
 * looking at the same `Symtab` graph, which they are only because the join
 * binds to its objects rather than copying them.
 */
export function resolveUses(
    tree: TraceTree,
    symtab: Symtab,
    join: JoinResult = joinSymbols(tree, symtab)
): UseBinding[] {
    const program = symtab.program;
    const predeclared = new Set(symtab.predeclared);
    const scopes = scopeSymbols(join.bindings);
    const out: UseBinding[] = [];

    const resolveType = (rule: string, ident: Ident): void => {
        const symbol = classNamed(program, ident.name);
        out.push({
            ...ident,
            kind: 'type',
            rule,
            symbol,
            via: symbol ? 'program-type' : predeclared.has(ident.name) ? 'predeclared' : 'unresolved',
            chain: program ? [program] : [],
        });
    };

    const visit = (node: TraceNode): void => {
        const useKind = USE_RULES.get(node.rule);
        if (useKind) {
            // A Designator's idents arrive in source order: the base first,
            // then one per `.field`. Each field is looked up in the type of
            // the ident before it, so the order *is* the resolution.
            let previous: SymbolInfo | null = null;
            let seen = 0;

            for (const child of node.children) {
                if (child.type !== 'check') {
                    continue;
                }
                const ident = consumedIdent(child);
                if (!ident) {
                    continue;
                }
                const isBase = seen === 0;
                seen += 1;

                if (useKind === 'type') {
                    resolveType(node.rule, ident);
                    continue;
                }

                if (isBase) {
                    const chain = containerChain(node, scopes);
                    let symbol: SymbolInfo | null = null;
                    for (const container of chain) {
                        symbol = memberNamed(container, ident.name);
                        if (symbol) {
                            break;
                        }
                    }
                    previous = symbol;
                    out.push({
                        ...ident,
                        kind: 'base',
                        rule: node.rule,
                        symbol,
                        via: symbol ? 'scope-chain' : predeclared.has(ident.name) ? 'predeclared' : 'unresolved',
                        chain,
                    });
                    continue;
                }

                const owner = classNamed(program, elementTypeName(previous?.type ?? null));
                const symbol = memberNamed(owner, ident.name);
                previous = symbol;
                out.push({
                    ...ident,
                    kind: 'field',
                    rule: node.rule,
                    symbol,
                    via: symbol ? 'field' : 'unresolved',
                    chain: owner ? [owner] : [],
                });
            }
        }
        node.children.forEach(visit);
    };

    tree.roots.forEach(visit);
    return out;
}

/**
 * Every use in an analysis, bound to its declaration.
 *
 * A null symtab - the parse crashed before the table could be read - resolves
 * nothing, rather than resolving every use to "not found".
 */
export function resolveAnalysis(result: AnalyzeResult): UseBinding[] {
    if (!result.symtab) {
        return [];
    }
    return resolveUses(buildTraceTree(result.trace), result.symtab);
}

/**
 * The use at a position, if the position is inside one.
 *
 * A goto-definition request arrives as a caret, not as a name, so the caret
 * has to be turned back into the use it sits in. A use's extent is its own
 * text: the token positions are the compiler's, and its length is the name's.
 * `col` is 1-based and inclusive, so the last column a name occupies is
 * `col + name.length - 1`.
 */
export function useAt(uses: readonly UseBinding[], line: number, col: number): UseBinding | null {
    return (
        uses.find((use) => use.line === line && col >= use.col && col <= use.col + use.name.length - 1) ?? null
    );
}

/**
 * Every use that binds to one symbol.
 *
 * The inverse of the resolution, and complete rather than best-effort because
 * the use list is: every identifier token in a fixture is either a declaration
 * or a use, measured. That is what licenses offering `references` and rename
 * at all - a partial list would silently drop occurrences.
 */
export function usesOf(uses: readonly UseBinding[], symbol: SymbolInfo): UseBinding[] {
    return uses.filter((use) => use.symbol === symbol);
}
