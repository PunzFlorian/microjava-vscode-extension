/**
 * Decides which tier answers a diagnostics pull, and when the compiler runs.
 *
 * Two speeds, and they are not two diagnostic sources:
 *
 * - **Structure is instant.** The outline and flat completion come off the
 *   ANTLR parse on every keystroke, with no compiler involved, because they
 *   have to survive a half-written file.
 * - **Diagnostics are the compiler's, and debounced.** Running a JVM per
 *   keystroke is pointless when the answer for the previous character is
 *   already stale, so an analysis is scheduled ~300 ms after the last edit.
 *
 * The hard rule is scoped: the ANTLR tier emits diagnostics only while no
 * compiler is *available*. Configured-but-not-yet-checked counts as available -
 * showing ANTLR errors for a moment and then replacing them with the
 * compiler's would tell the student their valid program is broken, briefly,
 * which is exactly what the rule exists to prevent. Ruled-out counts as
 * unavailable, and then ANTLR speaks again.
 *
 * Pure: no `vscode`, no LSP types, no connection, and the clock and the adapter
 * are both injected. `server.ts` cannot be unit-tested (importing it opens a
 * connection), so the policy lives here where it can be.
 */
import { capabilitiesOf, milestoneLabel, supports } from '../adapter/capabilities';
import { AnalyzeResult, primaryOf, ProbeResult } from '../adapter/protocol';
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

export type DiagnosticsAnswer =
    /** The compiler analysed this exact version. */
    | { kind: 'fresh'; result: AnalyzeResult; resultId: string }
    /** An analysis is coming; hold whatever is on screen until it does. */
    | { kind: 'pending' }
    /** No compiler is available, so the ANTLR tier answers. */
    | { kind: 'antlr' };

export interface CompilerTierDeps {
    /**
     * A shallow probe of the given compiler.
     *
     * The path is passed in rather than captured because the supervisor keys
     * its processes by it, and this class is the one that knows which compiler
     * is current - handing it over each time is what keeps the two from
     * drifting apart.
     */
    probe(compilerPath: string): Promise<ProbeResult>;
    analyze(compilerPath: string, request: { path: string; source: string }): Promise<AnalyzeResult>;
    /**
     * Drops the compiler's class loader, so the next question re-reads the
     * classes off the classpath.
     *
     * Optional because a client that never tells us about a rebuild never
     * needs it, and because the ANTLR-only path must not require it. Rejecting
     * is survivable: a process that cannot be recycled is replaced, and a
     * replacement has a fresh loader by definition.
     */
    recycle?(compilerPath: string): Promise<void>;
    /**
     * Forgets a compiler's failure history, so it will be started again.
     *
     * A rebuild is the one event that can make a compiler which kept failing
     * work, and the supervisor stops replacing a process that failed
     * repeatedly - so without this a student whose parser threw on every
     * analysis stays dead after fixing it.
     */
    clearFailures?(compilerPath: string): void;
    /**
     * Fresh diagnostics exist for this document; ask again.
     *
     * With pull diagnostics the server cannot push a late answer, so it asks
     * the client to re-pull. That is the mechanism the debounce rests on.
     */
    onReady(uri: string): void;
    /**
     * Every document's answer may have changed; re-pull all of them.
     *
     * `onReady` is the per-document version and covers the ordinary case, an
     * analysis landing. This one exists for the case that has no document to
     * name: a probe deciding the compiler cannot do the job at all. That
     * verdict arrives *after* the refresh the compiler-path notification
     * triggers, and with pull diagnostics there is no second chance - a client
     * that is not asked again keeps the empty answer it already has, forever.
     * Which is what happened: a ruled-out compiler left the file with no
     * diagnostics from either tier until the student typed into it.
     */
    onInvalidated(): void;
    onTier(state: TierState): void;
    debounceMs?: number;
    /**
     * How long to wait for a rebuild to finish before looking at it.
     *
     * Separate from {@link debounceMs} because it is coalescing a different
     * thing: not keystrokes, but the dozens of `.class` files one `javac` run
     * writes.
     */
    reloadDebounceMs?: number;
    scheduler?: Scheduler;
}

