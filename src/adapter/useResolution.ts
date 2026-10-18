/**
 * Resolves a *use* of an identifier to the declaration it binds to (the inverse of `join.ts`).
 * Built on `joinSymbols` so the two directions cannot drift. See docs/ARCHITECTURE.md "Trace model".
 */
import { AnalyzeResult, SymbolInfo, Symtab } from './protocol';
import { buildTraceTree, TraceNode, TraceTree } from './trace';
import { consumedIdent, Ident, joinSymbols, JoinResult, lookup, SCOPE_RULES, SymbolBinding } from './join';

/**
 * Reference-parser rules inside which an identifier is *used* (no other rule consumes a non-declaration ident).
 * Only `Designator` needs a scope chain; `Type`/`Factor` name a program-level or predeclared type.
 */
const USE_RULES: ReadonlyMap<string, 'value' | 'type'> = new Map([
    ['Designator', 'value' as const],
    ['Type', 'type' as const],
    ['Factor', 'type' as const],
]);

type UseKind = 'base' | 'field' | 'type';

/** How a use resolved. `predeclared` (`int`, `len`) is an answer, not a failure: there is just no site. */
export type UseResolution = 'scope-chain' | 'field' | 'program-type' | 'predeclared' | 'unresolved';

interface UseSite {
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

/** Maps each scope-opening trace node to its symbol, read off the join (a name-check's parent is the scope node). */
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

/** The containers a name at this node is looked up in, innermost first (in practice `[method, program]`). */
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

/** `Inner[]` names the class `Inner`; the array-ness is not part of the name. */
function elementTypeName(type: string | null): string | null {
    return type ? type.replace(/(\[\])+$/, '') : null;
}

/** A type name resolves to a program-level class, or to nothing at all. */
function classNamed(program: SymbolInfo | null, name: string | null): SymbolInfo | null {
    if (!name) {
        return null;
    }
    const found = lookup(program, name);
    return found && found.kind === 'Type' ? found : null;
}

/**
 * Every use in the analysis, in source order.
 * Pass the caller's `join`: `usesOf` compares symbols by identity, so both directions must share one Symtab graph.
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
            // Idents arrive base first, then one per `.field`; each field is looked up in the previous one's type.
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
                        symbol = lookup(container, ident.name);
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

                // A singleton is a Var whose unnamed class type carries the fields itself.
                const owner = previous?.kind === 'Var' && previous.members
                    ? previous
                    : classNamed(program, elementTypeName(previous?.type ?? null));
                const symbol = lookup(owner, ident.name);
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

/** Every use in an analysis, bound to its declaration; nothing (not "all unresolved") without a symtab. */
export function resolveAnalysis(result: AnalyzeResult): UseBinding[] {
    if (!result.symtab) {
        return [];
    }
    return resolveUses(buildTraceTree(result.trace), result.symtab);
}

/** The use at a caret position (1-based, inclusive columns), if any. */
export function useAt(uses: readonly UseBinding[], line: number, col: number): UseBinding | null {
    return (
        uses.find((use) => use.line === line && col >= use.col && col <= use.col + use.name.length - 1) ?? null
    );
}

/** Every use that binds to one symbol; complete, which is what makes rename safe. */
export function usesOf(uses: readonly UseBinding[], symbol: SymbolInfo): UseBinding[] {
    return uses.filter((use) => use.symbol === symbol);
}
