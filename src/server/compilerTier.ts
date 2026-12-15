// Decides which tier answers a diagnostics pull, and when the compiler runs.
// See docs/ARCHITECTURE.md "Two tiers & the hard rule".
import { capabilitiesOf, milestoneLabel, supports } from '../adapter/capabilities';
import { AnalyzeResult, primaryOf, ProbeResult, ScanResult } from '../adapter/protocol';
import { Milestone, Tier, TierState } from '../shared/tier';

/** Cancellable delayed work, so tests can drive the clock. */
export interface Cancellable {
    cancel(): void;
}

export type Scheduler = (run: () => void, delayMs: number) => Cancellable;

const setTimeoutScheduler: Scheduler = (run, delayMs) => {
    const timer = setTimeout(run, delayMs);
    return { cancel: () => clearTimeout(timer) };
};

/** A document, as much of one as this needs. */
export interface TierDocument {
    uri: string;
    version: number;
    /** The path the compiler should name in its messages. */
    path: string;
    source: string;
}

type DiagnosticsAnswer =
    /** The compiler analysed this exact version. */
    | { kind: 'fresh'; result: AnalyzeResult; resultId: string }
    /** An analysis is coming; hold whatever is on screen until it does. */
    | { kind: 'pending' }
    /** No compiler is available, so the ANTLR tier answers. */
    | { kind: 'antlr' }
    /** Below `parser`: the student's scanner scanned this exact version; ANTLR keeps the syntax errors. */
    | { kind: 'lexical'; result: ScanResult; resultId: string };

type ScanAnswer =
    | { kind: 'tokens'; result: ScanResult }
    /** Nothing to scan with; `why` is the status-bar detail, which already says it in the student's terms. */
    | { kind: 'unavailable'; why: string };

type LastAnalysisAnswer =
    | { kind: 'fresh'; version: number; result: AnalyzeResult }
    | { kind: 'pending' }
    | { kind: 'unavailable'; why: string };

interface CompilerTierDeps {
    /** Path passed per call: the supervisor keys processes by it, and only this class knows which is current. */
    probe(compilerPath: string): Promise<ProbeResult>;
    /** `wanted` turns false once a newer version or a compiler change supersedes the request. */
    analyze(
        compilerPath: string,
        request: { path: string; source: string },
        wanted: () => boolean,
    ): Promise<AnalyzeResult>;
    scan(
        compilerPath: string,
        request: { path: string; source: string; limit?: number },
        wanted: () => boolean,
    ): Promise<ScanResult>;
    /** Drops the compiler's class loader. Rejecting is survivable: the process is replaced, with a fresh loader. */
    recycle?(compilerPath: string): Promise<void>;
    /** Resets the supervisor's restart budget, so a rebuilt compiler that kept failing is started again. */
    clearFailures?(compilerPath: string): void;
    /** Fresh diagnostics exist for this document; ask the client to re-pull (pull diagnostics cannot push). */
    onReady(uri: string): void;
    /**
     * Every document's answer may have changed; re-pull all. Needed when a probe rules the
     * compiler out after the path-change refresh, or the client keeps its empty answer forever.
     */
    onInvalidated(): void;
    onTier(state: TierState): void;
    debounceMs?: number;
    /** Coalesces the many `.class` writes of one rebuild (not keystrokes, unlike {@link debounceMs}). */
    reloadDebounceMs?: number;
    scheduler?: Scheduler;
}

/** Failures the supervisor retries within its restart budget, so asking again is bounded. */
const RETRIED = ['AdapterTimeoutError', 'AdapterExitError', 'AdapterDesyncError'];

/** ~300 ms: long enough to skip a burst of keystrokes, short enough to feel live. */
const DEFAULT_DEBOUNCE_MS = 300;

// Probing mid-build reads a half-old, half-new directory. Long builds that outrun
// this fire a second reload, which is fine: the newest one decides (`generation`).
const DEFAULT_RELOAD_DEBOUNCE_MS = 500;

interface Pending {
    version: number;
    timer: Cancellable | undefined;
}

