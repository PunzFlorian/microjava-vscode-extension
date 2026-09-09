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
    scheduler?: Scheduler;
}

/** ~300 ms: long enough to skip a burst of keystrokes, short enough to feel live. */
const DEFAULT_DEBOUNCE_MS = 300;

interface Pending {
    version: number;
    timer: Cancellable | undefined;
}

export class CompilerTier {
    private readonly deps: Required<Pick<CompilerTierDeps, 'debounceMs' | 'scheduler'>> & CompilerTierDeps;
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
     * giving up on the process. Cleared only when the configuration changes,
     * because nothing else will have changed the answer.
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
    private state: TierState = { tier: 'antlr', detail: 'no compiler configured', milestone: null };
    private readonly fresh = new Map<string, { version: number; result: AnalyzeResult }>();
    private readonly pending = new Map<string, Pending>();
    private disposed = false;

    constructor(deps: CompilerTierDeps) {
        this.deps = {
            debounceMs: DEFAULT_DEBOUNCE_MS,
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
        this.clearWork();
    }

    // -------------------------------------------------------------- internals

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
            void this.run(document);
        }, this.deps.debounceMs);
    }

    private async run(document: TierDocument): Promise<void> {
        const compilerPath = this.compilerPath;
        if (!compilerPath) {
            return;
        }
        try {
            const result = await this.deps.analyze(compilerPath, {
                path: document.path,
                source: document.source
            });
            if (this.disposed || this.pending.get(document.uri)?.version !== document.version) {
                return; // superseded, or we are gone
            }
            this.pending.delete(document.uri);
            this.fresh.set(document.uri, { version: document.version, result });
            this.publish('compiler', primaryOf(compilerPath));
            this.deps.onReady(document.uri);
        } catch (error) {
            if (this.disposed) {
                return;
            }
            if (this.pending.get(document.uri)?.version === document.version) {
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
            if (!supports(capabilities.row, 'diagnostics')) {
                // Nothing to run: `Pipeline.analyze` constructs a parser and
                // parses. Not a defect and not ruled out in the same sense -
                // the row is real and named - but the ANTLR tier is what can
                // answer a diagnostics pull, so say so and let it.
                this.ruleOut(
                    `${primaryOf(compilerPath)} is at ${milestoneLabel(capabilities.row)};` +
                    ' the extension needs ssw.mj.impl.Parser before it can analyse with your' +
                    ' own compiler.'
                );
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
        if (this.state.tier === tier
            && this.state.detail === detail
            && this.state.milestone === this.milestone
            && sameList(this.state.backfilled ?? [], backfilled ?? [])) {
            return;
        }
        this.state = { tier, detail, milestone: this.milestone, backfilled };
        this.deps.onTier(this.tierState);
    }
}

function resultIdOf(version: number): string {
    return `compiler:${version}`;
}

function sameList(left: readonly string[], right: readonly string[]): boolean {
    return left.length === right.length && left.every((entry, index) => entry === right[index]);
}
