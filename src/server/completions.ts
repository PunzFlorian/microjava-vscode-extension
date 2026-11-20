import { CompletionItem, CompletionItemKind, InsertTextFormat } from 'vscode-languageserver';

import { SymbolInfo, Symtab } from '../adapter/protocol';
import { MethodScope, SymbolNode, SymbolPosition } from './symbols';

/** Flat, non-scoped names collected by `SymbolCollector`. */
export interface Symbols {
    variables: string[];
    methods: string[];
    classes: string[];
}

export const KEYWORDS = [
    'program',
    'class',
    'singleton',
    'final',
    'void',
    'if',
    'else',
    'while',
    'break',
    'return',
    'read',
    'print',
    'new',
];

/**
 * Completion items for one document's symbols. Only methods get a snippet: MicroJava has no
 * constructors, so class names are always written bare (`new Node;`).
 */
export function buildCompletions(symbols: Symbols): CompletionItem[] {
    const completions: CompletionItem[] = [];

    symbols.classes.forEach((cls) => {
        completions.push({
            label: cls,
            kind: CompletionItemKind.Class,
            detail: 'Class',
        });
    });

    symbols.methods.forEach((method) => {
        completions.push({
            label: method,
            kind: CompletionItemKind.Method,
            detail: 'Method',
            insertText: `${method}($0)`,
            insertTextFormat: InsertTextFormat.Snippet,
        });
    });

    symbols.variables.forEach((variable) => {
        completions.push({
            label: variable,
            kind: CompletionItemKind.Variable,
            detail: 'Variable',
        });
    });

    KEYWORDS.forEach((keyword) => {
        completions.push({
            label: keyword,
            kind: CompletionItemKind.Keyword,
            detail: 'Keyword',
        });
    });

    return completions;
}

/** What scoped completion merges: the student's last good symbol table and ANTLR on the buffer as it is now. */
export interface ScopedInput {
    symtab: Symtab;
    /** ANTLR's top-level declarations, current buffer. */
    outline: SymbolNode[];
    /** ANTLR's methods, current buffer. */
    methods: MethodScope[];
    caret: SymbolPosition;
    /** The caret's line up to the caret. */
    linePrefix: string;
}

/** The designator before a trailing `.` plus the partial name typed after it, e.g. `list[i].ma`. */
const MEMBER_ACCESS = /([A-Za-z]\w*(?:\s*\[[^[\]]*\])*(?:\s*\.\s*[A-Za-z]\w*(?:\s*\[[^[\]]*\])*)*)\s*\.\s*\w*$/;

/** Predeclared names that are called. */
const PREDECLARED_CALLS = new Set(['chr', 'ord', 'len']);

/**
 * Scope-aware completion. Scopes come from the compiler: methods are global in MicroJava, so
 * the chain is the caret's method, then the program (`Tab.find`); fields only after a `.`.
 * Where the caret is comes from ANTLR, and names declared since the last good analysis are
 * added from it. Matching is by name only, so a stale table never misplaces anything.
 */
export function scopedCompletions(input: ScopedInput): CompletionItem[] {
    const program = mergeByName(input.symtab.program?.members ?? [], input.outline.map(fromOutline));
    const method = enclosingMethod(input.methods, input.caret);
    const compiledMethod = method ? program.find((s) => s.name === method.name && s.kind === 'Meth') : undefined;
    const locals = method
        ? mergeByName(
              compiledMethod?.members ?? [],
              method.locals.map((l) => variable(l.name, l.type, l.parameter)),
          )
        : [];
    const scopes = [locals, program];

    const access = MEMBER_ACCESS.exec(input.linePrefix);
    if (access) {
        return (fieldsAfter(access[1], scopes, program) ?? []).map((field) =>
            itemFor(field, '0', CompletionItemKind.Field),
        );
    }

    const seen = new Set<string>();
    const items: CompletionItem[] = [];
    scopes.forEach((scope, depth) => {
        for (const symbol of scope) {
            if (!seen.has(symbol.name)) {
                seen.add(symbol.name);
                items.push(itemFor(symbol, String(depth)));
            }
        }
    });
    for (const name of input.symtab.predeclared) {
        if (!seen.has(name)) {
            items.push(
                PREDECLARED_CALLS.has(name)
                    ? {
                          label: name,
                          kind: CompletionItemKind.Function,
                          detail: 'predeclared',
                          sortText: `2${name}`,
                          insertText: `${name}($0)`,
                          insertTextFormat: InsertTextFormat.Snippet,
                      }
                    : { label: name, kind: CompletionItemKind.Keyword, detail: 'predeclared', sortText: `2${name}` },
            );
        }
    }
    KEYWORDS.forEach((keyword) =>
        items.push({ label: keyword, kind: CompletionItemKind.Keyword, detail: 'Keyword', sortText: `3${keyword}` }),
    );
    return items;
}

/**
 * Without the compiler's table (below `tab`, or before a good analysis): the flat list, but
 * after a `.` the fields ANTLR's own declarations give, since every name but those is wrong there.
 */
export function fallbackCompletions(symbols: Symbols, input: Omit<ScopedInput, 'symtab'>): CompletionItem[] {
    return MEMBER_ACCESS.test(input.linePrefix)
        ? scopedCompletions({ ...input, symtab: { predeclared: [], program: null } })
        : buildCompletions(symbols);
}