export class CompilerTier {
    private readonly deps: Required<Pick<CompilerTierDeps, 'debounceMs' | 'reloadDebounceMs' | 'scheduler'>> &
        CompilerTierDeps;
    private compilerPath: string | null = null;
    private searched: readonly string[] = [];
    /** Whether {@link setCompiler} ran; otherwise "no compiler" at startup is a no-op and `searched` never shows. */
    private configured = false;
    /** Why the compiler cannot do the job (probe or supervisor gave up). Cleared by a config change or a rebuild. */
    private ruledOut: string | undefined;
    /**
     * Whether the student's scanner can be asked for tokens. Survives the "below `parser`"
     * rule-out (that is the token view's whole point), not a broken classpath or a JVM given up on.
     */
    private scannable = false;
    /** Null while unprobed (distinct from `'nothing'`); kept outside {@link state} so it survives a failed analysis. */
    private milestone: Milestone | null = null;
    private backfilled: readonly string[] = [];
    private unfinished: readonly string[] = [];
    private recovers: boolean | undefined;
    private state: TierState = { tier: 'antlr', detail: 'no compiler configured', milestone: null };
    private readonly fresh = new Map<string, { version: number; result: AnalyzeResult }>();
    /** Below `parser`, the scans diagnostics come from instead of {@link fresh}. */
    private readonly scanned = new Map<string, { version: number; result: ScanResult }>();
    /** Survives later analyses that crash or panic; completion's scopes come from here. */
    private readonly lastGood = new Map<string, AnalyzeResult>();
    private readonly pending = new Map<string, Pending>();
    private reloadTimer: Cancellable | undefined;
    private reloading = false;
    /** From a compiler change or reload until its probe answers; nothing is analysed on an unknown row (#55). */
    private probing = false;
    /**
     * Bumped by every compiler change and every reload, so only the newest probe decides.
     * The path alone cannot tell two reloads of the same compiler apart.
     */
    private generation = 0;
    private disposed = false;

    constructor(deps: CompilerTierDeps) {
        this.deps = {
            debounceMs: DEFAULT_DEBOUNCE_MS,
            reloadDebounceMs: DEFAULT_RELOAD_DEBOUNCE_MS,
            scheduler: setTimeoutScheduler,
            ...deps,
        };
    }

    get tier(): Tier {
        return this.state.tier;
    }

    get tierState(): TierState {
        return { ...this.state };
    }

    /** The row the configured compiler is at, or null while unprobed. */
    get row(): Milestone | null {
        return this.milestone;
    }

    /**
     * The last analysis of this document. Never schedules one (nobody would re-ask for the
     * result) and is not version-checked: a few characters off beats no answer while typing.
     */
    analysisFor(uri: string): AnalyzeResult | null {
        return this.fresh.get(uri)?.result ?? null;
    }

    /**
     * The newest analysis with a whole symbol table: not crashed, not panicked. Version-blind on
     * purpose - completion matches it to the buffer by name, never by offset.
     */
    goodAnalysisFor(uri: string): AnalyzeResult | null {
        return this.lastGood.get(uri) ?? null;
    }

    /** Which version `analysisFor` answers from; rename needs it, its edits are offsets into that text. */
    analysedVersion(uri: string): number | undefined {
        return this.fresh.get(uri)?.version;
    }

    /**
     * The last analysis, for the derivation tree. Like {@link analysisFor} never schedules one
     * (the diagnostics pull does) and is not version-checked: the view keeps the last tree.
     */
    derivation(uri: string): LastAnalysisAnswer {
        return this.lastAnalysis(
            uri,
            'derivationTree',
            "The derivation tree shows your own Parser's calls, so it appears once your Parser parses.",
        );
    }

    /** The last analysis, for the bytecode view; as {@link derivation}. */
    bytecode(uri: string): LastAnalysisAnswer {
        return this.lastAnalysis(
            uri,
            'bytecode',
            'The bytecode view shows the code your own Code class generates, so it appears at + Code.',
        );
    }

    private lastAnalysis(uri: string, feature: 'derivationTree' | 'bytecode', belowRow: string): LastAnalysisAnswer {
        if (this.disposed || !this.compilerPath) {
            return { kind: 'unavailable', why: this.state.detail };
        }
        if (this.milestone !== null && !supports(this.milestone, feature)) {
            return { kind: 'unavailable', why: `${belowRow} Now: ${this.state.detail}` };
        }
        if (this.ruledOut) {
            return { kind: 'unavailable', why: this.ruledOut };
        }
        const cached = this.fresh.get(uri);
        return cached ? { kind: 'fresh', ...cached } : { kind: 'pending' };
    }

