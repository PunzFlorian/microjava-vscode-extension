/**
 * What the client and the server say to each other about which tier is talking.
 *
 * Free of `vscode` and of LSP types on purpose, because both halves import it:
 * the server decides the tier, the client renders it in the status bar.
 *
 * There are two tiers and the split is *structure versus resolution*, not
 * "syntax versus semantics":
 *
 * - The **ANTLR tier** answers what is visible in a parse tree - the outline,
 *   and flat completion. It must survive a half-written file and the absence of
 *   any compiler, so it is never gated.
 * - The **compiler tier** answers what a name *means*. It is the authority on
 *   correctness, because it is the compiler the student's work is graded by.
 *
 * The hard rule is scoped: **the ANTLR tier emits no diagnostics while a
 * compiler is available.** Unscoped it would strip the only feedback a student
 * with no compiler configured gets, which is a worse failure than the one it
 * prevents. Which one is answering is therefore something the user has to be
 * able to see, hence this file.
 */

/** Server -> client: the tier changed. */
export const TIER_NOTIFICATION = 'microjava/tier';

/** Client -> server: the compiler setting or the workspace changed. */
export const COMPILER_PATH_NOTIFICATION = 'microjava/compilerPath';

/**
 * Client -> server: the compiler at the configured path was rebuilt.
 *
 * Deliberately not the same notification as the one above. That one says
 * *where* the compiler is and is answered by throwing the old one away; this
 * one says the path is unchanged and its **contents** are not, which is the
 * ordinary case in this course - a student writes `Tab`, rebuilds in IntelliJ,
 * and the same `target/classes` is now a milestone further on. Answering it
 * needs the class loader dropped and the row re-probed, not a reconfiguration.
 */
export const COMPILER_CHANGED_NOTIFICATION = 'microjava/compilerChanged';

export type Tier = 'antlr' | 'compiler';

/**
 * How far the configured compiler has been built, as the course builds it.
 *
 * The rows are the course's own milestones, and they are ordered: each one is
 * everything the one before it can do, plus one more class. `nothing` is not
 * "no compiler configured" - it is a configured compiler with none of the four
 * classes in it, which is what a student's `target/classes` looks like in
 * week one.
 *
 * [revised 2026-10-03] The row is the lower of two ladders: which of
 * `ssw.mj.impl.{Scanner,Parser,Tab,Code}` are in the student's *own* build
 * output, and which of them have been *started* - the course handout ships all
 * four as compilable stubs, so presence alone puts a week-one student at
 * `code`. See `capabilities.ts`, whose header also keeps the 2026-09-08
 * measurement that ruled behaviour out for compilers with classes *missing*.
 */
export type Milestone = 'nothing' | 'scanner' | 'parser' | 'tab' | 'code';

export interface TierState {
    tier: Tier;
    /**
     * Which milestone row the configured compiler is at, or null when there is
     * no compiler to ask.
     *
     * Carried alongside the tier because the two answer different questions
     * and the status bar shows both: the tier says *who* is talking, the row
     * says *how much* of the editor that voice can support.
     */
    milestone?: Milestone | null;
    /**
     * Set when the compiler's own `ssw.mj.impl` classes are being backfilled
     * by the reference jar behind them, naming what is missing.
     *
     * The one situation the row cannot express on its own: the student is at
     * `parser`, and every semantic error they see came from a `Tab` they did
     * not write. Measured - the analysis is byte-identical to a reference-only
     * run - so it has to be said out loud rather than inferred.
     */
    backfilled?: string[];
    /**
     * The student's classes above the row that are there but do nothing yet -
     * the handout's stubs. Not backfilled: the stub is first on the classpath
     * and shadows the reference. Named so the student knows which file to
     * fill in next.
     */
    unfinished?: string[];
    /**
     * False when the parser stops at the first syntax error, so a student
     * who sees one error does not conclude there is only one. Absent when
     * unknown or below the `parser` row.
     */
    recovers?: boolean;
    /**
     * A rebuild was noticed and the compiler is being looked at again.
     *
     * The visible half of recompile detection. Everything else about a reload
     * is invisible when it changes nothing - the row is the same, the detail is
     * the same - and a student who cannot see that their rebuild was picked up
     * has no way to tell "the extension is using my new `Tab`" from "the
     * extension never noticed". Rendered as a spinner rather than a message,
     * because it is over in about the time a probe takes.
     */
    reloading?: boolean;
    /**
     * Why this tier, in one line, for the status-bar tooltip.
     *
     * On the ANTLR tier this is the interesting half: "no compiler configured"
     * and "the compiler timed out" are the same tier and very different
     * situations.
     */
    detail: string;
}

/**
 * Where the compiler is, as the client resolved it.
 *
 * Resolution stays on the client because the setting and the workspace folders
 * are its to read (`compilerJarCandidates`). `searched` is carried so the
 * server can explain the absence rather than just reporting it.
 */
export interface CompilerPathNotification {
    compilerPath: string | null;
    searched?: string[];
}

/** The paths the server needs, sent as `initializationOptions`. */
export interface AdapterInitOptions extends CompilerPathNotification {
    /** `mjlsp.jar`, which ships inside the extension. */
    adapterJar: string | null;
    /**
     * The `java` the adapter's JVM is started with - `microjava.javaPath`, or
     * plain `java` for whatever `PATH` finds. Fixed for the server's lifetime:
     * changing the setting restarts the server.
     */
    javaPath?: string;
}
