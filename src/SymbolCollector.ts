import {
    ParseTree,
    RuleNode,
    TerminalNode,
    ErrorNode
} from "antlr4ts/tree";
import { MicroJavaVisitor } from "./antlr/MicroJavaVisitor";
import {
    ProgramContext,
    ClassDeclContext,
    MethodDeclContext,
    VarDeclContext,
    GlobalVarDeclContext,
    ConstDeclContext,
    SingletonDeclContext,
    FormParsContext,
} from "./antlr/MicroJavaParser";

export class SymbolCollector implements MicroJavaVisitor<void> {
    // Sets, because the same name legitimately appears in several scopes and
    // completion is still flat and non-scoped.
    private readonly classNames = new Set<string>();
    private readonly methodNames = new Set<string>();
    private readonly variableNames = new Set<string>();

    public get classes(): string[] {
        return [...this.classNames];
    }

    public get methods(): string[] {
        return [...this.methodNames];
    }

    public get variables(): string[] {
        return [...this.variableNames];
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
        const className = ctx.IDENT()?.text;
        if (className) {
            this.classNames.add(className);
        }

        this.visitChildren(ctx);
    }

    visitSingletonDecl(ctx: SingletonDeclContext): void {
        const singletonName = ctx.IDENT()?.text;
        if (singletonName) {
            this.classNames.add(singletonName);
        }

        this.visitChildren(ctx);
    }

    visitMethodDecl(ctx: MethodDeclContext): void {
        const methodName = ctx.IDENT()?.text;
        if (methodName) {
            this.methodNames.add(methodName);
        }

        this.visitChildren(ctx);
    }

    // `varDecl : type IDENT (',' IDENT)* ';'` — the type's own IDENT sits inside
    // the nested `type` rule, so every direct IDENT child is a declared name.
    // Taking only IDENT()[0] dropped `b` and `c` from `int a, b, c;`.
    visitVarDecl(ctx: VarDeclContext): void {
        this.addAll(ctx.IDENT());
    }

    visitGlobalVarDecl(ctx: GlobalVarDeclContext): void {
        this.addAll(ctx.IDENT());
    }

    visitConstDecl(ctx: ConstDeclContext): void {
        const constName = ctx.IDENT()?.text;
        if (constName) {
            this.variableNames.add(constName);
        }
    }

    visitFormPars(ctx: FormParsContext): void {
        this.addAll(ctx.IDENT());
    }

    private addAll(idNodes: TerminalNode[] | undefined): void {
        for (const idNode of idNodes ?? []) {
            this.variableNames.add(idNode.text);
        }
    }

    visitProgram(ctx: ProgramContext): void {
        this.visitChildren(ctx);
    }
}