    /** Points the tier at a compiler, or at none, dropping everything the previous one analysed. */
    setCompiler(compilerPath: string | null, searched: readonly string[] = []): void {
        // `searched` is compared too: it changes the status-bar text even when the answer is "none" both times.
        if (this.configured && compilerPath === this.compilerPath && sameList(searched, this.searched)) {
            return;
        }
        this.configured = true;
        this.generation++;
        this.compilerPath = compilerPath;
        this.searched = searched;
        this.ruledOut = undefined;
        this.scannable = false;
        this.milestone = null;
        this.backfilled = [];
        this.unfinished = [];
        this.recovers = undefined;
        this.probing = compilerPath !== null;
        this.cancelReload();
        this.clearWork();

        if (!compilerPath) {
            this.publish('antlr', this.noCompilerDetail());
            return;
        }
        // Optimistic: the ANTLR tier must not emit diagnostics while we find out.
        this.publish('compiler', `checking ${primaryOf(compilerPath)}`);
        void this.checkCompiler(compilerPath);
    }

    /** Same path, rebuilt contents: debounced recycle, re-probe and re-analysis. No-op without a compiler. */
    compilerRebuilt(): void {
        if (this.disposed || !this.compilerPath) {
            return;
        }
        this.reloadTimer?.cancel();
        this.reloadTimer = this.deps.scheduler(() => {
            this.reloadTimer = undefined;
            void this.reload();
        }, this.deps.reloadDebounceMs);
    }

    /**
     * What to answer a diagnostics pull with, scheduling the analysis if this
     * version has not been analysed yet.
     */
    requestDiagnostics(document: TierDocument): DiagnosticsAnswer {
        // Ruled out but scannable is the `scanner` row: nothing can analyse, the student's scanner can still lex.
        if (this.disposed || !this.compilerPath || (this.ruledOut && !this.scannable)) {
            return { kind: 'antlr' };
        }
        if (this.probing) {
            return { kind: 'pending' }; // checkCompiler re-pulls once the row is known
        }

        const resultId = resultIdOf(document.version);
        if (this.ruledOut) {
            const scanned = this.scanned.get(document.uri);
            if (scanned && scanned.version === document.version) {
                return { kind: 'lexical', result: scanned.result, resultId };
            }
        } else {
            const cached = this.fresh.get(document.uri);
            if (cached && cached.version === document.version) {
                return { kind: 'fresh', result: cached.result, resultId };
            }
        }

        const inFlight = this.pending.get(document.uri);
        if (inFlight?.version === document.version) {
            return { kind: 'pending' };
        }
        this.schedule(document);
        return { kind: 'pending' };
    }

    /**
     * The student's own token stream for this buffer. Not cached and not debounced: the
     * token view asks only while it is visible, and checks the version itself.
     */
    async scan(document: TierDocument, limit?: number, wanted: () => boolean = () => true): Promise<ScanAnswer> {
        const compilerPath = this.compilerPath;
        if (this.disposed || !compilerPath || !this.scannable) {
            return { kind: 'unavailable', why: this.state.detail };
        }
        try {
            const request = { path: document.path, source: document.source };
            const result = await this.deps.scan(
                compilerPath,
                limit === undefined ? request : { ...request, limit },
                wanted,
            );
            return { kind: 'tokens', result };
        } catch (error) {
            // A failed scan leaves diagnostics alone: they fail on their own, and rule out from there.
            if (
                error instanceof Error &&
                error.name === 'AdapterUnavailableError' &&
                this.compilerPath === compilerPath
            ) {
                this.scannable = false;
                if (this.ruledOut) {
                    this.deps.onInvalidated(); // the lexical errors on screen go back to ANTLR
                }
            }
            return {
                kind: 'unavailable',
                why: `the scan failed: ${error instanceof Error ? error.message : String(error)}`,
            };
        }
    }

    /** Forgets a closed document. */
    forget(uri: string): void {
        this.pending.get(uri)?.timer?.cancel();
        this.pending.delete(uri);
        this.fresh.delete(uri);
        this.scanned.delete(uri);
        this.lastGood.delete(uri);
    }

    dispose(): void {
        this.disposed = true;
        this.cancelReload();
        this.clearWork();
    }

    /**
     * Order matters: drop analyses first (the client may re-pull as soon as the row changes),
     * then the loader, then probe (a stale loader would probe the previous build).
     */
    private async reload(): Promise<void> {
        const compilerPath = this.compilerPath;
        if (this.disposed || !compilerPath) {
            return;
        }
        const generation = ++this.generation;
        this.ruledOut = undefined;
        this.scannable = false;
        this.backfilled = [];
        this.unfinished = [];
        this.recovers = undefined;
        this.clearWork();
        this.reloading = true;
        this.probing = true;
        // Optimistic, as in `setCompiler`.
        this.publish('compiler', `reloading ${primaryOf(compilerPath)}`);

        this.deps.clearFailures?.(compilerPath);
        try {
            await this.deps.recycle?.(compilerPath);
        } catch {
            // The supervisor replaces a process it cannot recycle, which also gives a fresh loader.
        }
        if (this.disposed || this.generation !== generation) {
            return; // disposed, or the setting moved or a newer reload started while we were recycling
        }

        // Before the probe: `checkCompiler` publishes the final state, which must not show the spinner.
        this.reloading = false;
        await this.checkCompiler(compilerPath);
    }