/** ~300 ms: long enough to skip a burst of keystrokes, short enough to feel live. */
const DEFAULT_DEBOUNCE_MS = 300;

/**
 * ~500 ms after the last `.class` written.
 *
 * One rebuild is a burst of file events, not one, and probing in the middle of
 * it reads a directory that is half the old build and half the new - which is
 * to say a row the student was never at. Long builds still outrun this and
 * fire a second reload, which is correct rather than merely tolerable: the
 * last reload is the one that decides, and every earlier one was a true
 * statement about the classpath as it stood.
 */
const DEFAULT_RELOAD_DEBOUNCE_MS = 500;

interface Pending {
    version: number;
    timer: Cancellable | undefined;
}

export class CompilerTier {
    private readonly deps:
        Required<Pick<CompilerTierDeps, 'debounceMs' | 'reloadDebounceMs' | 'scheduler'>> & CompilerTierDeps;
    private compilerPath: string | null = null;
    private searched: readonly string[] = [];
    /**
     * Whether {@link setCompiler} has ever been called.
     *
     * Without this, being told "there is no compiler" on startup looks
     * identical to the initial state and is skipped as a no-op - so the paths
     * that were searched never reach the status bar, which is the only place
     * they would have been useful.
     */
    private configured = false;
    /**
     * The compiler was asked and cannot do the job.
     *
     * Set by a probe that came back missing essentials, or by the supervisor
     * giving up on the process. Cleared when the configuration changes, and by
     * a rebuild - those are the two events that can have changed the answer.
     * A rebuild is the one that matters day to day: a student ruled out at the
     * `scanner` row writes their parser, and nothing about the *setting* moved.
     */
    private ruledOut: string | undefined;
    /**
     * The row the current compiler is at, once a probe has said so.
     *
     * Null while unprobed rather than `'nothing'`: the two are different
     * situations and the status bar has to be able to tell them apart. Held
     * separately from {@link state} because it survives an analysis failure -
     * a compiler that times out is still at the milestone it was built to.
     */
    private milestone: Milestone | null = null;
    private backfilled: readonly string[] = [];
    private unfinished: readonly string[] = [];
    private recovers: boolean | undefined;
    private state: TierState = { tier: 'antlr', detail: 'no compiler configured', milestone: null };
    private readonly fresh = new Map<string, { version: number; result: AnalyzeResult }>();
    private readonly pending = new Map<string, Pending>();
    /** The coalescing window for a rebuild, while one is open. */
    private reloadTimer: Cancellable | undefined;
    /** Whether a reload is in flight, for the status bar's spinner. */
    private reloading = false;
    private disposed = false;

