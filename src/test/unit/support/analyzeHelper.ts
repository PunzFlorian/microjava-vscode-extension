import { CharStreams, CommonTokenStream, Token } from 'antlr4ts';
import { ANTLRErrorListener, RecognitionException } from 'antlr4ts';
import { MicroJavaLexer } from '../../../grammar/generated/MicroJavaLexer';
import { MicroJavaParser } from '../../../grammar/generated/MicroJavaParser';
import { MethodScope, SymbolCollector, SymbolNode } from '../../../server/symbols';

interface SyntaxError {
    line: number;
    col: number;
    message: string;
}

interface AnalyzeResult {
    errors: SyntaxError[];
    variables: string[];
    methods: string[];
    classes: string[];
    documentSymbols: SymbolNode[];
    methodScopes: MethodScope[];
}

/**
 * Mirrors the server's analysis: one lexer and parser pass with a listener
 * attached to both, feeding the symbol collector.
 */
export function analyze(source: string): AnalyzeResult {
    const errors: SyntaxError[] = [];

    const listener: ANTLRErrorListener<unknown> = {
        syntaxError(
            _recognizer: unknown,
            _offendingSymbol: unknown,
            line: number,
            charPositionInLine: number,
            message: string,
            _e: RecognitionException | undefined,
        ): void {
            errors.push({ line, col: charPositionInLine, message });
        },
    };

    const lexer = new MicroJavaLexer(CharStreams.fromString(source));
    lexer.removeErrorListeners();
    lexer.addErrorListener(listener as ANTLRErrorListener<number>);

    const parser = new MicroJavaParser(new CommonTokenStream(lexer));
    parser.removeErrorListeners();
    parser.addErrorListener(listener as ANTLRErrorListener<Token>);

    const collector = new SymbolCollector();
    collector.visitProgram(parser.program());

    return {
        errors,
        variables: collector.variables,
        methods: collector.methods,
        classes: collector.classes,
        documentSymbols: collector.documentSymbols,
        methodScopes: collector.methodScopes,
    };
}
