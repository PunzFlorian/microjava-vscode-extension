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

/** A declaration with its source range; `server.ts` maps `kind` onto `SymbolKind`. */
export interface SymbolNode {
    name: string;
    kind: SymbolNodeKind;
    /** The type as written, or `void` for a procedure. */
    detail?: string;
    /** The whole declaration. */
    range: SymbolRange;
    /** Just the identifier, which is what the editor reveals and highlights. */
    selectionRange: SymbolRange;
    children: SymbolNode[];
}

/** A method's parameters and locals as written; the outline leaves them out, scoped completion needs them. */
export interface MethodScope {
    name: string;
    /** Where the declaration starts; the caret's method is the last one starting before it. */
    start: SymbolPosition;
    locals: { name: string; type: string; parameter: boolean }[];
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
    // `stop` is undefined while the rule is unterminated (a file being typed).
    const stop = ctx.stop ?? ctx.start;
    return { start: positionOfStart(ctx.start), end: positionOfEnd(stop) };
}

function rangeOfToken(node: TerminalNode): SymbolRange {
    return { start: positionOfStart(node.symbol), end: positionOfEnd(node.symbol) };
}

/**
 * The single identifier a rule declares, or undefined. Uses `tryGetToken` because the generated
 * `ctx.IDENT()` throws when absent, and drops `<missing IDENT>` tokens the parser invents to recover.
 */
function identOf(ctx: ParserRuleContext): TerminalNode | undefined {
    const ident = ctx.tryGetToken(MicroJavaParser.IDENT, 0);
    return ident && isInTheFile(ident) ? ident : undefined;
}

/** Whether a token was read from the source rather than invented to recover. */
function isInTheFile(node: TerminalNode): boolean {
    return node.symbol.tokenIndex >= 0;
}

/** Widens `range` to contain `selectionRange`; VS Code otherwise fails the whole outline request. */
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

/** The identifiers a repeated-IDENT rule declares, minus recovery-invented ones (see `identOf`). */
function declaredIdents(idNodes: TerminalNode[] | undefined): TerminalNode[] {
    return (idNodes ?? []).filter(isInTheFile);
}

function typeText(type: TypeContext | undefined): string {
    return type?.text ?? 'void';
}

export class SymbolCollector implements MicroJavaVisitor<void> {
    // Sets: completion is flat, and one name can appear in several scopes.
    private readonly classNames = new Set<string>();
    private readonly methodNames = new Set<string>();
    private readonly variableNames = new Set<string>();

    /** Top-level declarations, in source order, for the outline. */
    private readonly tree: SymbolNode[] = [];
    /** Where the next nested declaration goes; empty means top level. */
    private readonly containers: SymbolNode[][] = [];
    /** Every method, in source order. */
    public readonly methodScopes: MethodScope[] = [];
    private method: MethodScope | undefined;

    public get classes(): string[] {
        return [...this.classNames];
    }

    public get methods(): string[] {
        return [...this.methodNames];
    }

    public get variables(): string[] {
        return [...this.variableNames];
    }

    /** Outline declarations; method locals and parameters are left out. */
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

    visitTerminal(_node: TerminalNode): void {
    }

    visitErrorNode(_node: ErrorNode): void {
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

        // Not inside a container: a method's varDecls are locals.
        this.method = methodName
            ? { name: methodName.text, start: positionOfStart(ctx.start), locals: [] }
            : undefined;
        if (this.method) {
            this.methodScopes.push(this.method);
        }
        try {
            this.visitChildren(ctx);
        } finally {
            this.method = undefined;
        }
    }

    // `varDecl : type IDENT (',' IDENT)* ';'` — every direct IDENT child is a declared name.
    visitVarDecl(ctx: VarDeclContext): void {
        const idNodes = declaredIdents(ctx.IDENT());
        this.addAll(idNodes);

        // Only a varDecl directly inside a class or singleton is a field.
        if (this.containers.length === 0) {
            for (const idNode of idNodes ?? []) {
                this.method?.locals.push({ name: idNode.text, type: typeText(ctx.type()), parameter: false });
            }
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
        const idNodes = declaredIdents(ctx.IDENT());
        this.addAll(idNodes);
        // `type IDENT (',' type IDENT)*`: the i-th type belongs to the i-th name, so index before filtering.
        const types = ctx.type();
        ctx.IDENT().forEach((idNode, i) => {
            if (isInTheFile(idNode)) {
                this.method?.locals.push({ name: idNode.text, type: typeText(types[i]), parameter: true });
            }
        });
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
