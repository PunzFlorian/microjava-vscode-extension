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

export type Tier = 'antlr' | 'compiler';

export interface TierState {
    tier: Tier;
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
}
