// Generated from src/grammar/MicroJava.g4 by ANTLR 4.9.0-SNAPSHOT


import { ATN } from "antlr4ts/atn/ATN";
import { ATNDeserializer } from "antlr4ts/atn/ATNDeserializer";
import { FailedPredicateException } from "antlr4ts/FailedPredicateException";
import { NotNull } from "antlr4ts/Decorators";
import { NoViableAltException } from "antlr4ts/NoViableAltException";
import { Override } from "antlr4ts/Decorators";
import { Parser } from "antlr4ts/Parser";
import { ParserRuleContext } from "antlr4ts/ParserRuleContext";
import { ParserATNSimulator } from "antlr4ts/atn/ParserATNSimulator";
import { ParseTreeListener } from "antlr4ts/tree/ParseTreeListener";
import { ParseTreeVisitor } from "antlr4ts/tree/ParseTreeVisitor";
import { RecognitionException } from "antlr4ts/RecognitionException";
import { RuleContext } from "antlr4ts/RuleContext";
//import { RuleVersion } from "antlr4ts/RuleVersion";
import { TerminalNode } from "antlr4ts/tree/TerminalNode";
import { Token } from "antlr4ts/Token";
import { TokenStream } from "antlr4ts/TokenStream";
import { Vocabulary } from "antlr4ts/Vocabulary";
import { VocabularyImpl } from "antlr4ts/VocabularyImpl";

import * as Utils from "antlr4ts/misc/Utils";

import { MicroJavaListener } from "./MicroJavaListener";
import { MicroJavaVisitor } from "./MicroJavaVisitor";


export class MicroJavaParser extends Parser {
	public static readonly T__0 = 1;
	public static readonly T__1 = 2;
	public static readonly T__2 = 3;
	public static readonly T__3 = 4;
	public static readonly T__4 = 5;
	public static readonly T__5 = 6;
	public static readonly T__6 = 7;
	public static readonly T__7 = 8;
	public static readonly T__8 = 9;
	public static readonly T__9 = 10;
	public static readonly T__10 = 11;
	public static readonly T__11 = 12;
	public static readonly T__12 = 13;
	public static readonly T__13 = 14;
	public static readonly T__14 = 15;
	public static readonly T__15 = 16;
	public static readonly T__16 = 17;
	public static readonly T__17 = 18;
	public static readonly T__18 = 19;
	public static readonly T__19 = 20;
	public static readonly T__20 = 21;
	public static readonly T__21 = 22;
	public static readonly T__22 = 23;
	public static readonly T__23 = 24;
	public static readonly T__24 = 25;
	public static readonly T__25 = 26;
	public static readonly T__26 = 27;
	public static readonly T__27 = 28;
	public static readonly T__28 = 29;
	public static readonly T__29 = 30;
	public static readonly T__30 = 31;
	public static readonly T__31 = 32;
	public static readonly T__32 = 33;
	public static readonly T__33 = 34;
	public static readonly T__34 = 35;
	public static readonly T__35 = 36;
	public static readonly T__36 = 37;
	public static readonly T__37 = 38;
	public static readonly T__38 = 39;
	public static readonly T__39 = 40;
	public static readonly T__40 = 41;
	public static readonly T__41 = 42;
	public static readonly T__42 = 43;
	public static readonly IDENT = 44;
	public static readonly NUMBER = 45;
	public static readonly CHARCONST = 46;
	public static readonly WS = 47;
	public static readonly BLOCK_COMMENT = 48;
	public static readonly RULE_program = 0;
	public static readonly RULE_constDecl = 1;
	public static readonly RULE_globalVarDecl = 2;
	public static readonly RULE_varDecl = 3;
	public static readonly RULE_classDecl = 4;
	public static readonly RULE_singletonDecl = 5;
	public static readonly RULE_singletonInitializers = 6;
	public static readonly RULE_methodDecl = 7;
	public static readonly RULE_formPars = 8;
	public static readonly RULE_type = 9;
	public static readonly RULE_block = 10;
	public static readonly RULE_statement = 11;
	public static readonly RULE_assignop = 12;
	public static readonly RULE_actPars = 13;
	public static readonly RULE_condition = 14;
	public static readonly RULE_condTerm = 15;
	public static readonly RULE_condFact = 16;
	public static readonly RULE_relop = 17;
	public static readonly RULE_expr = 18;
	public static readonly RULE_term = 19;
	public static readonly RULE_factor = 20;
	public static readonly RULE_designator = 21;
	public static readonly RULE_addop = 22;
	public static readonly RULE_mulop = 23;
	// tslint:disable:no-trailing-whitespace
	public static readonly ruleNames: string[] = [
		"program", "constDecl", "globalVarDecl", "varDecl", "classDecl", "singletonDecl", 
		"singletonInitializers", "methodDecl", "formPars", "type", "block", "statement", 
		"assignop", "actPars", "condition", "condTerm", "condFact", "relop", "expr", 
		"term", "factor", "designator", "addop", "mulop",
	];

	private static readonly _LITERAL_NAMES: Array<string | undefined> = [
		undefined, "'program'", "'{'", "'}'", "'final'", "'='", "';'", "','", 
		"'class'", "'singleton'", "'('", "')'", "'void'", "'['", "']'", "'++'", 
		"'--'", "'if'", "'else'", "'while'", "'break'", "'return'", "'read'", 
		"'print'", "'+='", "'-='", "'*='", "'/='", "'%='", "'||'", "'&&'", "'=='", 
		"'!='", "'>'", "'>='", "'<'", "'<='", "'-'", "'new'", "'.'", "'+'", "'*'", 
		"'/'", "'%'",
	];
	private static readonly _SYMBOLIC_NAMES: Array<string | undefined> = [
		undefined, undefined, undefined, undefined, undefined, undefined, undefined, 
		undefined, undefined, undefined, undefined, undefined, undefined, undefined, 
		undefined, undefined, undefined, undefined, undefined, undefined, undefined, 
		undefined, undefined, undefined, undefined, undefined, undefined, undefined, 
		undefined, undefined, undefined, undefined, undefined, undefined, undefined, 
		undefined, undefined, undefined, undefined, undefined, undefined, undefined, 
		undefined, undefined, "IDENT", "NUMBER", "CHARCONST", "WS", "BLOCK_COMMENT",
	];
	public static readonly VOCABULARY: Vocabulary = new VocabularyImpl(MicroJavaParser._LITERAL_NAMES, MicroJavaParser._SYMBOLIC_NAMES, []);

	// @Override
	// @NotNull
	public get vocabulary(): Vocabulary {
		return MicroJavaParser.VOCABULARY;
	}
	// tslint:enable:no-trailing-whitespace

	// @Override
	public get grammarFileName(): string { return "MicroJava.g4"; }

	// @Override
	public get ruleNames(): string[] { return MicroJavaParser.ruleNames; }

	// @Override
	public get serializedATN(): string { return MicroJavaParser._serializedATN; }

	protected createFailedPredicateException(predicate?: string, message?: string): FailedPredicateException {
		return new FailedPredicateException(this, predicate, message);
	}

