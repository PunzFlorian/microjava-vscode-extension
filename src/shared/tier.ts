// Client/server vocabulary for which tier is answering; shared by both halves,
// so no `vscode` or LSP imports. See docs/ARCHITECTURE.md "Two tiers & the hard rule".
import { AnalyzeResult, GeneratedCode, ScanResult } from '../adapter/protocol';

/** Server -> client: the tier changed. */
export const TIER_NOTIFICATION = 'microjava/tier';

/** Client -> server: the compiler setting or the workspace changed. */
export const COMPILER_PATH_NOTIFICATION = 'microjava/compilerPath';

/**
 * Client -> server: same path, rebuilt contents. Answered by dropping the class
 * loader and re-probing, not by reconfiguring as for COMPILER_PATH_NOTIFICATION.
 */
export const COMPILER_CHANGED_NOTIFICATION = 'microjava/compilerChanged';

/** Client -> server: the student's own token stream for one open document, for the token view. */
export const TOKENS_REQUEST = 'microjava/tokens';

export interface TokensParams {
    uri: string;
}

export type TokensResponse =
    /** `version` is the document version scanned; the view drops an answer for an older one. */
    | { version: number; scan: ScanResult }
    /** Why there are no tokens, in words the view can show as is. */
    | { unavailable: string };

/** Client -> server: the student's own parser calls for one open document, for the derivation tree. */
export const DERIVATION_REQUEST = 'microjava/derivation';

export interface DerivationParams {
    uri: string;
}

export type DerivationResponse =
    /** The last analysis, which may be of an older version: the view keeps it until the next lands. */
    | { version: number; analysis: Pick<AnalyzeResult, 'trace' | 'errors' | 'tokens' | 'crash' | 'panicked'> }
    /** An analysis is coming; {@link ANALYSED_NOTIFICATION} says when. */
    | { pending: true }
    /** Why there is no tree, in words the view can show as is. */
    | { unavailable: string };

/** Client -> server: the code the student's own compiler generated for one open document. */
export const BYTECODE_REQUEST = 'microjava/bytecode';

export interface BytecodeParams {
    uri: string;
}

/** A method's code starts at `adr`; `at` is its name in the source (0-based), null while the source has moved on. */
export interface BytecodeMethod {
    name: string;
    adr: number;
    at: { line: number; character: number } | null;
}

export type BytecodeResponse =
    /** The last analysis, which may be of an older version, like {@link DerivationResponse}. */
    | { version: number; errorCount: number; code: GeneratedCode; methods: BytecodeMethod[] }
    /** An analysis is coming; {@link ANALYSED_NOTIFICATION} says when. */
    | { pending: true }
    /** Why there is no code, in words the view can show as is. */
    | { unavailable: string };

/** Server -> client: an analysis of `uri` landed (or failed); the derivation tree and bytecode view re-ask. */
export const ANALYSED_NOTIFICATION = 'microjava/analysed';

export interface AnalysedNotification {
    uri: string;
}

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
