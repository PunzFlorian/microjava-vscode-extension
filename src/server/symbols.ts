import { Token } from "antlr4ts";
import { ParserRuleContext } from "antlr4ts";
import {
    ParseTree,
    RuleNode,
    TerminalNode,
    ErrorNode
} from "antlr4ts/tree";
import { MicroJavaVisitor } from "../grammar/generated/MicroJavaVisitor";
import {
    MicroJavaParser,
    ProgramContext,
    ClassDeclContext,
    MethodDeclContext,
    VarDeclContext,
    GlobalVarDeclContext,
    ConstDeclContext,
    SingletonDeclContext,
    FormParsContext,
    TypeContext,
} from "../grammar/generated/MicroJavaParser";

/** Zero-based, so it maps straight onto an LSP range. */
export interface SymbolPosition {
    line: number;
    character: number;
}

export interface SymbolRange {
    start: SymbolPosition;
    end: SymbolPosition;
}

export type SymbolNodeKind = 'class' | 'singleton' | 'method' | 'field' | 'constant' | 'variable';

/**
 * A declaration with its source range. Deliberately free of any LSP types so
 * this stays unit-testable without the vscode module; `server.ts` maps `kind`
 * onto `SymbolKind`.
 */
export interface SymbolNode {
    name: string;
    kind: SymbolNodeKind;
    /** The type as written, or `void` for a procedure. Shown beside the name. */
    detail?: string;
    /** The whole declaration. */
    range: SymbolRange;
    /** Just the identifier, which is what the editor reveals and highlights. */
    selectionRange: SymbolRange;
    children: SymbolNode[];
}

function positionOfStart(token: Token): SymbolPosition {
    // ANTLR lines are 1-based, columns 0-based; LSP wants both 0-based.
    return { line: Math.max(0, token.line - 1), character: token.charPositionInLine };
}

function positionOfEnd(token: Token): SymbolPosition {
    return {
        line: Math.max(0, token.line - 1),
        character: token.charPositionInLine + (token.text?.length ?? 0)
    };
}

function rangeOfContext(ctx: ParserRuleContext): SymbolRange {
    // `stop` is undefined while the rule is still unterminated, which is the
    // normal state of a file being typed.
    const stop = ctx.stop ?? ctx.start;
    return { start: positionOfStart(ctx.start), end: positionOfEnd(stop) };
}

function rangeOfToken(node: TerminalNode): SymbolRange {
    return { start: positionOfStart(node.symbol), end: positionOfEnd(node.symbol) };
}

/**
 * The single identifier a rule declares, or nothing usable.
 *
 * Two traps, both of which only appear while a file is being typed and both of
 * which reached a real editor:
 *
 * - The generated `ctx.IDENT()` for a rule with **one** IDENT is `getToken`,
 *   which **throws** `The specified token does not exist` rather than
 *   returning undefined. `if (ctx.IDENT())` therefore does not guard anything:
 *   the throw escapes the visitor, `textDocument/documentSymbol` fails, and
 *   the outline is empty for as long as the declaration is unfinished -
 *   measured on 97 prefixes of `test.mj` alone. `tryGetToken` is the accessor
 *   that answers instead of throwing.
 * - When the parser can *recover*, it synthesizes the token it wanted instead,
 *   and that token is not in the file: `tokenIndex`, `startIndex` and
 *   `stopIndex` are all -1 and its `text` is the literal `"<missing IDENT>"`.
 *   Taking it at face value put `<missing IDENT>` in the outline and in
 *   completion, and - because `positionOfEnd` measures a token by the length
 *   of its text - gave it a 15-character extent at a position it does not
 *   occupy, which is what made a `selectionRange` escape its declaration and
 *   the whole request fail with `selectionRange must be contained in
 *   fullRange`.
 */
function identOf(ctx: ParserRuleContext): TerminalNode | undefined {
    const ident = ctx.tryGetToken(MicroJavaParser.IDENT, 0);
    return ident && isInTheFile(ident) ? ident : undefined;
}

/** Whether a token was read from the source rather than invented to recover. */
function isInTheFile(node: TerminalNode): boolean {
    return node.symbol.tokenIndex >= 0;
}

/**
 * A range covering both, in source order.
 *
 * Belt and braces over `range` containing `selectionRange`: VS Code validates
 * that per symbol and throws on the whole *request*, so one node the grammar
 * places oddly costs the entire outline rather than one entry. A declaration
 * always at least spans its own name, so widening is the honest repair.
 */
function spanning(declaration: SymbolRange, identifier: SymbolRange): SymbolRange {
    return {
        start: earlier(declaration.start, identifier.start),
        end: later(declaration.end, identifier.end)
    };
}

function earlier(left: SymbolPosition, right: SymbolPosition): SymbolPosition {
    return isBefore(left, right) ? left : right;
}

function later(left: SymbolPosition, right: SymbolPosition): SymbolPosition {
    return isBefore(left, right) ? right : left;
}

function isBefore(left: SymbolPosition, right: SymbolPosition): boolean {
    return left.line < right.line
        || (left.line === right.line && left.character < right.character);
}

/**
 * The identifiers a repeated-IDENT rule actually declares.
 *
 * `int a, b, c;` gives every one of them, but a rule the parser recovered
 * inside can also carry a token it invented - see `identOf` - and a name that
 * is not in the file belongs in neither the outline nor completion.
 */
