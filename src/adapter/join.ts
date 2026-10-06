/**
 * Joins the compiler's symbol table to source positions, through the trace.
 *
 * `ssw.mj.symtab.Obj` carries no position at all, so every feature that needs
 * to point at a declaration - goto-definition, references, hover, rename,
 * scope-aware completion - depends on this join. The trace carries source
 * structure but no resolution; `Tab` carries resolution but no positions.
 * Walking the trace and looking each declared name up in the container the
 * trace implies gives both, and gives scope handling for free.
 *
 * The algorithm is the tab-join spike's, unchanged. It was measured at 100% in
 * both directions on eight fixtures, three of them deliberately damaged: every
 * declaration site resolved to the right `Obj`, and every `Obj` got a position.
 *
 * It is deliberately *simpler* than the one originally planned. Correlating on
 * `(rule, name, scope open/close order)` is impossible: `TracingClassLoader`
 * instruments only `ssw.mj.impl.Parser`, so `Tab.openScope()` and
 * `closeScope()` produce no trace entries whatsoever. Scope comes from the
 * trace's own rule nesting instead, and needs no ordering assumption.
 *
 * Scope: **declarations only**. Resolving a *use* to its declaration needs a
 * scope-chain lookup that this spike did not measure, so references and
 * goto-definition-from-a-use are not built here.
 */
import { AnalyzeResult, SymbolInfo, Symtab } from './protocol';
import { buildTraceTree, TraceNode, TraceTree } from './trace';

/**
 * Rules inside which an identifier is being *declared*.
 *
 * An ident anywhere else - inside `Type`, `Designator`, `Factor` - is a use.
 * The `in` link separates the two for free, so no lookahead is needed.
 *
 * These are the reference parser's method names. A student who renames a rule
 * method loses the join for that rule, which is the same coupling the tracing
 * probe already reports on.
 */
const DECLARATION_RULES = new Set([
    'Program',
    'ConstDecl',
    'GlobalVarDecl',
    'VarDecl',
    'ClassDecl',
    'SingletonDecl',
    'MethodDecl',
    'FormPars',
]);

/**
 * Rules that open a scope: their own name binds in the enclosing container,
 * and everything after it binds inside the symbol that name resolved to.
 */
export const SCOPE_RULES = new Set(['Program', 'ClassDecl', 'SingletonDecl', 'MethodDecl']);

/** `check` records what it expected as a *label*, so `ident` reads as this. */
const IDENT_LABEL = 'identifier';

/** A place in the source where the parser consumed a declared name. */
export interface DeclarationSite {
    name: string;
    /** 1-based, as the compiler counts. */
    line: number;
    col: number;
    /** The declaration rule the ident sat directly inside. */
    rule: string;
    /** The `check` node it came from. */
    node: TraceNode;
}

export interface SymbolBinding extends DeclarationSite {
    symbol: SymbolInfo;
    /** The symbol this one was declared in; null for the program itself. */
    container: SymbolInfo | null;
}

export interface JoinResult {
    bindings: SymbolBinding[];
    /**
     * Declaration sites the symbol table had no entry for.
     *
     * Expected to be empty. A non-empty list means the parse got far enough to
     * consume a name that never made it into `Tab` - worth surfacing rather
     * than dropping, because it is how a broken join would first show itself.
     */
    unresolved: DeclarationSite[];
    /**
     * Symbols no declaration site positioned.
     *
     * Normally empty: the adapter already filters the synthetic `<clinit>`,
     * which is the one symbol the compiler creates with no ident token. On
     * badly damaged input the recovering parser can insert a symbol from a
     * token that carries no name, and that lands here rather than being given
     * an invented position.
     */
    unpositioned: SymbolInfo[];
    /** Where each resolved symbol was declared. */
    bySymbol: Map<SymbolInfo, SymbolBinding>;
}

/**
 * Joins a whole analysis.
 *
 * A null symtab means the parse crashed before the symbol table could be read.
 * There is nothing to join then - not an empty program, which would claim the
 * compiler looked and found none.
 */