/** Methods follow one another, so the caret's method is the last one starting before it. */
function enclosingMethod(methods: readonly MethodScope[], caret: SymbolPosition): MethodScope | undefined {
    let found: MethodScope | undefined;
    for (const method of methods) {
        const { line, character } = method.start;
        if (line < caret.line || (line === caret.line && character < caret.character)) {
            found = method;
        }
    }
    return found;
}

/**
 * The compiler's symbols, then the parsed ones it has not seen yet. A variable whose type was
 * edited since (`Node n;` -> `Tree n;`) is the parsed one: the last good table can be old.
 */
function mergeByName(compiled: readonly SymbolInfo[], parsed: readonly SymbolInfo[]): SymbolInfo[] {
    const byName = new Map(parsed.map((s) => [s.name, s]));
    const merged = compiled.map((symbol) => {
        const now = byName.get(symbol.name);
        // Not a singleton: its compiled type is not written in the source, and only the compiler knows its fields' details.
        const retyped =
            now &&
            symbol.kind === 'Var' &&
            now.kind === 'Var' &&
            !symbol.members &&
            !now.members &&
            now.type &&
            now.type.replace(/\s/g, '') !== symbol.type;
        return retyped ? now : symbol;
    });
    const names = new Set(compiled.map((s) => s.name));
    return [...merged, ...parsed.filter((s) => !names.has(s.name))];
}

function variable(name: string, type: string, parameter = false): SymbolInfo {
    return { name, kind: 'Var', type, level: 1, ...(parameter ? { parameter } : {}) };
}

/** An ANTLR declaration in the compiler's shape: a singleton is a variable of an unnamed class. */
function fromOutline(node: SymbolNode): SymbolInfo {
    const members = node.children.map(fromOutline);
    switch (node.kind) {
        case 'class':
            return { name: node.name, kind: 'Type', type: node.name, level: 0, members };
        case 'singleton':
            return { name: node.name, kind: 'Var', type: 'class', level: 0, members };
        case 'method':
            return { name: node.name, kind: 'Meth', type: node.detail ?? 'void', level: 0 };
        case 'constant':
            return { name: node.name, kind: 'Con', type: node.detail ?? null, level: 0 };
        default:
            return variable(node.name, node.detail ?? '', false);
    }
}

/** The fields a `designator.` can name, or null when its type is not a class. */
function fieldsAfter(
    designator: string,
    scopes: readonly SymbolInfo[][],
    program: readonly SymbolInfo[],
): SymbolInfo[] | null {
    // `a[i + b.c].d` -> `a[].d`: what is inside an index does not matter, only how many there are.
    const segments = designator
        .replace(/\[[^[\]]*\]/g, '[]')
        .replace(/\s/g, '')
        .split('.');
    let fields: readonly SymbolInfo[] | null = null;
    for (const segment of segments) {
        const name = segment.replace(/\[\]/g, '');
        const indexes = (segment.length - name.length) / 2;
        const symbol: SymbolInfo | undefined =
            fields === null
                ? scopes.map((scope) => scope.find((s) => s.name === name)).find(Boolean)
                : fields.find((s) => s.name === name);
        if (symbol?.kind !== 'Var') {
            return null;
        }
        const type: string = symbol.type ?? '';
        if (indexes === 0 && symbol.members) {
            fields = symbol.members; // a singleton
            continue;
        }
        if (!type.endsWith('[]'.repeat(indexes))) {
            return null;
        }
        const element: string = type.slice(0, type.length - 2 * indexes);
        const owner: SymbolInfo | undefined = program.find((s) => s.kind === 'Type' && s.name === element);
        if (!owner?.members) {
            return null;
        }
        fields = owner.members;
    }
    return fields ? [...fields] : null;
}

function itemFor(symbol: SymbolInfo, sortGroup: string, kind?: CompletionItemKind): CompletionItem {
    const base = { label: symbol.name, sortText: `${sortGroup}${symbol.name}` };
    switch (symbol.kind) {
        case 'Con':
            return {
                ...base,
                kind: CompletionItemKind.Constant,
                detail: `final ${symbol.type ?? ''}${constantValue(symbol)}`,
            };
        case 'Type':
            return { ...base, kind: CompletionItemKind.Class, detail: 'class' };
        case 'Meth':
            return {
                ...base,
                kind: CompletionItemKind.Method,
                detail: signatureOf(symbol),
                insertText: `${symbol.name}($0)`,
                insertTextFormat: InsertTextFormat.Snippet,
            };
        default:
            return symbol.members
                ? { ...base, kind: CompletionItemKind.Module, detail: 'singleton' }
                : {
                      ...base,
                      kind: kind ?? CompletionItemKind.Variable,
                      detail: symbol.parameter ? `${symbol.type} (parameter)` : (symbol.type ?? undefined),
                  };
    }
}

function constantValue(symbol: SymbolInfo): string {
    if (symbol.value === undefined) {
        return '';
    }
    return symbol.type === 'char' ? ` = '${String.fromCharCode(symbol.value)}'` : ` = ${symbol.value}`;
}

/** `int max(int a, int b)`; only the return type when the parameters are not known (parsed, not compiled). */
function signatureOf(method: SymbolInfo): string {
    if (method.parameterCount === undefined) {
        return `${method.type ?? 'void'} ${method.name}(…)`;
    }
    const parameters = (method.members ?? []).slice(0, method.parameterCount).map((p) => `${p.type} ${p.name}`);
    return `${method.type ?? 'void'} ${method.name}(${parameters.join(', ')})`;
}
