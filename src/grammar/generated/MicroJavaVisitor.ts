// Generated from src/grammar/MicroJava.g4 by ANTLR 4.9.0-SNAPSHOT


import { ParseTreeVisitor } from "antlr4ts/tree/ParseTreeVisitor";

import { ProgramContext } from "./MicroJavaParser";
import { ConstDeclContext } from "./MicroJavaParser";
import { GlobalVarDeclContext } from "./MicroJavaParser";
import { VarDeclContext } from "./MicroJavaParser";
import { ClassDeclContext } from "./MicroJavaParser";
import { SingletonDeclContext } from "./MicroJavaParser";
import { SingletonInitializersContext } from "./MicroJavaParser";
import { MethodDeclContext } from "./MicroJavaParser";
import { FormParsContext } from "./MicroJavaParser";
import { TypeContext } from "./MicroJavaParser";
import { BlockContext } from "./MicroJavaParser";
import { StatementContext } from "./MicroJavaParser";
import { AssignopContext } from "./MicroJavaParser";
import { ActParsContext } from "./MicroJavaParser";
import { ConditionContext } from "./MicroJavaParser";
import { CondTermContext } from "./MicroJavaParser";
import { CondFactContext } from "./MicroJavaParser";
import { RelopContext } from "./MicroJavaParser";
import { ExprContext } from "./MicroJavaParser";
import { TermContext } from "./MicroJavaParser";
import { FactorContext } from "./MicroJavaParser";
import { DesignatorContext } from "./MicroJavaParser";
import { AddopContext } from "./MicroJavaParser";
import { MulopContext } from "./MicroJavaParser";


/**
 * This interface defines a complete generic visitor for a parse tree produced
 * by `MicroJavaParser`.
 *
 * @param <Result> The return type of the visit operation. Use `void` for
 * operations with no return type.
 */
export interface MicroJavaVisitor<Result> extends ParseTreeVisitor<Result> {
	/**
	 * Visit a parse tree produced by `MicroJavaParser.program`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitProgram?: (ctx: ProgramContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.constDecl`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitConstDecl?: (ctx: ConstDeclContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.globalVarDecl`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitGlobalVarDecl?: (ctx: GlobalVarDeclContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.varDecl`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitVarDecl?: (ctx: VarDeclContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.classDecl`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitClassDecl?: (ctx: ClassDeclContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.singletonDecl`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitSingletonDecl?: (ctx: SingletonDeclContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.singletonInitializers`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitSingletonInitializers?: (ctx: SingletonInitializersContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.methodDecl`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitMethodDecl?: (ctx: MethodDeclContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.formPars`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitFormPars?: (ctx: FormParsContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.type`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitType?: (ctx: TypeContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.block`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitBlock?: (ctx: BlockContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.statement`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitStatement?: (ctx: StatementContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.assignop`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitAssignop?: (ctx: AssignopContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.actPars`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitActPars?: (ctx: ActParsContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.condition`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitCondition?: (ctx: ConditionContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.condTerm`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitCondTerm?: (ctx: CondTermContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.condFact`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitCondFact?: (ctx: CondFactContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.relop`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitRelop?: (ctx: RelopContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.expr`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitExpr?: (ctx: ExprContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.term`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitTerm?: (ctx: TermContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.factor`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitFactor?: (ctx: FactorContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.designator`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitDesignator?: (ctx: DesignatorContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.addop`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitAddop?: (ctx: AddopContext) => Result;

	/**
	 * Visit a parse tree produced by `MicroJavaParser.mulop`.
	 * @param ctx the parse tree
	 * @return the visitor result
	 */
	visitMulop?: (ctx: MulopContext) => Result;
}

