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
} from "./antlr/MicroJavaParser";

export class SymbolCollector implements MicroJavaVisitor<void> {
    public classes: string[] = [];
    public methods: string[] = [];
    public variables: string[] = [];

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
        if (className) this.classes.push(className);

        this.visitChildren(ctx);
    }

    visitMethodDecl(ctx: MethodDeclContext): void {
        const methodName = ctx.IDENT()?.text;
        if (methodName) this.methods.push(methodName);

        this.visitChildren(ctx);
    }

    visitVarDecl(ctx: VarDeclContext): void {
        const idNodes = ctx.IDENT();
        if (idNodes && idNodes.length > 0) {
            const varName = idNodes[0].text;
            this.variables.push(varName);
        }
    }

    visitProgram(ctx: ProgramContext): void {
        this.visitChildren(ctx);
    }
}
