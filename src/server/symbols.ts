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
        const className = ctx.IDENT();
        if (className) {
            this.classNames.add(className.text);
            this.withContainer(this.node(className, 'class', ctx), () => this.visitChildren(ctx));
            return;
        }

        this.visitChildren(ctx);
    }

    visitSingletonDecl(ctx: SingletonDeclContext): void {
        const singletonName = ctx.IDENT();
        if (singletonName) {
            this.classNames.add(singletonName.text);
            this.withContainer(this.node(singletonName, 'singleton', ctx), () => this.visitChildren(ctx));
            return;
        }

        this.visitChildren(ctx);
    }

    visitMethodDecl(ctx: MethodDeclContext): void {
        const methodName = ctx.IDENT();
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
        const idNodes = ctx.IDENT();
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
        const idNodes = ctx.IDENT();
        this.addAll(idNodes);

        for (const idNode of idNodes ?? []) {
            this.emit({
                ...this.node(idNode, 'variable', ctx),
                detail: typeText(ctx.type())
            });
        }
    }

    visitConstDecl(ctx: ConstDeclContext): void {
        const constName = ctx.IDENT();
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
        this.addAll(ctx.IDENT());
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
            range: rangeOfContext(ctx),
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
