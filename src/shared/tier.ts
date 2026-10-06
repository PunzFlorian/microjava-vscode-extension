// Client/server vocabulary for which tier is answering; shared by both halves,
// so no `vscode` or LSP imports. See docs/ARCHITECTURE.md "Two tiers & the hard rule".

/** Server -> client: the tier changed. */
export const TIER_NOTIFICATION = 'microjava/tier';

/** Client -> server: the compiler setting or the workspace changed. */
export const COMPILER_PATH_NOTIFICATION = 'microjava/compilerPath';

/**
 * Client -> server: same path, rebuilt contents. Answered by dropping the class
 * loader and re-probing, not by reconfiguring as for COMPILER_PATH_NOTIFICATION.
 */
export const COMPILER_CHANGED_NOTIFICATION = 'microjava/compilerChanged';

export type Tier = 'antlr' | 'compiler';

/**
 * The course milestone the configured compiler has reached; `nothing` is a
 * configured compiler with none of the four classes started.
 * See docs/ARCHITECTURE.md "Milestone detection".
 */
export type Milestone = 'nothing' | 'scanner' | 'parser' | 'tab' | 'code';

export interface TierState {
    tier: Tier;
    /** Milestone row, or null when there is no compiler to ask. */
    milestone?: Milestone | null;
    /** `ssw.mj.impl` classes missing from the student's build and supplied by the reference jar. */
    backfilled?: string[];
    /** Student classes above the row that are still handout stubs (they shadow the reference, so not backfilled). */
    unfinished?: string[];
    /** False when the parser stops at the first syntax error; absent when unknown or below `parser`. */
    recovers?: boolean;
    /** A rebuild was noticed and is being re-probed; shown as a spinner so the student sees it was picked up. */
    reloading?: boolean;
    /** Why this tier, in one line, for the status-bar tooltip. */
    detail: string;
}

/** Where the client resolved the compiler; `searched` lets the server explain an absence. */
export interface CompilerPathNotification {
    compilerPath: string | null;
    searched?: string[];
}

/** The paths the server needs, sent as `initializationOptions`. */
export interface AdapterInitOptions extends CompilerPathNotification {
    /** `mjlsp.jar`, which ships inside the extension. */
    adapterJar: string | null;
    /** `microjava.javaPath` or plain `java`; fixed for the server's lifetime (changing it restarts the server). */
    javaPath?: string;
}
