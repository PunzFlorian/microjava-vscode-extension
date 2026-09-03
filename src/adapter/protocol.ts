/**
 * The wire contract between the extension and the `mjlsp` Java adapter.
 *
 * Deliberately transport-agnostic: no `vscode` import, and no LSP vocabulary.
 * Positions are `{ line, col }` as the MicroJava compiler reports them
 * (1-based, and `col` counts characters), never LSP `Range`s; sources are
 * plain paths, never URIs. Translating to LSP is the language server's job, so
 * that a stdio server, and later an MCP skin, can sit on the same core.
 *
 * The Java mirror of this file is mjlsp/PROTOCOL.md.
 */

/** Bumped whenever the wire format changes incompatibly. */
export const PROTOCOL_VERSION = 1;

/** Requests the adapter answers. */
export const AdapterMethod = {
    probe: 'mj/probe',
    analyze: 'mj/analyze',
    shutdown: 'mj/shutdown',
} as const;

/** Notifications the adapter sends, unprompted. */
export const AdapterNotification = {
    log: 'mj/log',
    status: 'mj/status',
} as const;

export interface LogNotification {
    level: 'info' | 'warn' | 'error';
    message: string;
}

export interface StatusNotification {
    state: string;
    detail?: string;
}

/**
 * How the configured compiler is laid out.
 *
 * `unset` means no `--compiler` was passed; `unreadable` means the path is a
 * file that is not a readable jar.
 */
export type CompilerKind = 'jar' | 'directory' | 'missing' | 'unset' | 'unreadable';

export interface ProbeResult {
    adapter: { version: string; protocol: number };
    java: { version: string; vendor: string };
    compiler: { path: string | null; kind: CompilerKind; present: boolean };
    /** Fully qualified class name -> present in the compiler. */
    classes: Record<string, boolean>;
    /** `javassist`, `gson` -> present on the compiler's classpath. */
    libraries: Record<string, boolean>;
    /**
     * Null until the adapter can load and run a parse.
     *
     * Both checks are needed and they fail differently: a renamed `t`/`la`
     * field makes the parser fail to load at all, while a lower-case rule
     * method loads cleanly and produces an empty trace - silently.
     */
    tracing: { parserLoads: boolean | null; traceNonEmpty: boolean | null };
    warnings: string[];
}

export interface AnalyzeParams {
    /** Path of the file being analysed, for the compiler's own messages. */
    path: string;
    /** The current buffer contents - not read from disk. */
    source: string;
}

/** Whether an adapter speaks a wire format this client understands. */
export function isProtocolCompatible(probe: ProbeResult): boolean {
    return probe.adapter.protocol === PROTOCOL_VERSION;
}

/**
 * The classes without which nothing can be analysed, whatever the milestone.
 * `Probe` warns about each one it cannot find; this is the client-side view.
 */
export function missingEssentials(probe: ProbeResult): string[] {
    const essential = [
        'ssw.mj.TracingClassLoader',
        'ssw.mj.Recorder',
        'ssw.mj.Errors',
        'ssw.mj.impl.Parser',
        'ssw.mj.impl.Scanner',
    ];
    return essential.filter((name) => probe.classes[name] !== true);
}