    private cancelReload(): void {
        this.reloadTimer?.cancel();
        this.reloadTimer = undefined;
        this.reloading = false;
    }

    private schedule(document: TierDocument): void {
        // A newer version supersedes; the in-flight analysis is not cancelled in the adapter, only discarded.
        this.pending.get(document.uri)?.timer?.cancel();
        const entry: Pending = { version: document.version, timer: undefined };
        this.pending.set(document.uri, entry);
        entry.timer = this.deps.scheduler(() => {
            entry.timer = undefined;
            void (this.ruledOut ? this.runScan(document, entry) : this.run(document, entry));
        }, this.deps.debounceMs);
    }

    private async run(document: TierDocument, entry: Pending): Promise<void> {
        const compilerPath = this.compilerPath;
        if (!compilerPath) {
            return;
        }
        // Identity, not version: clearWork (compiler switch, reload, rule-out)
        // may already have re-queued the same version for another compiler.
        const current = () => !this.disposed && this.pending.get(document.uri) === entry;
        try {
            const result = await this.deps.analyze(
                compilerPath,
                {
                    path: document.path,
                    source: document.source,
                },
                current,
            );
            if (!current()) {
                return;
            }
            this.pending.delete(document.uri);
            this.fresh.set(document.uri, { version: document.version, result });
            if (result.symtab?.program && !result.crash && !result.panicked) {
                this.lastGood.set(document.uri, result);
            }
            this.publish('compiler', primaryOf(compilerPath));
            this.deps.onReady(document.uri);
        } catch (error) {
            if (!current()) {
                return;
            }
            // Retrying a timeout or a dead JVM is bounded by the supervisor's
            // restart budget, and is how a hanging parser reaches the ANTLR
            // fallback. Any other failure left the JVM up: retrying it loops.
            if (error instanceof Error && RETRIED.includes(error.name)) {
                this.pending.delete(document.uri);
            }
            this.onAnalysisFailed(error, document.uri);
        }
    }

    /** {@link run} below `parser`: the student's scanner alone, for its lexical errors. */
    private async runScan(document: TierDocument, entry: Pending): Promise<void> {
        const compilerPath = this.compilerPath;
        if (!compilerPath) {
            return;
        }
        const current = () => !this.disposed && this.pending.get(document.uri) === entry;
        try {
            const result = await this.deps.scan(
                compilerPath,
                { path: document.path, source: document.source },
                current,
            );
            if (!current()) {
                return;
            }
            this.pending.delete(document.uri);
            this.scanned.set(document.uri, { version: document.version, result });
        } catch (error) {
            if (!current()) {
                return;
            }
            // As in `run`: retry what the supervisor bounds, hold the rest until the next edit.
            // A supervisor that gave up hands the lexical errors back to ANTLR.
            const name = error instanceof Error ? error.name : '';
            if (name === 'AdapterUnavailableError') {
                this.scannable = false;
            }
            if (name === 'AdapterUnavailableError' || RETRIED.includes(name)) {
                this.pending.delete(document.uri);
            }
        }
        this.deps.onReady(document.uri);
    }

    /** One failed analysis keeps the compiler tier; only the supervisor giving up hands over to ANTLR. */
    private onAnalysisFailed(error: unknown, uri: string): void {
        const detail = error instanceof Error ? error.message : String(error);
        // Matched by name so this file does not import the supervisor.
        const fatal = error instanceof Error && error.name === 'AdapterUnavailableError';
        if (fatal) {
            this.scannable = false;
            this.ruleOut(detail);
            this.deps.onReady(uri);
            return;
        }
        this.publish('compiler', `the last analysis failed: ${detail}`);
        this.deps.onReady(uri);
    }