export function joinAnalysis(result: AnalyzeResult): JoinResult {
    if (!result.symtab) {
        return emptyJoin();
    }
    return joinSymbols(buildTraceTree(result.trace), result.symtab);
}

function emptyJoin(): JoinResult {
    return { bindings: [], unresolved: [], unpositioned: [], bySymbol: new Map() };
}

export function joinSymbols(tree: TraceTree, symtab: Symtab): JoinResult {
    const program = symtab.program;
    const bindings: SymbolBinding[] = [];
    const unresolved: DeclarationSite[] = [];
    const positioned = new Set<SymbolInfo>();

    const bind = (site: DeclarationSite, symbol: SymbolInfo, container: SymbolInfo | null): void => {
        bindings.push({ ...site, symbol, container });
        positioned.add(symbol);
    };

    /**
     * Walks one rule node, carrying the container its declarations resolve in.
     *
     * The container is updated *mid-loop* on purpose: a `MethodDecl`'s own name
     * belongs to the program, while everything after it - parameters, locals -
     * belongs to the method. Children arrive in source order, so a single pass
     * gets this right without looking ahead.
     */
    const walk = (node: TraceNode, container: SymbolInfo | null): void => {
        const declaring = DECLARATION_RULES.has(node.rule);
        let current = container;

        for (const child of node.children) {
            if (child.type === 'check') {
                if (!declaring) {
                    continue;
                }
                const site = declarationSite(child, node.rule);
                if (!site) {
                    continue;
                }
                // A program's own name is the program object; there is no outer
                // container to look it up in.
                if (node.rule === 'Program') {
                    if (program) {
                        bind(site, program, null);
                    } else {
                        unresolved.push(site);
                    }
                    continue;
                }
                const symbol = lookup(current, site.name);
                if (!symbol) {
                    unresolved.push(site);
                    continue;
                }
                bind(site, symbol, current);
                if (SCOPE_RULES.has(node.rule)) {
                    current = symbol;
                }
                continue;
            }
            if (child.type === 'custom') {
                walk(child, current);
            }
        }
    };

    for (const root of tree.roots) {
        if (root.type === 'custom') {
            walk(root, root.rule === 'Program' ? program : null);
        }
    }

    const bySymbol = new Map<SymbolInfo, SymbolBinding>();
    for (const binding of bindings) {
        if (!bySymbol.has(binding.symbol)) {
            bySymbol.set(binding.symbol, binding);
        }
    }

    return {
        bindings,
        unresolved,
        unpositioned: allSymbols(program).filter((symbol) => !positioned.has(symbol)),
        bySymbol,
    };
}

/** An identifier token a `check` node consumed. */
export interface Ident {
    name: string;
    line: number;
    col: number;
}

/**
 * The identifier a `check` node consumed, if it consumed one.
 *
 * Two load-bearing guards: `expected` is the token's *label* (`"identifier"`,
 * not `"ident"`), and on `check`'s error path nothing was consumed, so
 * `exit.token` is the previous token - a confidently wrong position.
 */
export function consumedIdent(node: TraceNode): Ident | null {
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

function declarationSite(node: TraceNode, rule: string): DeclarationSite | null {
    const ident = consumedIdent(node);
    return ident && { ...ident, rule, node };
}

/**
 * A plain name lookup in one container.
 *
 * MicroJava has no block-level scope - a method's locals sit between its
 * parameter list and its block - so a container's members are unambiguous and
 * no scope chain is needed here.
 */
export function lookup(container: SymbolInfo | null, name: string): SymbolInfo | null {
    return container?.members?.find((member) => member.name === name) ?? null;
}

function allSymbols(root: SymbolInfo | null): SymbolInfo[] {
    if (!root) {
        return [];
    }
    const out: SymbolInfo[] = [];
    const visit = (symbol: SymbolInfo): void => {
        out.push(symbol);
        symbol.members?.forEach(visit);
    };
    visit(root);
    return out;
}
