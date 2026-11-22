// The bytecode view's content: the code the student's own compiler generated for one buffer,
// as their handout `Decoder` lists it, grouped by method. Plain data, no `vscode` import, so it
// is unit-testable; bytecodeDocument.ts shows it beside the source. See docs/ARCHITECTURE.md
// "Bytecode view".
import { BytecodeMethod, BytecodeResponse } from '../shared/tier';

/** One method's block in the listing; lines are 0-based. */
export interface ListedMethod {
    name: string;
    /** The line with the method's name. */
    header: number;
    /** Its last instruction's line. */
    last: number;
    /** The name in the source, 0-based; null for the static initialiser and while the source has moved on. */
    at: BytecodeMethod['at'];
}

export interface BytecodeListing {
    text: string;
    methods: ListedMethod[];
}

/** What the compiler inserts ahead of the first method; not in the symbol table, so it has no name of its own. */
const INITIALISER = '<clinit>';

/** Where a `call` lands, read off the Decoder's `call -8 (=0)`. */
const CALL = /^call -?\d+ \(=(\d+)\)$/;

export function bytecodeListing(fileName: string, response: BytecodeResponse): BytecodeListing {
    if ('unavailable' in response) {
        return message(response.unavailable);
    }
    if ('pending' in response) {
        return message('Waiting for your compiler to analyse this file…');
    }
    const { code } = response;
    if ('error' in code) {
        return message(`Your Code class or the Decoder threw while listing the code: ${code.error}`);
    }
    if (code.instructions.length === 0) {
        return message(`Your compiler generated no code for ${fileName} yet (Code.pc is ${code.pc}).`);
    }

    const lines = [
        `// ${fileName}, as your own compiler generated it: ${code.pc} bytes, ${code.mainpc < 0 ? 'no main' : `main starts at ${code.mainpc}`}.`,
    ];
    if (response.errorCount > 0) {
        const errors = response.errorCount === 1 ? '1 error' : `${response.errorCount} errors`;
        lines.push(`// Your compiler reported ${errors}, so this code is probably incomplete.`);
    }
    lines.push('// Ctrl+click (Cmd+click) a method name to go to its source.');

    const starts = [...response.methods].sort((left, right) => left.adr - right.adr);
    const first = code.instructions[0].adr;
    if (starts.length === 0 || starts[0].adr > first) {
        starts.unshift({ name: INITIALISER, adr: first, at: null });
    }
    const nameAt = new Map(starts.map((method) => [method.adr, method.name]));
    const width = String(code.instructions[code.instructions.length - 1].adr).length;

    const methods: ListedMethod[] = [];
    let next = 0;
    for (const instruction of code.instructions) {
        // A loop: methods that share an address (an `adr` never set leaves them all at 0) each get
        // a header, the earlier ones with no code under them, which is itself the hint.
        while (next < starts.length && instruction.adr >= starts[next].adr) {
            const method = starts[next++];
            lines.push('');
            methods.push({ name: method.name, header: lines.length, last: lines.length, at: method.at });
            lines.push(method.name === INITIALISER ? `${INITIALISER}  (static initialisation)` : method.name);
        }
        const target = CALL.exec(instruction.text);
        const callee = target ? nameAt.get(Number(target[1])) : undefined;
        lines.push(
            `  ${String(instruction.adr).padStart(width)}: ${instruction.text}${callee ? `   → ${callee}` : ''}`,
        );
        if (methods.length > 0) {
            methods[methods.length - 1].last = lines.length - 1;
        }
    }
    return { text: lines.join('\n') + '\n', methods };
}

/** The method a caret (0-based) in the source is in: the last one whose name starts on or before its line. */
export function methodAt(listing: BytecodeListing, line: number): ListedMethod | undefined {
    let found: ListedMethod | undefined;
    for (const method of listing.methods) {
        if (method.at && method.at.line <= line && (!found?.at || method.at.line >= found.at.line)) {
            found = method;
        }
    }
    return found;
}

function message(text: string): BytecodeListing {
    return { text: `// ${text}\n`, methods: [] };
}
