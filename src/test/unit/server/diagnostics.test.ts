import * as assert from 'assert';
import { DiagnosticSeverity } from 'vscode-languageserver';

import { AnalyzeResult, CompilerDiagnostic, TokenInfo } from '../../../adapter/protocol';
import { COMPILER_SOURCE, toDiagnostics, unreportedErrorCount } from '../../../server/diagnostics';
import { fixtureLines, golden } from '../support/files';

function token(kind: string, line: number, col: number, val: string | null, label = kind): TokenInfo {
    return { kind, label, line, col, val, numVal: 0 };
}

function result(errors: CompilerDiagnostic[], tokens: TokenInfo[] = [], errorCount?: number): AnalyzeResult {
    return {
        path: 'Test.mj',
        errors,
        errorCount: errorCount ?? errors.length,
        tokens,
        trace: [],
        symtab: { predeclared: [], program: null },
        messageWarnings: [],
        timings: { parseMs: 0, totalMs: 0 },
    };
}

suite('compiler diagnostics', () => {
    test('the compiler counts from 1 in both axes, LSP from 0', () => {
        const [diagnostic] = toDiagnostics(
            result([
                { line: 6, col: 9, message: 'undefinedVar not found', code: 'NOT_FOUND', argument: 'undefinedVar' },
            ]),
        );

        assert.strictEqual(diagnostic.range.start.line, 5);
        assert.strictEqual(diagnostic.range.start.character, 8);
        assert.strictEqual(diagnostic.severity, DiagnosticSeverity.Error);
        assert.strictEqual(diagnostic.source, COMPILER_SOURCE);
    });

    test('the enum code is carried, so it can be looked up', () => {
        const [diagnostic] = toDiagnostics(
            result([{ line: 1, col: 1, message: 'x not found', code: 'NOT_FOUND', argument: 'x' }]),
        );

        assert.strictEqual(diagnostic.code, 'NOT_FOUND');
    });

    test('an unclassified error is still a diagnostic', () => {
        // `code` is null when no message pattern matched. The error is real and the
        // student has it; only its classification is missing.
        const [diagnostic] = toDiagnostics(
            result([{ line: 2, col: 3, message: 'something nobody recognised', code: null, argument: null }]),
        );

        assert.strictEqual(diagnostic.code, undefined);
        assert.strictEqual(diagnostic.message, 'something nobody recognised');
    });

    test('an error underlines the whole token, not one character', () => {
        // A one-character squiggle under a long identifier reads as a different
        // error than the one that was reported.
        const [diagnostic] = toDiagnostics(
            result(
                [{ line: 6, col: 9, message: 'undefinedVar not found', code: 'NOT_FOUND', argument: 'undefinedVar' }],
                [token('ident', 6, 9, 'undefinedVar')],
            ),
        );

        assert.strictEqual(diagnostic.range.end.character, 8 + 'undefinedVar'.length);
    });

    test('the reported position is the lookahead token, so the argument is followed back', () => {
        // Measured on `x = undefinedVar;`: the compiler reports `undefinedVar not
        // found` at column 21, which is the semicolon. The identifier starts at 9.
        // Putting the squiggle where it said underlines the wrong thing entirely.
        const [diagnostic] = toDiagnostics(
            result(
                [{ line: 6, col: 21, message: 'undefinedVar not found', code: 'NOT_FOUND', argument: 'undefinedVar' }],
                [
                    token('ident', 6, 5, 'x'),
                    token('assign', 6, 7, 'none', '='),
                    token('ident', 6, 9, 'undefinedVar'),
                    token('semicolon', 6, 21, 'none', ';'),
                ],
            ),
        );

        assert.strictEqual(diagnostic.range.start.character, 8, 'the identifier, not the semicolon');
        assert.strictEqual(diagnostic.range.end.character, 8 + 'undefinedVar'.length);
    });

    test('a missing token stays where the parser tripped over it', () => {
        // TOKEN_EXPECTED's argument is the token that is *absent*, and the reported
        // position is where it should have been noticed - which is where the fix
        // goes. Shifting this one back would point at the last good token instead.
        const [diagnostic] = toDiagnostics(
            result(
                [{ line: 7, col: 1, message: '; expected', code: 'TOKEN_EXPECTED', argument: ';' }],
                [token('number', 6, 9, '1'), token('rbrace', 7, 1, 'none', '}')],
            ),
        );

        assert.strictEqual(diagnostic.range.start.line, 6);
        assert.strictEqual(diagnostic.range.start.character, 0, 'the `}` it tripped over');
        assert.strictEqual(diagnostic.range.end.character, 1);
    });

    test('a message with no argument stays exactly where the compiler put it', () => {
        // 47 of the 55 messages take no argument, so this is the common case.
        const [diagnostic] = toDiagnostics(
            result(
                [{ line: 4, col: 7, message: 'no main method found', code: 'METH_NOT_FOUND', argument: null }],
                [token('ident', 4, 3, 'foo'), token('lpar', 4, 7, 'none', '(')],
            ),
        );

        assert.strictEqual(diagnostic.range.start.character, 6);
    });

    test('punctuation is measured by its label, since its value is the string "none"', () => {
        const [diagnostic] = toDiagnostics(
            result(
                [{ line: 3, col: 5, message: 'invalid assignment', code: 'NO_VAR', argument: null }],
                [token('eql', 3, 5, 'none', '==')],
            ),
        );

        assert.strictEqual(diagnostic.range.end.character, 4 + 2, 'the `==` is two characters wide');
    });

    test('end of file occupies no text, whatever its label says', () => {
        // Its label is prose - "end of file" - so measuring it underlined eleven
        // characters of an empty last line. Found on Garbage.mj, not by reading.
        const [diagnostic] = toDiagnostics(
            result(
                [{ line: 17, col: 1, message: 'invalid global declaration', code: 'INVALID_DECL', argument: null }],
                [token('eof', 17, 1, 'none', 'end of file')],
            ),
        );

        assert.strictEqual(diagnostic.range.end.character, 1);
    });

    test('a token the scanner rejected has no value to measure', () => {
        const [diagnostic] = toDiagnostics(
            result(
                [{ line: 1, col: 1, message: 'too big', code: 'BIG_NUM', argument: null }],
                [token('number', 1, 1, null, '')],
            ),
        );

        assert.strictEqual(diagnostic.range.end.character, 1, 'falls back to one character');
    });

    test('a lexical error at a position no token came out of is one character wide', () => {
        // By definition there is nothing to measure: the lexeme was rejected, so
        // the token stream has no entry there at all.
        const [diagnostic] = toDiagnostics(
            result(
                [{ line: 4, col: 12, message: 'invalid character', code: 'INVALID_CHAR', argument: null }],
                [token('ident', 1, 1, 'P')],
            ),
        );

        assert.strictEqual(diagnostic.range.end.character, 12);
    });

    test('a clean analysis produces nothing', () => {
        assert.deepStrictEqual(toDiagnostics(result([])), []);
    });

    test('every diagnostic lands on real text, on every recorded analysis', () => {
        // Against the recorded responses rather than invented tokens, because the
        // lookahead offset was only found by looking at what the compiler actually
        // said. A range that runs past the end of its line is the failure this
        // catches.
        for (const fixture of ['SyntaxError', 'SemanticError', 'Garbage', 'HalfWritten', 'Panic']) {
            const lines = fixtureLines(fixture);
            const diagnostics = toDiagnostics(golden(fixture));
            assert.ok(diagnostics.length > 0, `${fixture} should have reported something`);

            for (const diagnostic of diagnostics) {
                const text = lines[diagnostic.range.start.line];
                assert.ok(text !== undefined, `${fixture}: line ${diagnostic.range.start.line} is past the file`);
                assert.ok(
                    diagnostic.range.end.character <= text.length + 1,
                    `${fixture}: ${JSON.stringify(diagnostic.range)} runs past ${JSON.stringify(text)}`,
                );
                assert.ok(diagnostic.range.end.character > diagnostic.range.start.character, 'empty range');
            }
        }
    });

    test('a named symbol is underlined where it is written, on real compiler output', () => {
        // `    x = undefinedVar;` - the identifier starts at column 9 (1-based),
        // and the compiler reports the error at 21.
        const lines = fixtureLines('SemanticError');
        const [diagnostic] = toDiagnostics(golden('SemanticError'));

        assert.strictEqual(diagnostic.code, 'NOT_FOUND');
        const underlined = lines[diagnostic.range.start.line].slice(
            diagnostic.range.start.character,
            diagnostic.range.end.character,
        );
        assert.strictEqual(underlined, 'undefinedVar');
    });

    test('errors the compiler counted but nobody could place are reported as a gap', () => {
        // Both numbers come from the same list on the adapter side, so a
        // difference means something about that list is not understood - which is
        // worth being able to see rather than asserting away.
        assert.strictEqual(unreportedErrorCount(result([], [], 3)), 3);
        assert.strictEqual(
            unreportedErrorCount(result([{ line: 1, col: 1, message: 'x', code: null, argument: null }], [], 1)),
            0,
        );
    });
});
