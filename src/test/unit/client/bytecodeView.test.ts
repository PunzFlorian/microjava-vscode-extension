import * as assert from 'assert';
import { Instruction } from '../../../adapter/protocol';
import { bytecodeListing, methodAt } from '../../../client/bytecodeView';
import { BytecodeMethod, BytecodeResponse } from '../../../shared/tier';

/** `Valid.mj` with a procedure `foo` called from `main`, as the reference compiler generates it. */
const INSTRUCTIONS: Instruction[] = [
    { adr: 0, text: 'enter 0, 0' },
    { adr: 3, text: 'exit' },
    { adr: 4, text: 'return' },
    { adr: 5, text: 'enter 0, 0' },
    { adr: 8, text: 'exit' },
    { adr: 9, text: 'return' },
    { adr: 10, text: 'enter 0, 1' },
    { adr: 13, text: 'call -8 (=5)' },
    { adr: 16, text: 'exit' },
    { adr: 17, text: 'return' },
];

const METHODS: BytecodeMethod[] = [
    // Symbol table order, not code order: the view sorts.
    { name: 'main', adr: 10, at: { line: 8, character: 7 } },
    { name: 'foo', adr: 5, at: { line: 4, character: 7 } },
];

function response(overrides: Partial<Extract<BytecodeResponse, { code: unknown }>> = {}): BytecodeResponse {
    return {
        version: 1,
        errorCount: 0,
        code: { pc: 18, mainpc: 10, instructions: INSTRUCTIONS },
        methods: METHODS,
        ...overrides,
    };
}

function lines(text: string): string[] {
    return text.split('\n');
}

suite('bytecode view', () => {
    test('the code is grouped by method in code order, the initialiser first, calls named', () => {
        const listing = bytecodeListing('Valid.mj', response());
        assert.deepStrictEqual(
            listing.methods.map((method) => method.name),
            ['<clinit>', 'foo', 'main'],
        );
        const text = lines(listing.text);
        const main = listing.methods[2];
        assert.strictEqual(text[main.header], 'main');
        assert.deepStrictEqual(text.slice(main.header + 1, main.last + 1), [
            '  10: enter 0, 1',
            '  13: call -8 (=5)   → foo',
            '  16: exit',
            '  17: return',
        ]);
        assert.strictEqual(text[listing.methods[0].header], '<clinit>  (static initialisation)');
        assert.strictEqual(listing.methods[0].at, null, 'the initialiser has no source to link to');
        assert.match(text[0], /18 bytes, main starts at 10/);
    });

    test('the caret is in the last method whose name starts on or above its line', () => {
        const listing = bytecodeListing('Valid.mj', response());
        assert.strictEqual(methodAt(listing, 2), undefined, 'globals belong to no method');
        assert.strictEqual(methodAt(listing, 4)?.name, 'foo');
        assert.strictEqual(methodAt(listing, 7)?.name, 'foo');
        assert.strictEqual(methodAt(listing, 20)?.name, 'main');
    });

    test('methods that all start at 0 (an adr never set) each get a header, which shows it', () => {
        const unset = METHODS.map((method) => ({ ...method, adr: 0 }));
        const listing = bytecodeListing('Valid.mj', response({ methods: unset }));
        assert.deepStrictEqual(
            listing.methods.map((method) => method.name),
            ['main', 'foo'],
        );
        assert.strictEqual(listing.methods[0].last, listing.methods[0].header, 'main has nothing under it');
    });

    test('compile errors warn that the code is incomplete; no code and a throwing Decoder say so', () => {
        assert.match(
            bytecodeListing('V.mj', response({ errorCount: 2 })).text,
            /reported 2 errors, so this code is probably incomplete/,
        );
        const empty = bytecodeListing('V.mj', response({ code: { pc: 0, mainpc: -1, instructions: [] } }));
        assert.match(empty.text, /no code for V.mj yet \(Code.pc is 0\)/);
        assert.deepStrictEqual(empty.methods, []);
        assert.match(
            bytecodeListing('V.mj', response({ code: { error: 'java.lang.ArrayIndexOutOfBoundsException' } })).text,
            /threw while listing the code: java.lang.ArrayIndexOutOfBoundsException/,
        );
        assert.match(bytecodeListing('V.mj', { unavailable: 'Not yet.' }).text, /^\/\/ Not yet\./);
        assert.match(bytecodeListing('V.mj', { pending: true }).text, /Waiting/);
    });
});
