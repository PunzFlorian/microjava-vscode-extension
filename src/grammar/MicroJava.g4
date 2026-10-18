grammar MicroJava;

// Lexer rules
IDENT : [a-zA-Z_] [a-zA-Z_0-9]*;
NUMBER : [0-9]+;
CHARCONST
    : '\'' ( ESC_SEQ | ~['\\\r\n] ) '\''
    ;

fragment ESC_SEQ
    : '\\' [btnr0'"\\]
    ;



// Skip whitespaces
WS : [ \t\r\n]+ -> skip;

// Comments are lexical, so the EBNF has no production for them. The reference
// Scanner skips /* */ via skipComment(); // is not supported by this MicroJava
// variant and must stay a syntax error.
//
// Block comments nest: the reference compiler reports EOF_IN_COMMENT for
// `/* /* */`, so an inner /* opens a second comment instead of being ordinary
// comment text. Hence the recursive reference: with a plain `.*?`, the valid
// `/* out /* in */ tail */` ends at the first */ and leaks `tail * /` into the
// token stream as false syntax errors.
//
// The recursion does not reproduce EOF_IN_COMMENT for an unclosed inner /*,
// which this tier accepts. That direction is harmless - it only under-reports
// code the compiler rejects anyway - and it is covered by a test.
BLOCK_COMMENT : '/*' ( BLOCK_COMMENT | . )*? '*/' -> skip;

program
    : 'program' IDENT (constDecl | globalVarDecl | classDecl | singletonDecl)* '{' methodDecl* '}' EOF
    ;

constDecl
    : 'final' type IDENT '=' (NUMBER | CHARCONST) ';'
    ;

globalVarDecl
    : type IDENT (',' IDENT)* ('=' expr)? ';'
    ;

varDecl
    : type IDENT (',' IDENT)* ';'
    ;

classDecl
    : 'class' IDENT '{' varDecl* '}'
    ;

singletonDecl
    : 'singleton' IDENT '{' varDecl* '}' singletonInitializers?
    ;

singletonInitializers
    : '(' expr (',' expr)* ')'
    ;

methodDecl
    : (type | 'void') IDENT '(' formPars? ')' varDecl* block
    ;

formPars
    : type IDENT (',' type IDENT)*
    ;

type
    : IDENT ('[' ']')?
    ;

block
    : '{' statement* '}'
    ;

statement
    : designator (assignop expr | actPars | '++' | '--') ';'
    | 'if' '(' condition ')' statement ('else' statement)?
    | 'while' '(' condition ')' statement
    | 'break' ';'
    | 'return' expr? ';'
    | 'read' '(' designator ')' ';'
    | 'print' '(' expr (',' NUMBER)? ')' ';'
    | block
    | ';'
    ;

assignop
    : '=' | '+=' | '-=' | '*=' | '/=' | '%='
    ;

actPars
    : '(' (expr (',' expr)*)? ')'
    ;

condition
    : condTerm ('||' condTerm)*
    ;

condTerm
    : condFact ('&&' condFact)*
    ;

condFact
    : expr relop expr
    ;

relop
    : '==' | '!=' | '>' | '>=' | '<' | '<='
    ;

expr
    : ('-')? term (addop term)*
    ;

term
    : factor (mulop factor)*
    ;

factor
    : designator actPars?
    | NUMBER
    | CHARCONST
    | 'new' IDENT ('[' expr ']')?
    | '(' expr ')'
    ;

designator
    : IDENT ('.' IDENT | '[' expr ']')*
    ;

addop
    : '+' | '-'
    ;

mulop
    : '*' | '/' | '%'
    ;
