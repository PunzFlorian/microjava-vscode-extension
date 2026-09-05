package ssw.mj.impl;

import ssw.mj.Errors;
import ssw.mj.scanner.Token;

/**
 * A parser that hangs on demand, standing in for a student's broken one.
 *
 * The reference parser cannot be made to loop, so every claim the adapter
 * makes about a non-terminating parse - that {@code mj/shutdown} still
 * answers, that the supervisor's hard kill lands, that a killed process is
 * replaced - was until now tested at the mechanism level or against a
 * stand-in. This class is the real thing: it is loaded by the real
 * {@code TracingClassLoader}, instrumented by the real javassist pass, and
 * driven through the real {@link Scanner}, so a hang here is a hang in a JVM
 * the supervisor has to kill from outside.
 *
 * <p>It is deliberately shaped like the handout's skeleton rather than
 * minimally: {@code t}, {@code la} and {@code sym}, a {@code scan}, a
 * {@code check}, an {@code error}, a {@code recoverDecl} and one upper-case
 * rule method. {@code TracingClassLoader} injects into exactly those names -
 * {@code t} and {@code la} by reading them directly - so a stub missing one
 * fails to load rather than failing to hang, which would test the wrong
 * thing.
 *
 * <p><b>Which way it goes is chosen by the source.</b> A program containing
 * the identifier {@code hang} spins forever; anything else parses to
 * {@code eof}, reports one error and returns. One jar therefore covers both
 * the hang and the it-still-works case, and a test picks between them by
 * changing the text it sends rather than by swapping compilers.
 */
public final class Parser {

    /** The identifier that turns a parse into a non-terminating one. */
    private static final String HANG = "hang";

    /**
     * Kept in a volatile static so the spin cannot be optimised away.
     *
     * An empty {@code while (true) {}} is free for the JIT to turn into a
     * back-edge with no body, which is still infinite - but a loop that
     * publishes to a volatile is unambiguously a busy loop, and busy is the
     * point: {@code Thread.interrupt()} does nothing to it, which is exactly
     * why the adapter cannot abort a student's parse from the inside.
     */
    public static volatile long spins;

    private Token t;
    private Token la;
    private Token.Kind sym;

    public final Scanner scanner;
    public final Tab tab;

    public Parser(Scanner scanner) {
        this.scanner = scanner;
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
        scan();
        Program();
        check(Token.Kind.eof);
    }

    /**
     * Upper case on purpose: the tracing loader treats a method whose name
     * starts with a capital as a grammar rule, so this is what puts entries in
     * the trace. A stub with only lower-case methods loads and traces nothing.
     */
    private void Program() {
        boolean hang = false;
        while (sym != Token.Kind.eof) {
            if (HANG.equals(la.val)) {
                hang = true;
            }
            scan();
        }
        if (hang) {
            spin();
        }
        // One error on the terminating path, so a caller can tell this
        // compiler answered from the compiler tier rather than fell back.
        error(Errors.Message.MAIN_NOT_FOUND);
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
