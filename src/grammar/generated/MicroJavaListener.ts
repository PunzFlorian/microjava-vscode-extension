// Generated from src/grammar/MicroJava.g4 by ANTLR 4.9.0-SNAPSHOT


import { ParseTreeListener } from "antlr4ts/tree/ParseTreeListener";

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
 * This interface defines a complete listener for a parse tree produced by
 * `MicroJavaParser`.
 */
export interface MicroJavaListener extends ParseTreeListener {
	/**
	 * Enter a parse tree produced by `MicroJavaParser.program`.
	 * @param ctx the parse tree
	 */
	enterProgram?: (ctx: ProgramContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.program`.
	 * @param ctx the parse tree
	 */
	exitProgram?: (ctx: ProgramContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.constDecl`.
	 * @param ctx the parse tree
	 */
	enterConstDecl?: (ctx: ConstDeclContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.constDecl`.
	 * @param ctx the parse tree
	 */
	exitConstDecl?: (ctx: ConstDeclContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.globalVarDecl`.
	 * @param ctx the parse tree
	 */
	enterGlobalVarDecl?: (ctx: GlobalVarDeclContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.globalVarDecl`.
	 * @param ctx the parse tree
	 */
	exitGlobalVarDecl?: (ctx: GlobalVarDeclContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.varDecl`.
	 * @param ctx the parse tree
	 */
	enterVarDecl?: (ctx: VarDeclContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.varDecl`.
	 * @param ctx the parse tree
	 */
	exitVarDecl?: (ctx: VarDeclContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.classDecl`.
	 * @param ctx the parse tree
	 */
	enterClassDecl?: (ctx: ClassDeclContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.classDecl`.
	 * @param ctx the parse tree
	 */
	exitClassDecl?: (ctx: ClassDeclContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.singletonDecl`.
	 * @param ctx the parse tree
	 */
	enterSingletonDecl?: (ctx: SingletonDeclContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.singletonDecl`.
	 * @param ctx the parse tree
	 */
	exitSingletonDecl?: (ctx: SingletonDeclContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.singletonInitializers`.
	 * @param ctx the parse tree
	 */
	enterSingletonInitializers?: (ctx: SingletonInitializersContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.singletonInitializers`.
	 * @param ctx the parse tree
	 */
	exitSingletonInitializers?: (ctx: SingletonInitializersContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.methodDecl`.
	 * @param ctx the parse tree
	 */
	enterMethodDecl?: (ctx: MethodDeclContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.methodDecl`.
	 * @param ctx the parse tree
	 */
	exitMethodDecl?: (ctx: MethodDeclContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.formPars`.
	 * @param ctx the parse tree
	 */
	enterFormPars?: (ctx: FormParsContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.formPars`.
	 * @param ctx the parse tree
	 */
	exitFormPars?: (ctx: FormParsContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.type`.
	 * @param ctx the parse tree
	 */
	enterType?: (ctx: TypeContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.type`.
	 * @param ctx the parse tree
	 */
	exitType?: (ctx: TypeContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.block`.
	 * @param ctx the parse tree
	 */
	enterBlock?: (ctx: BlockContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.block`.
	 * @param ctx the parse tree
	 */
	exitBlock?: (ctx: BlockContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.statement`.
	 * @param ctx the parse tree
	 */
	enterStatement?: (ctx: StatementContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.statement`.
	 * @param ctx the parse tree
	 */
	exitStatement?: (ctx: StatementContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.assignop`.
	 * @param ctx the parse tree
	 */
	enterAssignop?: (ctx: AssignopContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.assignop`.
	 * @param ctx the parse tree
	 */
	exitAssignop?: (ctx: AssignopContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.actPars`.
	 * @param ctx the parse tree
	 */
	enterActPars?: (ctx: ActParsContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.actPars`.
	 * @param ctx the parse tree
	 */
	exitActPars?: (ctx: ActParsContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.condition`.
	 * @param ctx the parse tree
	 */
	enterCondition?: (ctx: ConditionContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.condition`.
	 * @param ctx the parse tree
	 */
	exitCondition?: (ctx: ConditionContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.condTerm`.
	 * @param ctx the parse tree
	 */
	enterCondTerm?: (ctx: CondTermContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.condTerm`.
	 * @param ctx the parse tree
	 */
	exitCondTerm?: (ctx: CondTermContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.condFact`.
	 * @param ctx the parse tree
	 */
	enterCondFact?: (ctx: CondFactContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.condFact`.
	 * @param ctx the parse tree
	 */
	exitCondFact?: (ctx: CondFactContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.relop`.
	 * @param ctx the parse tree
	 */
	enterRelop?: (ctx: RelopContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.relop`.
	 * @param ctx the parse tree
	 */
	exitRelop?: (ctx: RelopContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.expr`.
	 * @param ctx the parse tree
	 */
	enterExpr?: (ctx: ExprContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.expr`.
	 * @param ctx the parse tree
	 */
	exitExpr?: (ctx: ExprContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.term`.
	 * @param ctx the parse tree
	 */
	enterTerm?: (ctx: TermContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.term`.
	 * @param ctx the parse tree
	 */
	exitTerm?: (ctx: TermContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.factor`.
	 * @param ctx the parse tree
	 */
	enterFactor?: (ctx: FactorContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.factor`.
	 * @param ctx the parse tree
	 */
	exitFactor?: (ctx: FactorContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.designator`.
	 * @param ctx the parse tree
	 */
	enterDesignator?: (ctx: DesignatorContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.designator`.
	 * @param ctx the parse tree
	 */
	exitDesignator?: (ctx: DesignatorContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.addop`.
	 * @param ctx the parse tree
	 */
	enterAddop?: (ctx: AddopContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.addop`.
	 * @param ctx the parse tree
	 */
	exitAddop?: (ctx: AddopContext) => void;

	/**
	 * Enter a parse tree produced by `MicroJavaParser.mulop`.
	 * @param ctx the parse tree
	 */
	enterMulop?: (ctx: MulopContext) => void;
	/**
	 * Exit a parse tree produced by `MicroJavaParser.mulop`.
	 * @param ctx the parse tree
	 */
	exitMulop?: (ctx: MulopContext) => void;
}