function declaredIdents(idNodes: TerminalNode[] | undefined): TerminalNode[] {
    return (idNodes ?? []).filter(isInTheFile);
}

function typeText(type: TypeContext | undefined): string {
    return type?.text ?? 'void';
}

export class SymbolCollector implements MicroJavaVisitor<void> {
    // Sets, because the same name legitimately appears in several scopes and
    // completion is still flat and non-scoped.
    private readonly classNames = new Set<string>();
    private readonly methodNames = new Set<string>();
    private readonly variableNames = new Set<string>();

    /** Top-level declarations, in source order, for the outline. */
    private readonly tree: SymbolNode[] = [];
    /** Where the next nested declaration goes; empty means top level. */
    private readonly containers: SymbolNode[][] = [];

    public get classes(): string[] {
        return [...this.classNames];
    }

    public get methods(): string[] {
        return [...this.methodNames];
    }

    public get variables(): string[] {
        return [...this.variableNames];
    }

    /**
     * Positioned declarations for the outline: classes and singletons with their
     * fields, plus methods, globals and constants. Method locals and parameters
     * are intentionally left out - they are noise in an outline, and the tier
     * that can resolve them correctly is the compiler, not this one.
     */
    public get documentSymbols(): SymbolNode[] {
        return this.tree;
    }

    visit(tree: ParseTree): void {
        return tree.accept(this);
    }

    visitChildren(node: RuleNode): void {
        for (let i = 0; i < node.childCount; i++) {
            const child = node.getChild(i);
            child.accept(this);
        }
    }

    visitTerminal(node: TerminalNode): void {
    }

    visitErrorNode(node: ErrorNode): void {
    }

    visitClassDecl(ctx: ClassDeclContext): void {
        const className = identOf(ctx);
        if (className) {
            this.classNames.add(className.text);
            this.withContainer(this.node(className, 'class', ctx), () => this.visitChildren(ctx));
            return;
        }

        this.visitChildren(ctx);
    }

    visitSingletonDecl(ctx: SingletonDeclContext): void {
        const singletonName = identOf(ctx);
        if (singletonName) {
            this.classNames.add(singletonName.text);
            this.withContainer(this.node(singletonName, 'singleton', ctx), () => this.visitChildren(ctx));
            return;
        }

        this.visitChildren(ctx);
    }

    visitMethodDecl(ctx: MethodDeclContext): void {
        const methodName = identOf(ctx);
        if (methodName) {
            this.methodNames.add(methodName.text);
            this.emit({
                ...this.node(methodName, 'method', ctx),
                detail: typeText(ctx.type())
            });
        }

        // Not inside a container: a method's own varDecls are locals, and locals
        // stay out of the outline.
        this.visitChildren(ctx);
    }

    // `varDecl : type IDENT (',' IDENT)* ';'` — the type's own IDENT sits inside
    // the nested `type` rule, so every direct IDENT child is a declared name.
    // Taking only IDENT()[0] dropped `b` and `c` from `int a, b, c;`.
    visitVarDecl(ctx: VarDeclContext): void {
        const idNodes = declaredIdents(ctx.IDENT());
        this.addAll(idNodes);

        // Only a varDecl directly inside a class or singleton is a field; the
        // rest are method locals.
        if (this.containers.length === 0) {
            return;
        }
        for (const idNode of idNodes ?? []) {
            this.emit({
                ...this.node(idNode, 'field', ctx),
                detail: typeText(ctx.type())
            });
        }
    }

    visitGlobalVarDecl(ctx: GlobalVarDeclContext): void {
        const idNodes = declaredIdents(ctx.IDENT());
        this.addAll(idNodes);

        for (const idNode of idNodes ?? []) {
            this.emit({
                ...this.node(idNode, 'variable', ctx),
                detail: typeText(ctx.type())
            });
        }
    }

    visitConstDecl(ctx: ConstDeclContext): void {
        const constName = identOf(ctx);
        if (!constName) {
            return;
        }
        this.variableNames.add(constName.text);
        this.emit({
            ...this.node(constName, 'constant', ctx),
            detail: typeText(ctx.type())
        });
    }

    visitFormPars(ctx: FormParsContext): void {
        this.addAll(declaredIdents(ctx.IDENT()));
    }

    visitProgram(ctx: ProgramContext): void {
        this.visitChildren(ctx);
    }

    private addAll(idNodes: TerminalNode[] | undefined): void {
        for (const idNode of idNodes ?? []) {
            this.variableNames.add(idNode.text);
        }
    }

    private node(ident: TerminalNode, kind: SymbolNodeKind, ctx: ParserRuleContext): SymbolNode {
        return {
            name: ident.text,
            kind,
            // Widened to the identifier when the two disagree - see `spanning`.
            range: spanning(rangeOfContext(ctx), rangeOfToken(ident)),
            selectionRange: rangeOfToken(ident),
            children: []
        };
    }

    private emit(node: SymbolNode): void {
        const container = this.containers[this.containers.length - 1];
        (container ?? this.tree).push(node);
    }

    private withContainer(node: SymbolNode, visitInside: () => void): void {
        this.emit(node);
        this.containers.push(node.children);
        try {
            visitInside();
        } finally {
            this.containers.pop();
        }
    }
}