	constructor(input: TokenStream) {
		super(input);
		this._interp = new ParserATNSimulator(MicroJavaParser._ATN, this);
	}
	// @RuleVersion(0)
	public program(): ProgramContext {
		let _localctx: ProgramContext = new ProgramContext(this._ctx, this.state);
		this.enterRule(_localctx, 0, MicroJavaParser.RULE_program);
		let _la: number;
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 48;
			this.match(MicroJavaParser.T__0);
			this.state = 49;
			this.match(MicroJavaParser.IDENT);
			this.state = 56;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			while ((((_la) & ~0x1F) === 0 && ((1 << _la) & ((1 << MicroJavaParser.T__3) | (1 << MicroJavaParser.T__7) | (1 << MicroJavaParser.T__8))) !== 0) || _la === MicroJavaParser.IDENT) {
				{
				this.state = 54;
				this._errHandler.sync(this);
				switch (this._input.LA(1)) {
				case MicroJavaParser.T__3:
					{
					this.state = 50;
					this.constDecl();
					}
					break;
				case MicroJavaParser.IDENT:
					{
					this.state = 51;
					this.globalVarDecl();
					}
					break;
				case MicroJavaParser.T__7:
					{
					this.state = 52;
					this.classDecl();
					}
					break;
				case MicroJavaParser.T__8:
					{
					this.state = 53;
					this.singletonDecl();
					}
					break;
				default:
					throw new NoViableAltException(this);
				}
				}
				this.state = 58;
				this._errHandler.sync(this);
				_la = this._input.LA(1);
			}
			this.state = 59;
			this.match(MicroJavaParser.T__1);
			this.state = 63;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			while (_la === MicroJavaParser.T__11 || _la === MicroJavaParser.IDENT) {
				{
				{
				this.state = 60;
				this.methodDecl();
				}
				}
				this.state = 65;
				this._errHandler.sync(this);
				_la = this._input.LA(1);
			}
			this.state = 66;
			this.match(MicroJavaParser.T__2);
			this.state = 67;
			this.match(MicroJavaParser.EOF);
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public constDecl(): ConstDeclContext {
		let _localctx: ConstDeclContext = new ConstDeclContext(this._ctx, this.state);
		this.enterRule(_localctx, 2, MicroJavaParser.RULE_constDecl);
		let _la: number;
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 69;
			this.match(MicroJavaParser.T__3);
			this.state = 70;
			this.type();
			this.state = 71;
			this.match(MicroJavaParser.IDENT);
			this.state = 72;
			this.match(MicroJavaParser.T__4);
			this.state = 73;
			_la = this._input.LA(1);
			if (!(_la === MicroJavaParser.NUMBER || _la === MicroJavaParser.CHARCONST)) {
			this._errHandler.recoverInline(this);
			} else {
				if (this._input.LA(1) === Token.EOF) {
					this.matchedEOF = true;
				}

				this._errHandler.reportMatch(this);
				this.consume();
			}
			this.state = 74;
			this.match(MicroJavaParser.T__5);
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public globalVarDecl(): GlobalVarDeclContext {
		let _localctx: GlobalVarDeclContext = new GlobalVarDeclContext(this._ctx, this.state);
		this.enterRule(_localctx, 4, MicroJavaParser.RULE_globalVarDecl);
		let _la: number;
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 76;
			this.type();
			this.state = 77;
			this.match(MicroJavaParser.IDENT);
			this.state = 82;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			while (_la === MicroJavaParser.T__6) {
				{
				{
				this.state = 78;
				this.match(MicroJavaParser.T__6);
				this.state = 79;
				this.match(MicroJavaParser.IDENT);
				}
				}
				this.state = 84;
				this._errHandler.sync(this);
				_la = this._input.LA(1);
			}
			this.state = 87;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			if (_la === MicroJavaParser.T__4) {
				{
				this.state = 85;
				this.match(MicroJavaParser.T__4);
				this.state = 86;
				this.expr();
				}
			}

			this.state = 89;
			this.match(MicroJavaParser.T__5);
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public varDecl(): VarDeclContext {
		let _localctx: VarDeclContext = new VarDeclContext(this._ctx, this.state);
		this.enterRule(_localctx, 6, MicroJavaParser.RULE_varDecl);
		let _la: number;
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 91;
			this.type();
			this.state = 92;
			this.match(MicroJavaParser.IDENT);
			this.state = 97;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			while (_la === MicroJavaParser.T__6) {
				{
				{
				this.state = 93;
				this.match(MicroJavaParser.T__6);
				this.state = 94;
				this.match(MicroJavaParser.IDENT);
				}
				}
				this.state = 99;
				this._errHandler.sync(this);
				_la = this._input.LA(1);
			}
			this.state = 100;
			this.match(MicroJavaParser.T__5);
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public classDecl(): ClassDeclContext {
		let _localctx: ClassDeclContext = new ClassDeclContext(this._ctx, this.state);
		this.enterRule(_localctx, 8, MicroJavaParser.RULE_classDecl);
		let _la: number;
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 102;
			this.match(MicroJavaParser.T__7);
			this.state = 103;
			this.match(MicroJavaParser.IDENT);
			this.state = 104;
			this.match(MicroJavaParser.T__1);
			this.state = 108;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			while (_la === MicroJavaParser.IDENT) {
				{
				{
				this.state = 105;
				this.varDecl();
				}
				}
				this.state = 110;
				this._errHandler.sync(this);
				_la = this._input.LA(1);
			}
			this.state = 111;
			this.match(MicroJavaParser.T__2);
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public singletonDecl(): SingletonDeclContext {
		let _localctx: SingletonDeclContext = new SingletonDeclContext(this._ctx, this.state);
		this.enterRule(_localctx, 10, MicroJavaParser.RULE_singletonDecl);
		let _la: number;
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 113;
			this.match(MicroJavaParser.T__8);
			this.state = 114;
			this.match(MicroJavaParser.IDENT);
			this.state = 115;
			this.match(MicroJavaParser.T__1);
			this.state = 119;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			while (_la === MicroJavaParser.IDENT) {
				{
				{
				this.state = 116;
				this.varDecl();
				}
				}
				this.state = 121;
				this._errHandler.sync(this);
				_la = this._input.LA(1);
			}
			this.state = 122;
			this.match(MicroJavaParser.T__2);
			this.state = 124;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			if (_la === MicroJavaParser.T__9) {
				{
				this.state = 123;
				this.singletonInitializers();
				}
			}

			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public singletonInitializers(): SingletonInitializersContext {
		let _localctx: SingletonInitializersContext = new SingletonInitializersContext(this._ctx, this.state);
		this.enterRule(_localctx, 12, MicroJavaParser.RULE_singletonInitializers);
		let _la: number;
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 126;
			this.match(MicroJavaParser.T__9);
			this.state = 127;
			this.expr();
			this.state = 132;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			while (_la === MicroJavaParser.T__6) {
				{
				{
				this.state = 128;
				this.match(MicroJavaParser.T__6);
				this.state = 129;
				this.expr();
				}
				}
				this.state = 134;
				this._errHandler.sync(this);
				_la = this._input.LA(1);
			}
			this.state = 135;
			this.match(MicroJavaParser.T__10);
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public methodDecl(): MethodDeclContext {
		let _localctx: MethodDeclContext = new MethodDeclContext(this._ctx, this.state);
		this.enterRule(_localctx, 14, MicroJavaParser.RULE_methodDecl);
		let _la: number;
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 139;
			this._errHandler.sync(this);
			switch (this._input.LA(1)) {
			case MicroJavaParser.IDENT:
				{
				this.state = 137;
				this.type();
				}
				break;
			case MicroJavaParser.T__11:
				{
				this.state = 138;
				this.match(MicroJavaParser.T__11);
				}
				break;
			default:
				throw new NoViableAltException(this);
			}
			this.state = 141;
			this.match(MicroJavaParser.IDENT);
			this.state = 142;
			this.match(MicroJavaParser.T__9);
			this.state = 144;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			if (_la === MicroJavaParser.IDENT) {
				{
				this.state = 143;
				this.formPars();
				}
			}

			this.state = 146;
			this.match(MicroJavaParser.T__10);
			this.state = 150;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			while (_la === MicroJavaParser.IDENT) {
				{
				{
				this.state = 147;
				this.varDecl();
				}
				}
				this.state = 152;
				this._errHandler.sync(this);
				_la = this._input.LA(1);
			}
			this.state = 153;
			this.block();
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public formPars(): FormParsContext {
		let _localctx: FormParsContext = new FormParsContext(this._ctx, this.state);
		this.enterRule(_localctx, 16, MicroJavaParser.RULE_formPars);
		let _la: number;
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 155;
			this.type();
			this.state = 156;
			this.match(MicroJavaParser.IDENT);
			this.state = 163;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			while (_la === MicroJavaParser.T__6) {
				{
				{
				this.state = 157;
				this.match(MicroJavaParser.T__6);
				this.state = 158;
				this.type();
				this.state = 159;
				this.match(MicroJavaParser.IDENT);
				}
				}
				this.state = 165;
				this._errHandler.sync(this);
				_la = this._input.LA(1);
			}
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public type(): TypeContext {
		let _localctx: TypeContext = new TypeContext(this._ctx, this.state);
		this.enterRule(_localctx, 18, MicroJavaParser.RULE_type);
		let _la: number;
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 166;
			this.match(MicroJavaParser.IDENT);
			this.state = 169;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			if (_la === MicroJavaParser.T__12) {
				{
				this.state = 167;
				this.match(MicroJavaParser.T__12);
				this.state = 168;
				this.match(MicroJavaParser.T__13);
				}
			}

			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public block(): BlockContext {
		let _localctx: BlockContext = new BlockContext(this._ctx, this.state);
		this.enterRule(_localctx, 20, MicroJavaParser.RULE_block);
		let _la: number;
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 171;
			this.match(MicroJavaParser.T__1);
			this.state = 175;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			while ((((_la) & ~0x1F) === 0 && ((1 << _la) & ((1 << MicroJavaParser.T__1) | (1 << MicroJavaParser.T__5) | (1 << MicroJavaParser.T__16) | (1 << MicroJavaParser.T__18) | (1 << MicroJavaParser.T__19) | (1 << MicroJavaParser.T__20) | (1 << MicroJavaParser.T__21) | (1 << MicroJavaParser.T__22))) !== 0) || _la === MicroJavaParser.IDENT) {
				{
				{
				this.state = 172;
				this.statement();
				}
				}
				this.state = 177;
				this._errHandler.sync(this);
				_la = this._input.LA(1);
			}
			this.state = 178;
			this.match(MicroJavaParser.T__2);
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public statement(): StatementContext {
		let _localctx: StatementContext = new StatementContext(this._ctx, this.state);
		this.enterRule(_localctx, 22, MicroJavaParser.RULE_statement);
		let _la: number;
		try {
			this.state = 231;
			this._errHandler.sync(this);
			switch (this._input.LA(1)) {
			case MicroJavaParser.IDENT:
				this.enterOuterAlt(_localctx, 1);
				{
				this.state = 180;
				this.designator();
				this.state = 187;
				this._errHandler.sync(this);
				switch (this._input.LA(1)) {
				case MicroJavaParser.T__4:
				case MicroJavaParser.T__23:
				case MicroJavaParser.T__24:
				case MicroJavaParser.T__25:
				case MicroJavaParser.T__26:
				case MicroJavaParser.T__27:
					{
					this.state = 181;
					this.assignop();
					this.state = 182;
					this.expr();
					}
					break;
				case MicroJavaParser.T__9:
					{
					this.state = 184;
					this.actPars();
					}
					break;
				case MicroJavaParser.T__14:
					{
					this.state = 185;
					this.match(MicroJavaParser.T__14);
					}
					break;
				case MicroJavaParser.T__15:
					{
					this.state = 186;
					this.match(MicroJavaParser.T__15);
					}
					break;
				default:
					throw new NoViableAltException(this);
				}
				this.state = 189;
				this.match(MicroJavaParser.T__5);
				}
				break;
			case MicroJavaParser.T__16:
				this.enterOuterAlt(_localctx, 2);
				{
				this.state = 191;
				this.match(MicroJavaParser.T__16);
				this.state = 192;
				this.match(MicroJavaParser.T__9);
				this.state = 193;
				this.condition();
				this.state = 194;
				this.match(MicroJavaParser.T__10);
				this.state = 195;
				this.statement();
				this.state = 198;
				this._errHandler.sync(this);
				switch ( this.interpreter.adaptivePredict(this._input, 17, this._ctx) ) {
				case 1:
					{
					this.state = 196;
					this.match(MicroJavaParser.T__17);
					this.state = 197;
					this.statement();
					}
					break;
				}
				}
				break;
			case MicroJavaParser.T__18:
				this.enterOuterAlt(_localctx, 3);
				{
				this.state = 200;
				this.match(MicroJavaParser.T__18);
				this.state = 201;
				this.match(MicroJavaParser.T__9);
				this.state = 202;
				this.condition();
				this.state = 203;
				this.match(MicroJavaParser.T__10);
				this.state = 204;
				this.statement();
				}
				break;
			case MicroJavaParser.T__19:
				this.enterOuterAlt(_localctx, 4);
				{
				this.state = 206;
				this.match(MicroJavaParser.T__19);
				this.state = 207;
				this.match(MicroJavaParser.T__5);
				}
				break;
			case MicroJavaParser.T__20:
				this.enterOuterAlt(_localctx, 5);
				{
				this.state = 208;
				this.match(MicroJavaParser.T__20);
				this.state = 210;
				this._errHandler.sync(this);
				_la = this._input.LA(1);
				if (_la === MicroJavaParser.T__9 || ((((_la - 37)) & ~0x1F) === 0 && ((1 << (_la - 37)) & ((1 << (MicroJavaParser.T__36 - 37)) | (1 << (MicroJavaParser.T__37 - 37)) | (1 << (MicroJavaParser.IDENT - 37)) | (1 << (MicroJavaParser.NUMBER - 37)) | (1 << (MicroJavaParser.CHARCONST - 37)))) !== 0)) {
					{
					this.state = 209;
					this.expr();
					}
				}

				this.state = 212;
				this.match(MicroJavaParser.T__5);
				}
				break;
			case MicroJavaParser.T__21:
				this.enterOuterAlt(_localctx, 6);
				{
				this.state = 213;
				this.match(MicroJavaParser.T__21);
				this.state = 214;
				this.match(MicroJavaParser.T__9);
				this.state = 215;
				this.designator();
				this.state = 216;
				this.match(MicroJavaParser.T__10);
				this.state = 217;
				this.match(MicroJavaParser.T__5);
				}
				break;
			case MicroJavaParser.T__22:
				this.enterOuterAlt(_localctx, 7);
				{
				this.state = 219;
				this.match(MicroJavaParser.T__22);
				this.state = 220;
				this.match(MicroJavaParser.T__9);
				this.state = 221;
				this.expr();
				this.state = 224;
				this._errHandler.sync(this);
				_la = this._input.LA(1);
				if (_la === MicroJavaParser.T__6) {
					{
					this.state = 222;
					this.match(MicroJavaParser.T__6);
					this.state = 223;
					this.match(MicroJavaParser.NUMBER);
					}
				}

				this.state = 226;
				this.match(MicroJavaParser.T__10);
				this.state = 227;
				this.match(MicroJavaParser.T__5);
				}
				break;
			case MicroJavaParser.T__1:
				this.enterOuterAlt(_localctx, 8);
				{
				this.state = 229;
				this.block();
				}
				break;
			case MicroJavaParser.T__5:
				this.enterOuterAlt(_localctx, 9);
				{
				this.state = 230;
				this.match(MicroJavaParser.T__5);
				}
				break;
			default:
				throw new NoViableAltException(this);
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public assignop(): AssignopContext {
		let _localctx: AssignopContext = new AssignopContext(this._ctx, this.state);
		this.enterRule(_localctx, 24, MicroJavaParser.RULE_assignop);
		let _la: number;
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 233;
			_la = this._input.LA(1);
			if (!((((_la) & ~0x1F) === 0 && ((1 << _la) & ((1 << MicroJavaParser.T__4) | (1 << MicroJavaParser.T__23) | (1 << MicroJavaParser.T__24) | (1 << MicroJavaParser.T__25) | (1 << MicroJavaParser.T__26) | (1 << MicroJavaParser.T__27))) !== 0))) {
			this._errHandler.recoverInline(this);
			} else {
				if (this._input.LA(1) === Token.EOF) {
					this.matchedEOF = true;
				}

				this._errHandler.reportMatch(this);
				this.consume();
			}
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public actPars(): ActParsContext {
		let _localctx: ActParsContext = new ActParsContext(this._ctx, this.state);
		this.enterRule(_localctx, 26, MicroJavaParser.RULE_actPars);
		let _la: number;
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 235;
			this.match(MicroJavaParser.T__9);
			this.state = 244;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			if (_la === MicroJavaParser.T__9 || ((((_la - 37)) & ~0x1F) === 0 && ((1 << (_la - 37)) & ((1 << (MicroJavaParser.T__36 - 37)) | (1 << (MicroJavaParser.T__37 - 37)) | (1 << (MicroJavaParser.IDENT - 37)) | (1 << (MicroJavaParser.NUMBER - 37)) | (1 << (MicroJavaParser.CHARCONST - 37)))) !== 0)) {
				{
				this.state = 236;
				this.expr();
				this.state = 241;
				this._errHandler.sync(this);
				_la = this._input.LA(1);
				while (_la === MicroJavaParser.T__6) {
					{
					{
					this.state = 237;
					this.match(MicroJavaParser.T__6);
					this.state = 238;
					this.expr();
					}
					}
					this.state = 243;
					this._errHandler.sync(this);
					_la = this._input.LA(1);
				}
				}
			}

			this.state = 246;
			this.match(MicroJavaParser.T__10);
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public condition(): ConditionContext {
		let _localctx: ConditionContext = new ConditionContext(this._ctx, this.state);
		this.enterRule(_localctx, 28, MicroJavaParser.RULE_condition);
		let _la: number;
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 248;
			this.condTerm();
			this.state = 253;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			while (_la === MicroJavaParser.T__28) {
				{
				{
				this.state = 249;
				this.match(MicroJavaParser.T__28);
				this.state = 250;
				this.condTerm();
				}
				}
				this.state = 255;
				this._errHandler.sync(this);
				_la = this._input.LA(1);
			}
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public condTerm(): CondTermContext {
		let _localctx: CondTermContext = new CondTermContext(this._ctx, this.state);
		this.enterRule(_localctx, 30, MicroJavaParser.RULE_condTerm);
		let _la: number;
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 256;
			this.condFact();
			this.state = 261;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			while (_la === MicroJavaParser.T__29) {
				{
				{
				this.state = 257;
				this.match(MicroJavaParser.T__29);
				this.state = 258;
				this.condFact();
				}
				}
				this.state = 263;
				this._errHandler.sync(this);
				_la = this._input.LA(1);
			}
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public condFact(): CondFactContext {
		let _localctx: CondFactContext = new CondFactContext(this._ctx, this.state);
		this.enterRule(_localctx, 32, MicroJavaParser.RULE_condFact);
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 264;
			this.expr();
			this.state = 265;
			this.relop();
			this.state = 266;
			this.expr();
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public relop(): RelopContext {
		let _localctx: RelopContext = new RelopContext(this._ctx, this.state);
		this.enterRule(_localctx, 34, MicroJavaParser.RULE_relop);
		let _la: number;
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 268;
			_la = this._input.LA(1);
			if (!(((((_la - 31)) & ~0x1F) === 0 && ((1 << (_la - 31)) & ((1 << (MicroJavaParser.T__30 - 31)) | (1 << (MicroJavaParser.T__31 - 31)) | (1 << (MicroJavaParser.T__32 - 31)) | (1 << (MicroJavaParser.T__33 - 31)) | (1 << (MicroJavaParser.T__34 - 31)) | (1 << (MicroJavaParser.T__35 - 31)))) !== 0))) {
			this._errHandler.recoverInline(this);
			} else {
				if (this._input.LA(1) === Token.EOF) {
					this.matchedEOF = true;
				}

				this._errHandler.reportMatch(this);
				this.consume();
			}
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public expr(): ExprContext {
		let _localctx: ExprContext = new ExprContext(this._ctx, this.state);
		this.enterRule(_localctx, 36, MicroJavaParser.RULE_expr);
		let _la: number;
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 271;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			if (_la === MicroJavaParser.T__36) {
				{
				this.state = 270;
				this.match(MicroJavaParser.T__36);
				}
			}

			this.state = 273;
			this.term();
			this.state = 279;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			while (_la === MicroJavaParser.T__36 || _la === MicroJavaParser.T__39) {
				{
				{
				this.state = 274;
				this.addop();
				this.state = 275;
				this.term();
				}
				}
				this.state = 281;
				this._errHandler.sync(this);
				_la = this._input.LA(1);
			}
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public term(): TermContext {
		let _localctx: TermContext = new TermContext(this._ctx, this.state);
		this.enterRule(_localctx, 38, MicroJavaParser.RULE_term);
		let _la: number;
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 282;
			this.factor();
			this.state = 288;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			while (((((_la - 41)) & ~0x1F) === 0 && ((1 << (_la - 41)) & ((1 << (MicroJavaParser.T__40 - 41)) | (1 << (MicroJavaParser.T__41 - 41)) | (1 << (MicroJavaParser.T__42 - 41)))) !== 0)) {
				{
				{
				this.state = 283;
				this.mulop();
				this.state = 284;
				this.factor();
				}
				}
				this.state = 290;
				this._errHandler.sync(this);
				_la = this._input.LA(1);
			}
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public factor(): FactorContext {
		let _localctx: FactorContext = new FactorContext(this._ctx, this.state);
		this.enterRule(_localctx, 40, MicroJavaParser.RULE_factor);
		let _la: number;
		try {
			this.state = 309;
			this._errHandler.sync(this);
			switch (this._input.LA(1)) {
			case MicroJavaParser.IDENT:
				this.enterOuterAlt(_localctx, 1);
				{
				this.state = 291;
				this.designator();
				this.state = 293;
				this._errHandler.sync(this);
				_la = this._input.LA(1);
				if (_la === MicroJavaParser.T__9) {
					{
					this.state = 292;
					this.actPars();
					}
				}

				}
				break;
			case MicroJavaParser.NUMBER:
				this.enterOuterAlt(_localctx, 2);
				{
				this.state = 295;
				this.match(MicroJavaParser.NUMBER);
				}
				break;
			case MicroJavaParser.CHARCONST:
				this.enterOuterAlt(_localctx, 3);
				{
				this.state = 296;
				this.match(MicroJavaParser.CHARCONST);
				}
				break;
			case MicroJavaParser.T__37:
				this.enterOuterAlt(_localctx, 4);
				{
				this.state = 297;
				this.match(MicroJavaParser.T__37);
				this.state = 298;
				this.match(MicroJavaParser.IDENT);
				this.state = 303;
				this._errHandler.sync(this);
				_la = this._input.LA(1);
				if (_la === MicroJavaParser.T__12) {
					{
					this.state = 299;
					this.match(MicroJavaParser.T__12);
					this.state = 300;
					this.expr();
					this.state = 301;
					this.match(MicroJavaParser.T__13);
					}
				}

				}
				break;
			case MicroJavaParser.T__9:
				this.enterOuterAlt(_localctx, 5);
				{
				this.state = 305;
				this.match(MicroJavaParser.T__9);
				this.state = 306;
				this.expr();
				this.state = 307;
				this.match(MicroJavaParser.T__10);
				}
				break;
			default:
				throw new NoViableAltException(this);
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public designator(): DesignatorContext {
		let _localctx: DesignatorContext = new DesignatorContext(this._ctx, this.state);
		this.enterRule(_localctx, 42, MicroJavaParser.RULE_designator);
		let _la: number;
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 311;
			this.match(MicroJavaParser.IDENT);
			this.state = 320;
			this._errHandler.sync(this);
			_la = this._input.LA(1);
			while (_la === MicroJavaParser.T__12 || _la === MicroJavaParser.T__38) {
				{
				this.state = 318;
				this._errHandler.sync(this);
				switch (this._input.LA(1)) {
				case MicroJavaParser.T__38:
					{
					this.state = 312;
					this.match(MicroJavaParser.T__38);
					this.state = 313;
					this.match(MicroJavaParser.IDENT);
					}
					break;
				case MicroJavaParser.T__12:
					{
					this.state = 314;
					this.match(MicroJavaParser.T__12);
					this.state = 315;
					this.expr();
					this.state = 316;
					this.match(MicroJavaParser.T__13);
					}
					break;
				default:
					throw new NoViableAltException(this);
				}
				}
				this.state = 322;
				this._errHandler.sync(this);
				_la = this._input.LA(1);
			}
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public addop(): AddopContext {
		let _localctx: AddopContext = new AddopContext(this._ctx, this.state);
		this.enterRule(_localctx, 44, MicroJavaParser.RULE_addop);
		let _la: number;
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 323;
			_la = this._input.LA(1);
			if (!(_la === MicroJavaParser.T__36 || _la === MicroJavaParser.T__39)) {
			this._errHandler.recoverInline(this);
			} else {
				if (this._input.LA(1) === Token.EOF) {
					this.matchedEOF = true;
				}

				this._errHandler.reportMatch(this);
				this.consume();
			}
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}
	// @RuleVersion(0)
	public mulop(): MulopContext {
		let _localctx: MulopContext = new MulopContext(this._ctx, this.state);
		this.enterRule(_localctx, 46, MicroJavaParser.RULE_mulop);
		let _la: number;
		try {
			this.enterOuterAlt(_localctx, 1);
			{
			this.state = 325;
			_la = this._input.LA(1);
			if (!(((((_la - 41)) & ~0x1F) === 0 && ((1 << (_la - 41)) & ((1 << (MicroJavaParser.T__40 - 41)) | (1 << (MicroJavaParser.T__41 - 41)) | (1 << (MicroJavaParser.T__42 - 41)))) !== 0))) {
			this._errHandler.recoverInline(this);
			} else {
				if (this._input.LA(1) === Token.EOF) {
					this.matchedEOF = true;
				}

				this._errHandler.reportMatch(this);
				this.consume();
			}
			}
		}
		catch (re) {
			if (re instanceof RecognitionException) {
				_localctx.exception = re;
				this._errHandler.reportError(this, re);
				this._errHandler.recover(this, re);
			} else {
				throw re;
			}
		}
		finally {
			this.exitRule();
		}
		return _localctx;
	}

	public static readonly _serializedATN: string =
		"\x03\uC91D\uCABA\u058D\uAFBA\u4F53\u0607\uEA8B\uC241\x032\u014A\x04\x02" +
		"\t\x02\x04\x03\t\x03\x04\x04\t\x04\x04\x05\t\x05\x04\x06\t\x06\x04\x07" +
		"\t\x07\x04\b\t\b\x04\t\t\t\x04\n\t\n\x04\v\t\v\x04\f\t\f\x04\r\t\r\x04" +
		"\x0E\t\x0E\x04\x0F\t\x0F\x04\x10\t\x10\x04\x11\t\x11\x04\x12\t\x12\x04" +
		"\x13\t\x13\x04\x14\t\x14\x04\x15\t\x15\x04\x16\t\x16\x04\x17\t\x17\x04" +
		"\x18\t\x18\x04\x19\t\x19\x03\x02\x03\x02\x03\x02\x03\x02\x03\x02\x03\x02" +
		"\x07\x029\n\x02\f\x02\x0E\x02<\v\x02\x03\x02\x03\x02\x07\x02@\n\x02\f" +
		"\x02\x0E\x02C\v\x02\x03\x02\x03\x02\x03\x02\x03\x03\x03\x03\x03\x03\x03" +
		"\x03\x03\x03\x03\x03\x03\x03\x03\x04\x03\x04\x03\x04\x03\x04\x07\x04S" +
		"\n\x04\f\x04\x0E\x04V\v\x04\x03\x04\x03\x04\x05\x04Z\n\x04\x03\x04\x03" +
		"\x04\x03\x05\x03\x05\x03\x05\x03\x05\x07\x05b\n\x05\f\x05\x0E\x05e\v\x05" +
		"\x03\x05\x03\x05\x03\x06\x03\x06\x03\x06\x03\x06\x07\x06m\n\x06\f\x06" +
		"\x0E\x06p\v\x06\x03\x06\x03\x06\x03\x07\x03\x07\x03\x07\x03\x07\x07\x07" +
		"x\n\x07\f\x07\x0E\x07{\v\x07\x03\x07\x03\x07\x05\x07\x7F\n\x07\x03\b\x03" +
		"\b\x03\b\x03\b\x07\b\x85\n\b\f\b\x0E\b\x88\v\b\x03\b\x03\b\x03\t\x03\t" +
		"\x05\t\x8E\n\t\x03\t\x03\t\x03\t\x05\t\x93\n\t\x03\t\x03\t\x07\t\x97\n" +
		"\t\f\t\x0E\t\x9A\v\t\x03\t\x03\t\x03\n\x03\n\x03\n\x03\n\x03\n\x03\n\x07" +
		"\n\xA4\n\n\f\n\x0E\n\xA7\v\n\x03\v\x03\v\x03\v\x05\v\xAC\n\v\x03\f\x03" +
		"\f\x07\f\xB0\n\f\f\f\x0E\f\xB3\v\f\x03\f\x03\f\x03\r\x03\r\x03\r\x03\r" +
		"\x03\r\x03\r\x03\r\x05\r\xBE\n\r\x03\r\x03\r\x03\r\x03\r\x03\r\x03\r\x03" +
		"\r\x03\r\x03\r\x05\r\xC9\n\r\x03\r\x03\r\x03\r\x03\r\x03\r\x03\r\x03\r" +
		"\x03\r\x03\r\x03\r\x05\r\xD5\n\r\x03\r\x03\r\x03\r\x03\r\x03\r\x03\r\x03" +
		"\r\x03\r\x03\r\x03\r\x03\r\x03\r\x05\r\xE3\n\r\x03\r\x03\r\x03\r\x03\r" +
		"\x03\r\x05\r\xEA\n\r\x03\x0E\x03\x0E\x03\x0F\x03\x0F\x03\x0F\x03\x0F\x07" +
		"\x0F\xF2\n\x0F\f\x0F\x0E\x0F\xF5\v\x0F\x05\x0F\xF7\n\x0F\x03\x0F\x03\x0F" +
		"\x03\x10\x03\x10\x03\x10\x07\x10\xFE\n\x10\f\x10\x0E\x10\u0101\v\x10\x03" +
		"\x11\x03\x11\x03\x11\x07\x11\u0106\n\x11\f\x11\x0E\x11\u0109\v\x11\x03" +
		"\x12\x03\x12\x03\x12\x03\x12\x03\x13\x03\x13\x03\x14\x05\x14\u0112\n\x14" +
		"\x03\x14\x03\x14\x03\x14\x03\x14\x07\x14\u0118\n\x14\f\x14\x0E\x14\u011B" +
		"\v\x14\x03\x15\x03\x15\x03\x15\x03\x15\x07\x15\u0121\n\x15\f\x15\x0E\x15" +
		"\u0124\v\x15\x03\x16\x03\x16\x05\x16\u0128\n\x16\x03\x16\x03\x16\x03\x16" +
		"\x03\x16\x03\x16\x03\x16\x03\x16\x03\x16\x05\x16\u0132\n\x16\x03\x16\x03" +
		"\x16\x03\x16\x03\x16\x05\x16\u0138\n\x16\x03\x17\x03\x17\x03\x17\x03\x17" +
		"\x03\x17\x03\x17\x03\x17\x07\x17\u0141\n\x17\f\x17\x0E\x17\u0144\v\x17" +
		"\x03\x18\x03\x18\x03\x19\x03\x19\x03\x19\x02\x02\x02\x1A\x02\x02\x04\x02" +
		"\x06\x02\b\x02\n\x02\f\x02\x0E\x02\x10\x02\x12\x02\x14\x02\x16\x02\x18" +
		"\x02\x1A\x02\x1C\x02\x1E\x02 \x02\"\x02$\x02&\x02(\x02*\x02,\x02.\x02" +
		"0\x02\x02\x07\x03\x02/0\x04\x02\x07\x07\x1A\x1E\x03\x02!&\x04\x02\'\'" +
		"**\x03\x02+-\x02\u0160\x022\x03\x02\x02\x02\x04G\x03\x02\x02\x02\x06N" +
		"\x03\x02\x02\x02\b]\x03\x02\x02\x02\nh\x03\x02\x02\x02\fs\x03\x02\x02" +
		"\x02\x0E\x80\x03\x02\x02\x02\x10\x8D\x03\x02\x02\x02\x12\x9D\x03\x02\x02" +
		"\x02\x14\xA8\x03\x02\x02\x02\x16\xAD\x03\x02\x02\x02\x18\xE9\x03\x02\x02" +
		"\x02\x1A\xEB\x03\x02\x02\x02\x1C\xED\x03\x02\x02\x02\x1E\xFA\x03\x02\x02" +
		"\x02 \u0102\x03\x02\x02\x02\"\u010A\x03\x02\x02\x02$\u010E\x03\x02\x02" +
		"\x02&\u0111\x03\x02\x02\x02(\u011C\x03\x02\x02\x02*\u0137\x03\x02\x02" +
		"\x02,\u0139\x03\x02\x02\x02.\u0145\x03\x02\x02\x020\u0147\x03\x02\x02" +
		"\x0223\x07\x03\x02\x023:\x07.\x02\x0249\x05\x04\x03\x0259\x05\x06\x04" +
		"\x0269\x05\n\x06\x0279\x05\f\x07\x0284\x03\x02\x02\x0285\x03\x02\x02\x02" +
		"86\x03\x02\x02\x0287\x03\x02\x02\x029<\x03\x02\x02\x02:8\x03\x02\x02\x02" +
		":;\x03\x02\x02\x02;=\x03\x02\x02\x02<:\x03\x02\x02\x02=A\x07\x04\x02\x02" +
		">@\x05\x10\t\x02?>\x03\x02\x02\x02@C\x03\x02\x02\x02A?\x03\x02\x02\x02" +
		"AB\x03\x02\x02\x02BD\x03\x02\x02\x02CA\x03\x02\x02\x02DE\x07\x05\x02\x02" +
		"EF\x07\x02\x02\x03F\x03\x03\x02\x02\x02GH\x07\x06\x02\x02HI\x05\x14\v" +
		"\x02IJ\x07.\x02\x02JK\x07\x07\x02\x02KL\t\x02\x02\x02LM\x07\b\x02\x02" +
		"M\x05\x03\x02\x02\x02NO\x05\x14\v\x02OT\x07.\x02\x02PQ\x07\t\x02\x02Q" +
		"S\x07.\x02\x02RP\x03\x02\x02\x02SV\x03\x02\x02\x02TR\x03\x02\x02\x02T" +
		"U\x03\x02\x02\x02UY\x03\x02\x02\x02VT\x03\x02\x02\x02WX\x07\x07\x02\x02" +
		"XZ\x05&\x14\x02YW\x03\x02\x02\x02YZ\x03\x02\x02\x02Z[\x03\x02\x02\x02" +
		"[\\\x07\b\x02\x02\\\x07\x03\x02\x02\x02]^\x05\x14\v\x02^c\x07.\x02\x02" +
		"_`\x07\t\x02\x02`b\x07.\x02\x02a_\x03\x02\x02\x02be\x03\x02\x02\x02ca" +
		"\x03\x02\x02\x02cd\x03\x02\x02\x02df\x03\x02\x02\x02ec\x03\x02\x02\x02" +
		"fg\x07\b\x02\x02g\t\x03\x02\x02\x02hi\x07\n\x02\x02ij\x07.\x02\x02jn\x07" +
		"\x04\x02\x02km\x05\b\x05\x02lk\x03\x02\x02\x02mp\x03\x02\x02\x02nl\x03" +
		"\x02\x02\x02no\x03\x02\x02\x02oq\x03\x02\x02\x02pn\x03\x02\x02\x02qr\x07" +
		"\x05\x02\x02r\v\x03\x02\x02\x02st\x07\v\x02\x02tu\x07.\x02\x02uy\x07\x04" +
		"\x02\x02vx\x05\b\x05\x02wv\x03\x02\x02\x02x{\x03\x02\x02\x02yw\x03\x02" +
		"\x02\x02yz\x03\x02\x02\x02z|\x03\x02\x02\x02{y\x03\x02\x02\x02|~\x07\x05" +
		"\x02\x02}\x7F\x05\x0E\b\x02~}\x03\x02\x02\x02~\x7F\x03\x02\x02\x02\x7F" +
		"\r\x03\x02\x02\x02\x80\x81\x07\f\x02\x02\x81\x86\x05&\x14\x02\x82\x83" +
		"\x07\t\x02\x02\x83\x85\x05&\x14\x02\x84\x82\x03\x02\x02\x02\x85\x88\x03" +
		"\x02\x02\x02\x86\x84\x03\x02\x02\x02\x86\x87\x03\x02\x02\x02\x87\x89\x03" +
		"\x02\x02\x02\x88\x86\x03\x02\x02\x02\x89\x8A\x07\r\x02\x02\x8A\x0F\x03" +
		"\x02\x02\x02\x8B\x8E\x05\x14\v\x02\x8C\x8E\x07\x0E\x02\x02\x8D\x8B\x03" +
		"\x02\x02\x02\x8D\x8C\x03\x02\x02\x02\x8E\x8F\x03\x02\x02\x02\x8F\x90\x07" +
		".\x02\x02\x90\x92\x07\f\x02\x02\x91\x93\x05\x12\n\x02\x92\x91\x03\x02" +
		"\x02\x02\x92\x93\x03\x02\x02\x02\x93\x94\x03\x02\x02\x02\x94\x98\x07\r" +
		"\x02\x02\x95\x97\x05\b\x05\x02\x96\x95\x03\x02\x02\x02\x97\x9A\x03\x02" +
		"\x02\x02\x98\x96\x03\x02\x02\x02\x98\x99\x03\x02\x02\x02\x99\x9B\x03\x02" +
		"\x02\x02\x9A\x98\x03\x02\x02\x02\x9B\x9C\x05\x16\f\x02\x9C\x11\x03\x02" +
		"\x02\x02\x9D\x9E\x05\x14\v\x02\x9E\xA5\x07.\x02\x02\x9F\xA0\x07\t\x02" +
		"\x02\xA0\xA1\x05\x14\v\x02\xA1\xA2\x07.\x02\x02\xA2\xA4\x03\x02\x02\x02" +
		"\xA3\x9F\x03\x02\x02\x02\xA4\xA7\x03\x02\x02\x02\xA5\xA3\x03\x02\x02\x02" +
		"\xA5\xA6\x03\x02\x02\x02\xA6\x13\x03\x02\x02\x02\xA7\xA5\x03\x02\x02\x02" +
		"\xA8\xAB\x07.\x02\x02\xA9\xAA\x07\x0F\x02\x02\xAA\xAC\x07\x10\x02\x02" +
		"\xAB\xA9\x03\x02\x02\x02\xAB\xAC\x03\x02\x02\x02\xAC\x15\x03\x02\x02\x02" +
		"\xAD\xB1\x07\x04\x02\x02\xAE\xB0\x05\x18\r\x02\xAF\xAE\x03\x02\x02\x02" +
		"\xB0\xB3\x03\x02\x02\x02\xB1\xAF\x03\x02\x02\x02\xB1\xB2\x03\x02\x02\x02" +
		"\xB2\xB4\x03\x02\x02\x02\xB3\xB1\x03\x02\x02\x02\xB4\xB5\x07\x05\x02\x02" +
		"\xB5\x17\x03\x02\x02\x02\xB6\xBD\x05,\x17\x02\xB7\xB8\x05\x1A\x0E\x02" +
		"\xB8\xB9\x05&\x14\x02\xB9\xBE\x03\x02\x02\x02\xBA\xBE\x05\x1C\x0F\x02" +
		"\xBB\xBE\x07\x11\x02\x02\xBC\xBE\x07\x12\x02\x02\xBD\xB7\x03\x02\x02\x02" +
		"\xBD\xBA\x03\x02\x02\x02\xBD\xBB\x03\x02\x02\x02\xBD\xBC\x03\x02\x02\x02" +
		"\xBE\xBF\x03\x02\x02\x02\xBF\xC0\x07\b\x02\x02\xC0\xEA\x03\x02\x02\x02" +
		"\xC1\xC2\x07\x13\x02\x02\xC2\xC3\x07\f\x02\x02\xC3\xC4\x05\x1E\x10\x02" +
		"\xC4\xC5\x07\r\x02\x02\xC5\xC8\x05\x18\r\x02\xC6\xC7\x07\x14\x02\x02\xC7" +
		"\xC9\x05\x18\r\x02\xC8\xC6\x03\x02\x02\x02\xC8\xC9\x03\x02\x02\x02\xC9" +
		"\xEA\x03\x02\x02\x02\xCA\xCB\x07\x15\x02\x02\xCB\xCC\x07\f\x02\x02\xCC" +
		"\xCD\x05\x1E\x10\x02\xCD\xCE\x07\r\x02\x02\xCE\xCF\x05\x18\r\x02\xCF\xEA" +
		"\x03\x02\x02\x02\xD0\xD1\x07\x16\x02\x02\xD1\xEA\x07\b\x02\x02\xD2\xD4" +
		"\x07\x17\x02\x02\xD3\xD5\x05&\x14\x02\xD4\xD3\x03\x02\x02\x02\xD4\xD5" +
		"\x03\x02\x02\x02\xD5\xD6\x03\x02\x02\x02\xD6\xEA\x07\b\x02\x02\xD7\xD8" +
		"\x07\x18\x02\x02\xD8\xD9\x07\f\x02\x02\xD9\xDA\x05,\x17\x02\xDA\xDB\x07" +
		"\r\x02\x02\xDB\xDC\x07\b\x02\x02\xDC\xEA\x03\x02\x02\x02\xDD\xDE\x07\x19" +
		"\x02\x02\xDE\xDF\x07\f\x02\x02\xDF\xE2\x05&\x14\x02\xE0\xE1\x07\t\x02" +
		"\x02\xE1\xE3\x07/\x02\x02\xE2\xE0\x03\x02\x02\x02\xE2\xE3\x03\x02\x02" +
		"\x02\xE3\xE4\x03\x02\x02\x02\xE4\xE5\x07\r\x02\x02\xE5\xE6\x07\b\x02\x02" +
		"\xE6\xEA\x03\x02\x02\x02\xE7\xEA\x05\x16\f\x02\xE8\xEA\x07\b\x02\x02\xE9" +
		"\xB6\x03\x02\x02\x02\xE9\xC1\x03\x02\x02\x02\xE9\xCA\x03\x02\x02\x02\xE9" +
		"\xD0\x03\x02\x02\x02\xE9\xD2\x03\x02\x02\x02\xE9\xD7\x03\x02\x02\x02\xE9" +
		"\xDD\x03\x02\x02\x02\xE9\xE7\x03\x02\x02\x02\xE9\xE8\x03\x02\x02\x02\xEA" +
		"\x19\x03\x02\x02\x02\xEB\xEC\t\x03\x02\x02\xEC\x1B\x03\x02\x02\x02\xED" +
		"\xF6\x07\f\x02\x02\xEE\xF3\x05&\x14\x02\xEF\xF0\x07\t\x02\x02\xF0\xF2" +
		"\x05&\x14\x02\xF1\xEF\x03\x02\x02\x02\xF2\xF5\x03\x02\x02\x02\xF3\xF1" +
		"\x03\x02\x02\x02\xF3\xF4\x03\x02\x02\x02\xF4\xF7\x03\x02\x02\x02\xF5\xF3" +
		"\x03\x02\x02\x02\xF6\xEE\x03\x02\x02\x02\xF6\xF7\x03\x02\x02\x02\xF7\xF8" +
		"\x03\x02\x02\x02\xF8\xF9\x07\r\x02\x02\xF9\x1D\x03\x02\x02\x02\xFA\xFF" +
		"\x05 \x11\x02\xFB\xFC\x07\x1F\x02\x02\xFC\xFE\x05 \x11\x02\xFD\xFB\x03" +
		"\x02\x02\x02\xFE\u0101\x03\x02\x02\x02\xFF\xFD\x03\x02\x02\x02\xFF\u0100" +
		"\x03\x02\x02\x02\u0100\x1F\x03\x02\x02\x02\u0101\xFF\x03\x02\x02\x02\u0102" +
		"\u0107\x05\"\x12\x02\u0103\u0104\x07 \x02\x02\u0104\u0106\x05\"\x12\x02" +
		"\u0105\u0103\x03\x02\x02\x02\u0106\u0109\x03\x02\x02\x02\u0107\u0105\x03" +
		"\x02\x02\x02\u0107\u0108\x03\x02\x02\x02\u0108!\x03\x02\x02\x02\u0109" +
		"\u0107\x03\x02\x02\x02\u010A\u010B\x05&\x14\x02\u010B\u010C\x05$\x13\x02" +
		"\u010C\u010D\x05&\x14\x02\u010D#\x03\x02\x02\x02\u010E\u010F\t\x04\x02" +
		"\x02\u010F%\x03\x02\x02\x02\u0110\u0112\x07\'\x02\x02\u0111\u0110\x03" +
		"\x02\x02\x02\u0111\u0112\x03\x02\x02\x02\u0112\u0113\x03\x02\x02\x02\u0113" +
		"\u0119\x05(\x15\x02\u0114\u0115\x05.\x18\x02\u0115\u0116\x05(\x15\x02" +
		"\u0116\u0118\x03\x02\x02\x02\u0117\u0114\x03\x02\x02\x02\u0118\u011B\x03" +
		"\x02\x02\x02\u0119\u0117\x03\x02\x02\x02\u0119\u011A\x03\x02\x02\x02\u011A" +
		"\'\x03\x02\x02\x02\u011B\u0119\x03\x02\x02\x02\u011C\u0122\x05*\x16\x02" +
		"\u011D\u011E\x050\x19\x02\u011E\u011F\x05*\x16\x02\u011F\u0121\x03\x02" +
		"\x02\x02\u0120\u011D\x03\x02\x02\x02\u0121\u0124\x03\x02\x02\x02\u0122" +
		"\u0120\x03\x02\x02\x02\u0122\u0123\x03\x02\x02\x02\u0123)\x03\x02\x02" +
		"\x02\u0124\u0122\x03\x02\x02\x02\u0125\u0127\x05,\x17\x02\u0126\u0128" +
		"\x05\x1C\x0F\x02\u0127\u0126\x03\x02\x02\x02\u0127\u0128\x03\x02\x02\x02" +
		"\u0128\u0138\x03\x02\x02\x02\u0129\u0138\x07/\x02\x02\u012A\u0138\x07" +
		"0\x02\x02\u012B\u012C\x07(\x02\x02\u012C\u0131\x07.\x02\x02\u012D\u012E" +
		"\x07\x0F\x02\x02\u012E\u012F\x05&\x14\x02\u012F\u0130\x07\x10\x02\x02" +
		"\u0130\u0132\x03\x02\x02\x02\u0131\u012D\x03\x02\x02\x02\u0131\u0132\x03" +
		"\x02\x02\x02\u0132\u0138\x03\x02\x02\x02\u0133\u0134\x07\f\x02\x02\u0134" +
		"\u0135\x05&\x14\x02\u0135\u0136\x07\r\x02\x02\u0136\u0138\x03\x02\x02" +
		"\x02\u0137\u0125\x03\x02\x02\x02\u0137\u0129\x03\x02\x02\x02\u0137\u012A" +
		"\x03\x02\x02\x02\u0137\u012B\x03\x02\x02\x02\u0137\u0133\x03\x02\x02\x02" +
		"\u0138+\x03\x02\x02\x02\u0139\u0142\x07.\x02\x02\u013A\u013B\x07)\x02" +
		"\x02\u013B\u0141\x07.\x02\x02\u013C\u013D\x07\x0F\x02\x02\u013D\u013E" +
		"\x05&\x14\x02\u013E\u013F\x07\x10\x02\x02\u013F\u0141\x03\x02\x02\x02" +
		"\u0140\u013A\x03\x02\x02\x02\u0140\u013C\x03\x02\x02\x02\u0141\u0144\x03" +
		"\x02\x02\x02\u0142\u0140\x03\x02\x02\x02\u0142\u0143\x03\x02\x02\x02\u0143" +
		"-\x03\x02\x02\x02\u0144\u0142\x03\x02\x02\x02\u0145\u0146\t\x05\x02\x02" +
		"\u0146/\x03\x02\x02\x02\u0147\u0148\t\x06\x02\x02\u01481\x03\x02\x02\x02" +
		"#8:ATYcny~\x86\x8D\x92\x98\xA5\xAB\xB1\xBD\xC8\xD4\xE2\xE9\xF3\xF6\xFF" +
		"\u0107\u0111\u0119\u0122\u0127\u0131\u0137\u0140\u0142";
	public static __ATN: ATN;
	public static get _ATN(): ATN {
		if (!MicroJavaParser.__ATN) {
			MicroJavaParser.__ATN = new ATNDeserializer().deserialize(Utils.toCharArray(MicroJavaParser._serializedATN));
		}

		return MicroJavaParser.__ATN;
	}

}

export class ProgramContext extends ParserRuleContext {
	public IDENT(): TerminalNode { return this.getToken(MicroJavaParser.IDENT, 0); }
	public EOF(): TerminalNode { return this.getToken(MicroJavaParser.EOF, 0); }
	public constDecl(): ConstDeclContext[];
	public constDecl(i: number): ConstDeclContext;
	public constDecl(i?: number): ConstDeclContext | ConstDeclContext[] {
		if (i === undefined) {
			return this.getRuleContexts(ConstDeclContext);
		} else {
			return this.getRuleContext(i, ConstDeclContext);
		}
	}
	public globalVarDecl(): GlobalVarDeclContext[];
	public globalVarDecl(i: number): GlobalVarDeclContext;
	public globalVarDecl(i?: number): GlobalVarDeclContext | GlobalVarDeclContext[] {
		if (i === undefined) {
			return this.getRuleContexts(GlobalVarDeclContext);
		} else {
			return this.getRuleContext(i, GlobalVarDeclContext);
		}
	}
	public classDecl(): ClassDeclContext[];
	public classDecl(i: number): ClassDeclContext;
	public classDecl(i?: number): ClassDeclContext | ClassDeclContext[] {
		if (i === undefined) {
			return this.getRuleContexts(ClassDeclContext);
		} else {
			return this.getRuleContext(i, ClassDeclContext);
		}
	}
	public singletonDecl(): SingletonDeclContext[];
	public singletonDecl(i: number): SingletonDeclContext;
	public singletonDecl(i?: number): SingletonDeclContext | SingletonDeclContext[] {
		if (i === undefined) {
			return this.getRuleContexts(SingletonDeclContext);
		} else {
			return this.getRuleContext(i, SingletonDeclContext);
		}
	}
	public methodDecl(): MethodDeclContext[];
	public methodDecl(i: number): MethodDeclContext;
	public methodDecl(i?: number): MethodDeclContext | MethodDeclContext[] {
		if (i === undefined) {
			return this.getRuleContexts(MethodDeclContext);
		} else {
			return this.getRuleContext(i, MethodDeclContext);
		}
	}
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_program; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterProgram) {
			listener.enterProgram(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitProgram) {
			listener.exitProgram(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitProgram) {
			return visitor.visitProgram(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class ConstDeclContext extends ParserRuleContext {
	public type(): TypeContext {
		return this.getRuleContext(0, TypeContext);
	}
	public IDENT(): TerminalNode { return this.getToken(MicroJavaParser.IDENT, 0); }
	public NUMBER(): TerminalNode | undefined { return this.tryGetToken(MicroJavaParser.NUMBER, 0); }
	public CHARCONST(): TerminalNode | undefined { return this.tryGetToken(MicroJavaParser.CHARCONST, 0); }
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_constDecl; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterConstDecl) {
			listener.enterConstDecl(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitConstDecl) {
			listener.exitConstDecl(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitConstDecl) {
			return visitor.visitConstDecl(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class GlobalVarDeclContext extends ParserRuleContext {
	public type(): TypeContext {
		return this.getRuleContext(0, TypeContext);
	}
	public IDENT(): TerminalNode[];
	public IDENT(i: number): TerminalNode;
	public IDENT(i?: number): TerminalNode | TerminalNode[] {
		if (i === undefined) {
			return this.getTokens(MicroJavaParser.IDENT);
		} else {
			return this.getToken(MicroJavaParser.IDENT, i);
		}
	}
	public expr(): ExprContext | undefined {
		return this.tryGetRuleContext(0, ExprContext);
	}
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_globalVarDecl; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterGlobalVarDecl) {
			listener.enterGlobalVarDecl(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitGlobalVarDecl) {
			listener.exitGlobalVarDecl(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitGlobalVarDecl) {
			return visitor.visitGlobalVarDecl(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class VarDeclContext extends ParserRuleContext {
	public type(): TypeContext {
		return this.getRuleContext(0, TypeContext);
	}
	public IDENT(): TerminalNode[];
	public IDENT(i: number): TerminalNode;
	public IDENT(i?: number): TerminalNode | TerminalNode[] {
		if (i === undefined) {
			return this.getTokens(MicroJavaParser.IDENT);
		} else {
			return this.getToken(MicroJavaParser.IDENT, i);
		}
	}
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_varDecl; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterVarDecl) {
			listener.enterVarDecl(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitVarDecl) {
			listener.exitVarDecl(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitVarDecl) {
			return visitor.visitVarDecl(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class ClassDeclContext extends ParserRuleContext {
	public IDENT(): TerminalNode { return this.getToken(MicroJavaParser.IDENT, 0); }
	public varDecl(): VarDeclContext[];
	public varDecl(i: number): VarDeclContext;
	public varDecl(i?: number): VarDeclContext | VarDeclContext[] {
		if (i === undefined) {
			return this.getRuleContexts(VarDeclContext);
		} else {
			return this.getRuleContext(i, VarDeclContext);
		}
	}
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_classDecl; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterClassDecl) {
			listener.enterClassDecl(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitClassDecl) {
			listener.exitClassDecl(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitClassDecl) {
			return visitor.visitClassDecl(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class SingletonDeclContext extends ParserRuleContext {
	public IDENT(): TerminalNode { return this.getToken(MicroJavaParser.IDENT, 0); }
	public varDecl(): VarDeclContext[];
	public varDecl(i: number): VarDeclContext;
	public varDecl(i?: number): VarDeclContext | VarDeclContext[] {
		if (i === undefined) {
			return this.getRuleContexts(VarDeclContext);
		} else {
			return this.getRuleContext(i, VarDeclContext);
		}
	}
	public singletonInitializers(): SingletonInitializersContext | undefined {
		return this.tryGetRuleContext(0, SingletonInitializersContext);
	}
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_singletonDecl; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterSingletonDecl) {
			listener.enterSingletonDecl(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitSingletonDecl) {
			listener.exitSingletonDecl(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitSingletonDecl) {
			return visitor.visitSingletonDecl(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class SingletonInitializersContext extends ParserRuleContext {
	public expr(): ExprContext[];
	public expr(i: number): ExprContext;
	public expr(i?: number): ExprContext | ExprContext[] {
		if (i === undefined) {
			return this.getRuleContexts(ExprContext);
		} else {
			return this.getRuleContext(i, ExprContext);
		}
	}
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_singletonInitializers; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterSingletonInitializers) {
			listener.enterSingletonInitializers(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitSingletonInitializers) {
			listener.exitSingletonInitializers(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitSingletonInitializers) {
			return visitor.visitSingletonInitializers(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class MethodDeclContext extends ParserRuleContext {
	public IDENT(): TerminalNode { return this.getToken(MicroJavaParser.IDENT, 0); }
	public block(): BlockContext {
		return this.getRuleContext(0, BlockContext);
	}
	public type(): TypeContext | undefined {
		return this.tryGetRuleContext(0, TypeContext);
	}
	public formPars(): FormParsContext | undefined {
		return this.tryGetRuleContext(0, FormParsContext);
	}
	public varDecl(): VarDeclContext[];
	public varDecl(i: number): VarDeclContext;
	public varDecl(i?: number): VarDeclContext | VarDeclContext[] {
		if (i === undefined) {
			return this.getRuleContexts(VarDeclContext);
		} else {
			return this.getRuleContext(i, VarDeclContext);
		}
	}
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_methodDecl; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterMethodDecl) {
			listener.enterMethodDecl(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitMethodDecl) {
			listener.exitMethodDecl(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitMethodDecl) {
			return visitor.visitMethodDecl(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class FormParsContext extends ParserRuleContext {
	public type(): TypeContext[];
	public type(i: number): TypeContext;
	public type(i?: number): TypeContext | TypeContext[] {
		if (i === undefined) {
			return this.getRuleContexts(TypeContext);
		} else {
			return this.getRuleContext(i, TypeContext);
		}
	}
	public IDENT(): TerminalNode[];
	public IDENT(i: number): TerminalNode;
	public IDENT(i?: number): TerminalNode | TerminalNode[] {
		if (i === undefined) {
			return this.getTokens(MicroJavaParser.IDENT);
		} else {
			return this.getToken(MicroJavaParser.IDENT, i);
		}
	}
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_formPars; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterFormPars) {
			listener.enterFormPars(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitFormPars) {
			listener.exitFormPars(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitFormPars) {
			return visitor.visitFormPars(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class TypeContext extends ParserRuleContext {
	public IDENT(): TerminalNode { return this.getToken(MicroJavaParser.IDENT, 0); }
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_type; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterType) {
			listener.enterType(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitType) {
			listener.exitType(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitType) {
			return visitor.visitType(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class BlockContext extends ParserRuleContext {
	public statement(): StatementContext[];
	public statement(i: number): StatementContext;
	public statement(i?: number): StatementContext | StatementContext[] {
		if (i === undefined) {
			return this.getRuleContexts(StatementContext);
		} else {
			return this.getRuleContext(i, StatementContext);
		}
	}
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_block; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterBlock) {
			listener.enterBlock(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitBlock) {
			listener.exitBlock(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitBlock) {
			return visitor.visitBlock(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class StatementContext extends ParserRuleContext {
	public designator(): DesignatorContext | undefined {
		return this.tryGetRuleContext(0, DesignatorContext);
	}
	public assignop(): AssignopContext | undefined {
		return this.tryGetRuleContext(0, AssignopContext);
	}
	public expr(): ExprContext | undefined {
		return this.tryGetRuleContext(0, ExprContext);
	}
	public actPars(): ActParsContext | undefined {
		return this.tryGetRuleContext(0, ActParsContext);
	}
	public condition(): ConditionContext | undefined {
		return this.tryGetRuleContext(0, ConditionContext);
	}
	public statement(): StatementContext[];
	public statement(i: number): StatementContext;
	public statement(i?: number): StatementContext | StatementContext[] {
		if (i === undefined) {
			return this.getRuleContexts(StatementContext);
		} else {
			return this.getRuleContext(i, StatementContext);
		}
	}
	public NUMBER(): TerminalNode | undefined { return this.tryGetToken(MicroJavaParser.NUMBER, 0); }
	public block(): BlockContext | undefined {
		return this.tryGetRuleContext(0, BlockContext);
	}
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_statement; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterStatement) {
			listener.enterStatement(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitStatement) {
			listener.exitStatement(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitStatement) {
			return visitor.visitStatement(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class AssignopContext extends ParserRuleContext {
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_assignop; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterAssignop) {
			listener.enterAssignop(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitAssignop) {
			listener.exitAssignop(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitAssignop) {
			return visitor.visitAssignop(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class ActParsContext extends ParserRuleContext {
	public expr(): ExprContext[];
	public expr(i: number): ExprContext;
	public expr(i?: number): ExprContext | ExprContext[] {
		if (i === undefined) {
			return this.getRuleContexts(ExprContext);
		} else {
			return this.getRuleContext(i, ExprContext);
		}
	}
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_actPars; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterActPars) {
			listener.enterActPars(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitActPars) {
			listener.exitActPars(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitActPars) {
			return visitor.visitActPars(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class ConditionContext extends ParserRuleContext {
	public condTerm(): CondTermContext[];
	public condTerm(i: number): CondTermContext;
	public condTerm(i?: number): CondTermContext | CondTermContext[] {
		if (i === undefined) {
			return this.getRuleContexts(CondTermContext);
		} else {
			return this.getRuleContext(i, CondTermContext);
		}
	}
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_condition; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterCondition) {
			listener.enterCondition(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitCondition) {
			listener.exitCondition(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitCondition) {
			return visitor.visitCondition(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class CondTermContext extends ParserRuleContext {
	public condFact(): CondFactContext[];
	public condFact(i: number): CondFactContext;
	public condFact(i?: number): CondFactContext | CondFactContext[] {
		if (i === undefined) {
			return this.getRuleContexts(CondFactContext);
		} else {
			return this.getRuleContext(i, CondFactContext);
		}
	}
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_condTerm; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterCondTerm) {
			listener.enterCondTerm(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitCondTerm) {
			listener.exitCondTerm(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitCondTerm) {
			return visitor.visitCondTerm(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class CondFactContext extends ParserRuleContext {
	public expr(): ExprContext[];
	public expr(i: number): ExprContext;
	public expr(i?: number): ExprContext | ExprContext[] {
		if (i === undefined) {
			return this.getRuleContexts(ExprContext);
		} else {
			return this.getRuleContext(i, ExprContext);
		}
	}
	public relop(): RelopContext {
		return this.getRuleContext(0, RelopContext);
	}
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_condFact; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterCondFact) {
			listener.enterCondFact(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitCondFact) {
			listener.exitCondFact(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitCondFact) {
			return visitor.visitCondFact(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class RelopContext extends ParserRuleContext {
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_relop; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterRelop) {
			listener.enterRelop(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitRelop) {
			listener.exitRelop(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitRelop) {
			return visitor.visitRelop(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class ExprContext extends ParserRuleContext {
	public term(): TermContext[];
	public term(i: number): TermContext;
	public term(i?: number): TermContext | TermContext[] {
		if (i === undefined) {
			return this.getRuleContexts(TermContext);
		} else {
			return this.getRuleContext(i, TermContext);
		}
	}
	public addop(): AddopContext[];
	public addop(i: number): AddopContext;
	public addop(i?: number): AddopContext | AddopContext[] {
		if (i === undefined) {
			return this.getRuleContexts(AddopContext);
		} else {
			return this.getRuleContext(i, AddopContext);
		}
	}
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_expr; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterExpr) {
			listener.enterExpr(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitExpr) {
			listener.exitExpr(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitExpr) {
			return visitor.visitExpr(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class TermContext extends ParserRuleContext {
	public factor(): FactorContext[];
	public factor(i: number): FactorContext;
	public factor(i?: number): FactorContext | FactorContext[] {
		if (i === undefined) {
			return this.getRuleContexts(FactorContext);
		} else {
			return this.getRuleContext(i, FactorContext);
		}
	}
	public mulop(): MulopContext[];
	public mulop(i: number): MulopContext;
	public mulop(i?: number): MulopContext | MulopContext[] {
		if (i === undefined) {
			return this.getRuleContexts(MulopContext);
		} else {
			return this.getRuleContext(i, MulopContext);
		}
	}
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_term; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterTerm) {
			listener.enterTerm(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitTerm) {
			listener.exitTerm(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitTerm) {
			return visitor.visitTerm(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class FactorContext extends ParserRuleContext {
	public designator(): DesignatorContext | undefined {
		return this.tryGetRuleContext(0, DesignatorContext);
	}
	public actPars(): ActParsContext | undefined {
		return this.tryGetRuleContext(0, ActParsContext);
	}
	public NUMBER(): TerminalNode | undefined { return this.tryGetToken(MicroJavaParser.NUMBER, 0); }
	public CHARCONST(): TerminalNode | undefined { return this.tryGetToken(MicroJavaParser.CHARCONST, 0); }
	public IDENT(): TerminalNode | undefined { return this.tryGetToken(MicroJavaParser.IDENT, 0); }
	public expr(): ExprContext | undefined {
		return this.tryGetRuleContext(0, ExprContext);
	}
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_factor; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterFactor) {
			listener.enterFactor(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitFactor) {
			listener.exitFactor(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitFactor) {
			return visitor.visitFactor(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class DesignatorContext extends ParserRuleContext {
	public IDENT(): TerminalNode[];
	public IDENT(i: number): TerminalNode;
	public IDENT(i?: number): TerminalNode | TerminalNode[] {
		if (i === undefined) {
			return this.getTokens(MicroJavaParser.IDENT);
		} else {
			return this.getToken(MicroJavaParser.IDENT, i);
		}
	}
	public expr(): ExprContext[];
	public expr(i: number): ExprContext;
	public expr(i?: number): ExprContext | ExprContext[] {
		if (i === undefined) {
			return this.getRuleContexts(ExprContext);
		} else {
			return this.getRuleContext(i, ExprContext);
		}
	}
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_designator; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterDesignator) {
			listener.enterDesignator(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitDesignator) {
			listener.exitDesignator(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitDesignator) {
			return visitor.visitDesignator(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class AddopContext extends ParserRuleContext {
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_addop; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterAddop) {
			listener.enterAddop(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitAddop) {
			listener.exitAddop(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitAddop) {
			return visitor.visitAddop(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


export class MulopContext extends ParserRuleContext {
	constructor(parent: ParserRuleContext | undefined, invokingState: number) {
		super(parent, invokingState);
	}
	// @Override
	public get ruleIndex(): number { return MicroJavaParser.RULE_mulop; }
	// @Override
	public enterRule(listener: MicroJavaListener): void {
		if (listener.enterMulop) {
			listener.enterMulop(this);
		}
	}
	// @Override
	public exitRule(listener: MicroJavaListener): void {
		if (listener.exitMulop) {
			listener.exitMulop(this);
		}
	}
	// @Override
	public accept<Result>(visitor: MicroJavaVisitor<Result>): Result {
		if (visitor.visitMulop) {
			return visitor.visitMulop(this);
		} else {
			return visitor.visitChildren(this);
		}
	}
}


