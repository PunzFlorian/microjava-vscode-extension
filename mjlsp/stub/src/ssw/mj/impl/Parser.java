package ssw.mj.impl;

import ssw.mj.Errors;
import ssw.mj.scanner.Token;

/**
 * Test parser that hangs, crashes or prints on demand, standing in for a student's
 * broken one: source containing {@code hang} spins forever, {@code crash} throws an
 * NPE one rule deep, {@code shout} prints to System.out; anything else reports one
 * error and returns; source starting with {@code explode} throws from the constructor,
 * where a handout parser builds Tab and Code. Shaped like the handout skeleton (t, la, sym, scan, check,
 * error, recoverDecl) because TracingClassLoader injects into exactly those names.
 */
public final class Parser {

    private static final String HANG = "hang";

    private static final String CRASH = "crash";

    private static final String SHOUT = "shout";

    private static final String EXPLODE = "explode";

    /** Volatile so the busy spin can't be optimised away; Thread.interrupt() does nothing to it. */
    public static volatile long spins;

    private Token t;
    private Token la;
    private Token.Kind sym;

    public final Scanner scanner;
    public final Tab tab;

    /** Read ahead in the constructor so it can see the source; {@link #parse} starts from it. */
    private final Token first;

    public Parser(Scanner scanner) {
        this.scanner = scanner;
        this.first = scanner.next();
        if (EXPLODE.equals(first.val)) {
            throw new IllegalStateException("the constructor gave up");
        }
        this.tab = new Tab(this);
    }

    private void scan() {
        t = la;
        la = scanner.next();
        sym = la.kind;
    }

    private void check(Token.Kind expected) {
        if (sym == expected) {
            scan();
        } else {
            error(Errors.Message.TOKEN_EXPECTED, expected);
        }
    }

    public void error(Errors.Message msg, Object... msgParams) {
        scanner.errors.error(la.line, la.col, msg, msgParams);
    }

    /** Never called, and present because the tracing loader instruments it. */
    private void recoverDecl() {
        while (sym != Token.Kind.eof) {
            scan();
        }
    }

    public void parse() {
        la = first;
        sym = la.kind;
        Program();
        check(Token.Kind.eof);
    }

    /** Upper case: the tracing loader only traces methods starting with a capital. */
    private void Program() {
        boolean hang = false;
        while (sym != Token.Kind.eof) {
            if (HANG.equals(la.val)) {
                hang = true;
            }
            if (CRASH.equals(la.val)) {
                Statement();
            }
            if (SHOUT.equals(la.val)) {
                System.out.println("debug: saw " + la.val);
            }
            scan();
        }
        if (hang) {
            spin();
        }
        // One error, so a caller can tell the compiler tier answered.
        error(Errors.Message.MAIN_NOT_FOUND);
    }

    /**
     * Throws one rule deep (so "the rule it died in" is meaningful), after scanning a
     * token, via a real null dereference so the test checks javassist keeps line numbers.
     */
    private void Statement() {
        scan();
        Token broken = null;
        sym = broken.kind;
    }

    /** Does not return. */
    private void spin() {
        long n = 0;
        while (true) {
            n++;
            spins = n;
        }
    }
}
