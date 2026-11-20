import { TraceEntry, TraceToken } from '../../../adapter/protocol';

/**
 * Deeper than the walkers' old recursion survived: a parser recursing until StackOverflowError
 * left 8,400 levels with the adapter's default stack, and a bigger -Xss leaves more.
 */
export const DEPTH = 50_000;

const token = (val: string, line: number, col: number): TraceToken => ({
    kind: val === 'program' ? 'program' : 'ident',
    line,
    col,
    numVal: 0,
    val,
});

/**
 * `program P`, then `Expr` nested `depth` levels, and at the bottom `VarDecl` declaring `x`
 * (2:5) and a `Designator` using it (3:5). Balanced: every rule closes.
 */
export function deepTrace(depth = DEPTH): TraceEntry[] {
    const entries: TraceEntry[] = [];
    const rule = (
        name: string,
        parent: string | null,
        type: TraceEntry['type'],
        from: TraceToken,
        to: TraceToken,
        inside: () => void = () => undefined,
    ): void => {
        const params = type === 'check' ? { expected: 'identifier' } : undefined;
        entries.push({ in: parent, name, type, params, operation: 'enter', laToken: from, token: null });
        inside();
        entries.push({ in: parent, name, type, params, operation: 'exit', laToken: to, token: to });
    };
    const declared = token('x', 2, 5);
    const used = token('x', 3, 5);
    const inner = `Expr$${depth - 1}`;

    rule('Program$0', null, 'custom', token('program', 1, 1), used, () => {
        rule('check$0', 'Program$0', 'check', token('P', 1, 9), token('P', 1, 9));
        for (let i = 0; i < depth; i++) {
            entries.push({
                in: i === 0 ? 'Program$0' : `Expr$${i - 1}`,
                name: `Expr$${i}`,
                type: 'custom',
                operation: 'enter',
                laToken: declared,
                token: null,
            });
        }
        rule('VarDecl$0', inner, 'custom', declared, declared, () =>
            rule('check$1', 'VarDecl$0', 'check', declared, declared),
        );
        rule('Designator$0', inner, 'custom', used, used, () => rule('check$2', 'Designator$0', 'check', used, used));
        for (let i = depth - 1; i >= 0; i--) {
            entries.push({
                in: i === 0 ? 'Program$0' : `Expr$${i - 1}`,
                name: `Expr$${i}`,
                type: 'custom',
                operation: 'exit',
                laToken: used,
                token: used,
            });
        }
    });
    return entries;
}
