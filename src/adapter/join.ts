/**
 * Joins the compiler's symbol table (no positions) to declaration sites in the trace.
 * Declarations only; uses are `useResolution.ts`. See docs/ARCHITECTURE.md "Trace model".
 */
import { AnalyzeResult, SymbolInfo, Symtab } from './protocol';
import { buildTraceTree, TraceNode, TraceTree } from './trace';

/** Reference-parser rules inside which an identifier is *declared*; anywhere else it is a use. */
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
    /** Declaration sites the symbol table had no entry for. Normally empty; non-empty signals a broken join. */
    unresolved: DeclarationSite[];
    /** Symbols no declaration site positioned (e.g. inserted by error recovery). Normally empty. */
    unpositioned: SymbolInfo[];
    /** Where each resolved symbol was declared. */
    bySymbol: Map<SymbolInfo, SymbolBinding>;
}

/** Joins a whole analysis; empty without a symtab. */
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
     * The container switches mid-loop: a method's name binds in the program, what follows binds in the method.
     * One frame per open rule node, not recursion: a parser that recurses until StackOverflowError leaves a
     * trace thousands of levels deep.
     */
    const walk = (root: TraceNode, container: SymbolInfo | null): void => {
        const stack = [{ node: root, current: container, next: 0 }];
        while (stack.length > 0) {
            const frame = stack[stack.length - 1];
            const node = frame.node;
            if (frame.next === node.children.length) {
                stack.pop();
                continue;
            }
            const child = node.children[frame.next++];
            const declaring = DECLARATION_RULES.has(node.rule);
            const current = frame.current;
            if (child.type === 'check') {
                if (!declaring) {
                    continue;
                }
                const site = declarationSite(child, node.rule);
                if (!site) {
                    continue;
                }
                // A program's own name is the program object; no outer container.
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
                    frame.current = symbol;
                }
                continue;
            }
            if (child.type === 'custom') {
                stack.push({ node: child, current, next: 0 });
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
 * The identifier a `check` node consumed, if any. `expected` is a label (`"identifier"`), and on
 * `check`'s error path `exit.token` is the *previous* token, hence the `kind` guard.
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

/** A plain name lookup in one container (MicroJava has no block scope, so members are unambiguous). */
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