    constructor(deps: CompilerTierDeps) {
        this.deps = {
            debounceMs: DEFAULT_DEBOUNCE_MS,
            reloadDebounceMs: DEFAULT_RELOAD_DEBOUNCE_MS,
            scheduler: setTimeoutScheduler,
            ...deps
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
     * The last analysis of this document, if the compiler produced one.
     *
     * Deliberately does *not* schedule one the way `requestDiagnostics` does.
     * Goto-definition is a synchronous question with no pull-and-refresh
     * mechanism behind it: there is nothing to hand back later, so a request
     * that arrives before the first analysis has to answer "nothing here"
     * rather than start work whose result nobody will ask for again. The
     * diagnostics path analyses on every edit anyway, so in practice a
     * document the student is looking at has one.
     *
     * Not version-checked, on purpose. An analysis one keystroke old points a
     * few characters off; refusing to answer while the student is typing is
     * the failure the ANTLR tier exists to avoid, and the same trade the
     * outline already makes.
     */
    analysisFor(uri: string): AnalyzeResult | null {
        return this.fresh.get(uri)?.result ?? null;
    }

    /**
     * Which document version `analysisFor` answers from.
     *
     * For the one caller that cannot be a few characters off: rename. Its
     * edits are offsets into the text the compiler saw, and applied to a
     * newer buffer they rewrite whatever now sits at those offsets.
     */
    analysedVersion(uri: string): number | undefined {
        return this.fresh.get(uri)?.version;
    }

    /**
     * Points the tier at a compiler, or at none.
     *
     * Everything analysed by the previous compiler is dropped: a different
     * compiler is a different set of answers, and keeping the old ones would
     * show the student errors from a compiler they are no longer using.
     */
    setCompiler(compilerPath: string | null, searched: readonly string[] = []): void {
        // The searched list is compared too: adding a workspace folder that
        // still has no jar in it changes what the status bar should say, even
        // though the answer is "none" both times.
        if (this.configured && compilerPath === this.compilerPath && sameList(searched, this.searched)) {
            return;
        }
        this.configured = true;
        this.compilerPath = compilerPath;
        this.searched = searched;
        this.ruledOut = undefined;
        // A different compiler is a different milestone, and the old row must
        // not survive into the moment before the new probe answers - the
        // status bar would be naming a row the student is no longer at.
        this.milestone = null;
        this.backfilled = [];
        this.unfinished = [];
        this.recovers = undefined;
        // A rebuild of the compiler we are leaving is not news about the one we
        // are moving to, and the probe below asks the same question anyway.
        this.cancelReload();
        this.clearWork();

        if (!compilerPath) {
            this.publish('antlr', this.noCompilerDetail());
            return;
        }
        // Optimistic, and deliberately so: the ANTLR tier must not start
        // emitting diagnostics for the moment it takes to find out.
        this.publish('compiler', `checking ${primaryOf(compilerPath)}`);
        void this.checkCompiler(compilerPath);
    }

    /**
     * The compiler at the configured path was rebuilt.
     *
     * The event `setCompiler` cannot express: same path, different compiler.
     * A student rebuilding in IntelliJ gets a `target/classes` that may be at
     * a new row, may finally hold a working parser, and certainly no longer
     * matches anything already analysed - so all three of those are redone,
     * coalesced behind one window because a build writes many files.
     *
     * A no-op with no compiler configured. There is nothing to recycle, and
     * *finding* a compiler is the path notification's job, not this one's.
     */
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
        if (this.disposed || !this.compilerPath || this.ruledOut) {
            return { kind: 'antlr' };
        }

        const cached = this.fresh.get(document.uri);
        if (cached && cached.version === document.version) {
            return { kind: 'fresh', result: cached.result, resultId: resultIdOf(document.version) };
        }

        const inFlight = this.pending.get(document.uri);
        if (inFlight?.version === document.version) {
            return { kind: 'pending' };
        }
        this.schedule(document);
        return { kind: 'pending' };
    }

    /** Forgets a closed document. */
    forget(uri: string): void {
        this.pending.get(uri)?.timer?.cancel();
        this.pending.delete(uri);
        this.fresh.delete(uri);
    }

    dispose(): void {
        this.disposed = true;
        this.cancelReload();
        this.clearWork();
    }

    // -------------------------------------------------------------- internals

    /**
     * Looks at the rebuilt compiler: fresh loader, fresh row, fresh answers.
     *
     * Order is the whole content of this method. The loader is dropped before
     * the probe because a probe is what decides the row and a stale loader
     * would decide it off the previous build; the analyses are dropped before
     * either, because the client may re-pull the moment the row changes and
     * every cached result belongs to a compiler that no longer exists.
     */
    private async reload(): Promise<void> {
        const compilerPath = this.compilerPath;
        if (this.disposed || !compilerPath) {
            return;
        }
        // The reason M4 is not cosmetic: a rebuild is the event that can undo a
        // rule-out, and until now only touching the setting could.
        this.ruledOut = undefined;
        this.backfilled = [];
        this.unfinished = [];
        this.recovers = undefined;
        this.clearWork();
        this.reloading = true;
        // Optimistic for the same reason `setCompiler` is: the ANTLR tier must
        // not put syntax errors on screen for the moment a reload takes.
        this.publish('compiler', `reloading ${primaryOf(compilerPath)}`);

        this.deps.clearFailures?.(compilerPath);
        try {
            await this.deps.recycle?.(compilerPath);
        } catch {
            // Survivable, and deliberately not surfaced: a process that cannot
            // be recycled is replaced by the supervisor, and a replacement
            // reads the classpath from scratch - which is what was wanted.
        }
        if (this.disposed || this.compilerPath !== compilerPath) {
            return; // disposed, or the setting moved while we were recycling
        }

        // Cleared before the probe, not after: `checkCompiler` publishes the
        // state the status bar settles on, and it has to be the one without a
        // spinner in it.
        this.reloading = false;
        await this.checkCompiler(compilerPath);
        if (this.disposed || this.compilerPath !== compilerPath) {
            return;
        }
        // `clearWork` threw away answers the client is holding, and it has no
        // way of knowing that. A reload that ends on the compiler tier is the
        // case that would otherwise leave the file showing the previous
        // build's errors until the student typed - but a reload that ends
        // *ruled out* has already been invalidated by `ruleOut` itself, and
        // asking twice makes the client pull twice for one rebuild.
        if (!this.ruledOut) {
            this.deps.onInvalidated();
        }
    }

    private cancelReload(): void {
        this.reloadTimer?.cancel();
        this.reloadTimer = undefined;
        this.reloading = false;
    }

    private schedule(document: TierDocument): void {
        // A newer version supersedes: the analysis in flight is for text the
        // user has already moved past. It is not cancelled on the adapter side
        // - the queue there is FIFO by design, and a parse is milliseconds -
        // only its result is discarded.
        this.pending.get(document.uri)?.timer?.cancel();
        const entry: Pending = { version: document.version, timer: undefined };
        this.pending.set(document.uri, entry);
        entry.timer = this.deps.scheduler(() => {
            entry.timer = undefined;
            void this.run(document, entry);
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
            const result = await this.deps.analyze(compilerPath, {
                path: document.path,
                source: document.source
            });
            if (!current()) {
                return;
            }
            this.pending.delete(document.uri);
            this.fresh.set(document.uri, { version: document.version, result });
            this.publish('compiler', primaryOf(compilerPath));
            this.deps.onReady(document.uri);
        } catch (error) {
            if (!current()) {
                return;
            }
            // Retrying a timeout or a dead JVM is bounded by the supervisor's
            // restart budget, and is how a hanging parser reaches the ANTLR
            // fallback. Any other failure left the JVM up: retrying it loops.
            const name = error instanceof Error ? error.name : '';
            if (['AdapterTimeoutError', 'AdapterExitError', 'AdapterDesyncError'].includes(name)) {
                this.pending.delete(document.uri);
            }
            this.onAnalysisFailed(error, document.uri);
        }
    }

    /**
     * One failed analysis is not a broken compiler.
     *
     * A timeout or a crash can come from the one program being typed, and the
     * next version may well be fine - so the tier stays on the compiler and
     * only the reason is surfaced. The exception is the supervisor giving up,
     * which means it has already stopped replacing the process; then there is
     * nothing left to wait for and the ANTLR tier takes over.
     */
    private onAnalysisFailed(error: unknown, uri: string): void {
        const detail = error instanceof Error ? error.message : String(error);
        // Matched by name rather than by class so this file stays free of the
        // supervisor: importing it here would drag process management into the
        // policy it is supposed to be independent of.
        const fatal = error instanceof Error && error.name === 'AdapterUnavailableError';
        if (fatal) {
            this.ruleOut(detail);
            this.deps.onReady(uri);
            return;
        }
        this.publish('compiler', `the last analysis failed: ${detail}`);
        this.deps.onReady(uri);
    }

    private async checkCompiler(compilerPath: string): Promise<void> {
        try {
            const probe = await this.deps.probe(compilerPath);
            if (this.disposed || this.compilerPath !== compilerPath) {
                return; // the setting changed while we were asking
            }
            const capabilities = capabilitiesOf(probe);
            if (capabilities.missingInfrastructure.length > 0) {
                // "Compiler found, infrastructure missing" - deliberately not
                // the `nothing` row. The student has built something and it
                // cannot run, and the fix is a classpath rather than more
                // coursework, so the message has to say which thing is absent
                // and what supplies it.
                this.milestone = capabilities.row;
                this.ruleOut(
                    `found a compiler at ${primaryOf(compilerPath)}, but the classpath is missing` +
                    ` ${capabilities.missingInfrastructure.join(', ')} - part of the institute's` +
                    ' infrastructure, not something you write. Put MicroJava.jar where the' +
                    ' extension can find it, or point microjava.compilerPath at it.'
                );
                return;
            }

            this.milestone = capabilities.row;
            this.backfilled = capabilities.backfilled;
            this.unfinished = capabilities.unfinished;
            this.recovers = supports(capabilities.row, 'diagnostics') && capabilities.recovers !== null
                ? capabilities.recovers
                : undefined;
            if (!supports(capabilities.row, 'diagnostics')) {
                // Nothing to run: `Pipeline.analyze` constructs a parser and
                // parses. Not a defect and not ruled out in the same sense -
                // the row is real and named - but the ANTLR tier is what can
                // answer a diagnostics pull, so say so and let it.
                // `nothing` reads "no compiler classes", which is untrue of a
                // directory full of the handout's stubs - so the row is only
                // named when it says something.
                const at = capabilities.row === 'nothing' && capabilities.unfinished.length > 0
                    ? ''
                    : ` is at ${milestoneLabel(capabilities.row)};`;
                this.ruleOut(`${primaryOf(compilerPath)}${at || ':'} ${belowParser(capabilities.unfinished)}`);
                return;
            }
            this.publish('compiler', primaryOf(compilerPath));
        } catch (error) {
            if (this.disposed || this.compilerPath !== compilerPath) {
                return;
            }
            const detail = error instanceof Error ? error.message : String(error);
            this.ruleOut(`${primaryOf(compilerPath)} could not be inspected: ${detail}`);
        }
    }

    private ruleOut(detail: string): void {
        this.ruledOut = detail;
        this.clearWork();
        this.publish('antlr', detail);
        // `clearWork` throws away the pending analyses the client is waiting
        // on, and handing the file to the ANTLR tier is a different answer
        // than the one already on screen. Both need the client to ask again.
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
    }

    private publish(tier: Tier, detail: string): void {
        // The row and the backfill are part of what the status bar renders, so
        // a change in either has to reach the client even when the tier and
        // the reason are word for word what they already were - a student who
        // rebuilds with a new class has the same compiler at a new milestone.
        const backfilled = this.backfilled.length > 0 ? [...this.backfilled] : undefined;
        const unfinished = this.unfinished.length > 0 ? [...this.unfinished] : undefined;
        const recovers = this.recovers;
        const reloading = this.reloading ? true : undefined;
        if (this.state.tier === tier
            && this.state.detail === detail
            && this.state.milestone === this.milestone
            && this.state.reloading === reloading
            && this.state.recovers === recovers
            && sameList(this.state.backfilled ?? [], backfilled ?? [])
            && sameList(this.state.unfinished ?? [], unfinished ?? [])) {
            return;
        }
        this.state = { tier, detail, milestone: this.milestone, backfilled, unfinished, recovers, reloading };
        this.deps.onTier(this.tierState);
    }
}

/**
 * Why a compiler below the `parser` row cannot be analysed with, in the words
 * of the class that stops it.
 *
 * On the course handout the class is there - a stub - and saying the extension
 * "needs ssw.mj.impl.Parser" would send the student looking for a file they
 * already have.
 */
function belowParser(unfinished: readonly string[]): string {
    if (unfinished.includes('ssw.mj.impl.Scanner')) {
        return 'your Scanner does not produce tokens yet, so syntax errors come from the' +
            ' extension\'s own grammar until it does.';
    }
    if (unfinished.includes('ssw.mj.impl.Parser')) {
        return 'your Parser does not parse yet, so syntax errors come from the extension\'s' +
            ' own grammar until it does.';
    }
    return 'the extension needs ssw.mj.impl.Parser before it can analyse with your own compiler.';
}

function resultIdOf(version: number): string {
    return `compiler:${version}`;
}

function sameList(left: readonly string[], right: readonly string[]): boolean {
    return left.length === right.length && left.every((entry, index) => entry === right[index]);
}
