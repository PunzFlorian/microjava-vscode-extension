import * as assert from 'assert';
import { ScanResult, TokenInfo } from '../../../adapter/protocol';
import { tokenIndexAt, tokenView } from '../../../client/tokenView';

function token(kind: string, label: string, line: number, col: number, val: string | null, numVal = 0): TokenInfo {
    return { kind, label, line, col, val, numVal };
}

/** `program P # { x = 'a'; }` as a scanner that reports `#` sees it. */
function scan(overrides: Partial<ScanResult> = {}): ScanResult {
    return {
        path: '/w/P.mj',
        tokens: [
            token('program', 'program', 1, 1, 'program'),
            token('ident', 'identifier', 1, 9, 'P'),
            token('lbrace', '{', 1, 13, 'none'),
            token('charConst', 'character constant', 1, 19, '\n', 10),
            token('eof', 'end of file', 1, 26, 'none'),
        ],
        errors: [{ line: 1, col: 11, message: 'invalid character #', code: 'INVALID_CHAR', argument: '#' }],
        errorCount: 1,
        timings: { totalMs: 2 },
        ...overrides,
    };
}

suite('token view', () => {
    test('each token shows its kind, what was written, and where; an error sits where the scanner met it', () => {
        const nodes = tokenView({ version: 1, scan: scan() });
        assert.deepStrictEqual(
            nodes.map((node) => [node.label, node.description]),
            [
                ['5 tokens', '1 lexical error'],
                ['program', '1:1'],
                ['ident', 'P   1:9'],
                ['invalid character #', '1:11'],
                ['lbrace', '{   1:13'],
                ['charConst', "'\\n'   1:19"],
                ['eof', 'end of file   1:26'],
            ],
        );
        assert.strictEqual(nodes[3].icon, 'error');
        assert.match(nodes[5].tooltip ?? '', /numVal 10/);
    });

    test('why there are no tokens is shown as is', () => {
        const nodes = tokenView({ unavailable: 'your Scanner does not produce tokens yet' });
        assert.deepStrictEqual(
            nodes.map((node) => node.label),
            ['your Scanner does not produce tokens yet'],
        );
    });

    test('a scan that ended early says why, where it can', () => {
        const stub = tokenView({
            version: 1,
            scan: scan({
                tokens: [token('none', 'none', 1, 1, 'none')],
                errors: [],
                errorCount: 0,
                stopped: 'stalled',
            }),
        });
        assert.strictEqual(stub.at(-1)?.label, 'Your Scanner stopped advancing');
        assert.deepStrictEqual(stub.at(-1)?.at, { line: 1, col: 1, width: 4 });

        const capped = tokenView({ version: 1, scan: scan({ stopped: 'limit' }) });
        assert.strictEqual(capped.at(-1)?.label, 'Showing the first 5 tokens');

        const crashed = tokenView({
            version: 1,
            scan: scan({
                crash: {
                    exception: 'java.lang.NullPointerException',
                    message: 'boom',
                    omittedFrames: 0,
                    frames: [
                        {
                            className: 'ssw.mj.impl.Scanner',
                            methodName: 'next',
                            fileName: 'Scanner.java',
                            line: 42,
                            compiler: true,
                        },
                    ],
                },
            }),
        });
        assert.strictEqual(crashed.at(-1)?.label, 'Your Scanner threw NullPointerException');
        assert.match(crashed.at(-1)?.tooltip ?? '', /Scanner\.next\(Scanner\.java:42\)/);
    });

    test('the caret finds the token it is on or just after; the next token wins at a boundary; errors are never chosen', () => {
        const nodes = tokenView({ version: 1, scan: scan() });
        const labelAt = (col: number) => nodes[tokenIndexAt(nodes, 1, col)]?.label;
        assert.strictEqual(labelAt(1), 'program');
        assert.strictEqual(labelAt(8), 'program', 'right after `program`');
        assert.strictEqual(labelAt(9), 'ident');
        assert.strictEqual(labelAt(11), undefined, 'on the `#`: an error row, not a token');
        assert.strictEqual(tokenIndexAt(nodes, 2, 1), -1);
    });
});