    private async checkCompiler(compilerPath: string): Promise<void> {
        const generation = this.generation;
        const stale = () => this.disposed || this.generation !== generation;
        try {
            const probe = await this.deps.probe(compilerPath);
            if (stale()) {
                return; // the setting changed, or a newer reload is probing, while we were asking
            }
            this.probing = false;
            const capabilities = capabilitiesOf(probe);
            if (capabilities.missingInfrastructure.length > 0) {
                // Not the `nothing` row: the fix is the classpath, not coursework, so name what is absent.
                this.milestone = capabilities.row;
                this.ruleOut(
                    `found a compiler at ${primaryOf(compilerPath)}, but the classpath is missing` +
                        ` ${capabilities.missingInfrastructure.join(', ')} - part of the institute's` +
                        ' infrastructure, not something you write. Put MicroJava.jar where the' +
                        ' extension can find it, or point microjava.compilerPath at it.',
                );
                return;
            }

            this.milestone = capabilities.row;
            this.scannable = supports(capabilities.row, 'tokens');
            this.backfilled = capabilities.backfilled;
            this.unfinished = capabilities.unfinished;
            this.recovers =
                supports(capabilities.row, 'diagnostics') && capabilities.recovers !== null
                    ? capabilities.recovers
                    : undefined;
            if (!supports(capabilities.row, 'diagnostics')) {
                // Below `parser` there is nothing to analyse with, so ANTLR answers. `nothing` is not
                // named when the directory holds handout stubs ("no compiler classes" would be untrue).
                const at =
                    capabilities.row === 'nothing' && capabilities.unfinished.length > 0
                        ? ''
                        : ` is at ${milestoneLabel(capabilities.row)};`;
                const lexical = this.scannable ? ' Lexical errors come from your Scanner.' : '';
                this.ruleOut(
                    `${primaryOf(compilerPath)}${at || ':'} ${belowParser(capabilities.unfinished)}${lexical}`,
                );
                return;
            }
            this.ruledOut = undefined;
            this.publish('compiler', primaryOf(compilerPath));
            // Pulls during the probe got `pending` with nothing scheduled. `ruleOut` invalidates on its own.
            this.deps.onInvalidated();
        } catch (error) {
            if (stale()) {
                return;
            }
            this.probing = false;
            const detail = error instanceof Error ? error.message : String(error);
            this.ruleOut(`${primaryOf(compilerPath)} could not be inspected: ${detail}`);
        }
    }

    private ruleOut(detail: string): void {
        this.ruledOut = detail;
        this.clearWork();
        this.publish('antlr', detail);
        this.deps.onInvalidated();
    }

    private noCompilerDetail(): string {
        if (this.searched.length === 0) {
            return 'no compiler configured';
        }
        return `no compiler found; looked in ${this.searched.join(', ')}`;
    }

    private clearWork(): void {
        for (const entry of this.pending.values()) {
            entry.timer?.cancel();
        }
        this.pending.clear();
        this.fresh.clear();
        this.scanned.clear();
        this.lastGood.clear();
    }

    private publish(tier: Tier, detail: string): void {
        // Every rendered field is compared, not just tier and detail: a rebuild can change only the row.
        const backfilled = this.backfilled.length > 0 ? [...this.backfilled] : undefined;
        const unfinished = this.unfinished.length > 0 ? [...this.unfinished] : undefined;
        const recovers = this.recovers;
        const reloading = this.reloading ? true : undefined;
        if (
            this.state.tier === tier &&
            this.state.detail === detail &&
            this.state.milestone === this.milestone &&
            this.state.reloading === reloading &&
            this.state.recovers === recovers &&
            sameList(this.state.backfilled ?? [], backfilled ?? []) &&
            sameList(this.state.unfinished ?? [], unfinished ?? [])
        ) {
            return;
        }
        this.state = { tier, detail, milestone: this.milestone, backfilled, unfinished, recovers, reloading };
        this.deps.onTier(this.tierState);
    }
}

/** Why a compiler below `parser` cannot analyse, naming the stub that stops it rather than a "missing" class. */
function belowParser(unfinished: readonly string[]): string {
    if (unfinished.includes('ssw.mj.impl.Scanner')) {
        return (
            'your Scanner does not produce tokens yet, so syntax errors come from the' +
            " extension's own grammar until it does."
        );
    }
    if (unfinished.includes('ssw.mj.impl.Parser')) {
        return (
            "your Parser does not parse yet, so syntax errors come from the extension's" + ' own grammar until it does.'
        );
    }
    return 'the extension needs ssw.mj.impl.Parser before it can analyse with your own compiler.';
}

function resultIdOf(version: number): string {
    return `compiler:${version}`;
}

function sameList(left: readonly string[], right: readonly string[]): boolean {
    return left.length === right.length && left.every((entry, index) => entry === right[index]);
}
