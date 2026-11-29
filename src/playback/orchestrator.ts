import { t } from '../i18n';
import type { AddonStreams } from '../integrations/stremio/types';
import { normalizeCandidates } from './normalize';
import { attemptOrder, rankCandidates, type FailureRecord, type RankingPreferences } from './ranking';
import {
  PlaybackError,
  type EngineState,
  type PlaybackAttempt,
  type PlaybackEngine,
  type PlaybackErrorKind,
  type PlaybackRequest,
  type PlaybackSessionState,
  type PlaybackStats,
  type RankedCandidate,
} from './types';

export interface FailureHistory {
  snapshot(): Record<string, FailureRecord>;
  recordFailure(candidateId: string): void;
  recordSuccess(candidateId: string): void;
  /** Forgets what happened with these sources (a fresh start gives every one a new chance). */
  forget?(candidateIds: string[]): void;
}

export class InMemoryFailureHistory implements FailureHistory {
  constructor(private records: Record<string, FailureRecord> = {}, private now: () => number = Date.now) {}
  snapshot() {
    return { ...this.records };
  }
  recordFailure(id: string) {
    const prev = this.records[id];
    this.records[id] = { count: (prev?.count ?? 0) + 1, lastAt: this.now() };
  }
  recordSuccess(id: string) {
    delete this.records[id];
  }
  forget(ids: string[]) {
    for (const id of ids) delete this.records[id];
  }
}

export interface OrchestratorDeps {
  engine: PlaybackEngine;
  fetchStreams: (request: PlaybackRequest, signal: AbortSignal) => Promise<AddonStreams[]>;
  history: FailureHistory;
  preferences: () => RankingPreferences & { maxAttempts: number };
  /** Max time for one candidate to start. */
  attemptTimeoutMs?: number;
  /** Continuous buffering longer than this during playback counts as a failure. */
  stallTimeoutMs?: number;
  /** Absolute cap on attempts in one session (start + recoveries) — prevents loops. */
  maxTotalAttempts?: number;
  now?: () => number;
}

const NO_STATS: PlaybackStats = { bufferingEvents: 0, bufferingMs: 0, recoveries: 0 };
const IDLE: PlaybackSessionState = { phase: 'idle', candidates: [], attempts: [], addonErrors: [], stats: NO_STATS };

/** Short, non-technical messages for everyone (Standard mode shows only these). */
export function describeFailure(kind: PlaybackErrorKind): string {
  switch (kind) {
    case 'no-streams':
      return t('playback.fail.noStreams');
    case 'no-eligible-streams':
      return t('playback.fail.noEligible');
    case 'network':
      return t('playback.fail.network');
    case 'source-unavailable':
      return t('playback.fail.unavailable');
    case 'unsupported-format':
      return t('playback.fail.format');
    case 'decode':
      return t('playback.fail.decode');
    case 'timeout':
      return t('playback.fail.timeout');
    case 'aborted':
      return t('playback.fail.aborted');
    default:
      return t('playback.fail.generic');
  }
}

/**
 * Smart Play: discover streams → normalise → rank → attempt in order → fall back.
 * While playing, it monitors the engine and recovers from errors and long stalls by switching
 * to the next eligible candidate at the same position. No UI or DOM dependency.
 *
 * Guarantees: a candidate is never attempted twice in one session; total attempts are capped;
 * "active" is only reported after the engine has actually started the source.
 */
export class PlaybackOrchestrator {
  private state: PlaybackSessionState = IDLE;
  private listeners = new Set<(s: PlaybackSessionState) => void>();
  private controller?: AbortController;
  private readonly deps: Required<OrchestratorDeps>;
  private attempted = new Set<string>();
  private order: RankedCandidate[] = [];
  private startedAt = 0;
  private bufferingSince = 0;
  private stallTimer?: ReturnType<typeof setTimeout>;
  private unsubscribeEngine: () => void;
  private lastPosition = 0;

  constructor(deps: OrchestratorDeps) {
    this.deps = { attemptTimeoutMs: 20_000, stallTimeoutMs: 30_000, maxTotalAttempts: 6, now: Date.now, ...deps };
    this.unsubscribeEngine = this.deps.engine.subscribe((s) => this.onEngineState(s));
  }

  getState() {
    return this.state;
  }

  subscribe(listener: (s: PlaybackSessionState) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Release all subscriptions/timers (application lifecycle). */
  dispose() {
    this.cancel();
    this.unsubscribeEngine();
    this.listeners.clear();
  }

  private set(patch: Partial<PlaybackSessionState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l(this.state));
  }

  private stat(patch: Partial<PlaybackStats>) {
    this.set({ stats: { ...this.state.stats, ...patch } });
  }

  private updateAttempt(candidateId: string, patch: Partial<PlaybackAttempt>) {
    this.set({ attempts: this.state.attempts.map((a) => (a.candidateId === candidateId && a.outcome === 'pending' ? { ...a, ...patch } : a)) });
  }

  cancel() {
    this.controller?.abort();
    this.clearStall();
    this.deps.engine.unload();
    if (this.state.phase !== 'idle') this.set({ phase: 'cancelled' });
  }

  reset() {
    this.controller?.abort();
    this.clearStall();
    this.state = IDLE;
    this.listeners.forEach((l) => l(this.state));
  }

  /** Re-rank with the latest preferences/failure history without refetching. */
  rerank(): RankedCandidate[] {
    const prefs = this.deps.preferences();
    const engine = this.deps.engine;
    const ranked = rankCandidates(
      this.state.candidates.map((c) => c.candidate),
      (c) => engine.capabilitiesFor?.(c.source.kind) ?? engine.capabilities,
      { ...prefs, previousBingeGroup: this.state.request?.previousBingeGroup ?? prefs.previousBingeGroup },
      this.deps.history.snapshot(),
      undefined,
      this.deps.now(),
    );
    this.set({ candidates: ranked });
    return ranked;
  }

  async start(request: PlaybackRequest, preloaded?: AddonStreams[]): Promise<PlaybackSessionState> {
    this.controller?.abort();
    this.clearStall();
    const controller = new AbortController();
    this.controller = controller;
    const { signal } = controller;
    this.attempted = new Set();
    this.startedAt = this.deps.now();
    this.lastPosition = request.startPosition ?? 0;
    this.set({ ...IDLE, phase: 'resolving', request });

    let results: AddonStreams[];
    try {
      results = preloaded ?? (await this.deps.fetchStreams(request, signal));
    } catch {
      if (signal.aborted) return this.state;
      return this.fail('network', t('playback.fail.addons'));
    }
    if (signal.aborted) return this.state;

    const addonErrors = results.filter((r) => r.error).map((r) => ({ addonName: r.addonName, message: r.error! }));
    const candidates = normalizeCandidates(results);
    if (request.fresh) this.deps.history.forget?.(candidates.map((c) => c.id));
    this.set({ addonErrors, candidates: candidates.map((candidate) => ({ candidate, score: 0, breakdown: {}, eligibility: { eligible: true, reasons: [], uncertain: false } })) });
    const ranked = this.rerank();

    if (ranked.length === 0) return this.fail('no-streams', describeFailure('no-streams'));
    // Order the whole eligible list; maxAttempts bounds the *initial* start, the total cap bounds the session.
    this.order = attemptOrder(ranked, Number.MAX_SAFE_INTEGER, request.forcedCandidateId);
    if (this.order.length === 0) {
      // Say *why* when the reason is the same for every source (e.g. torrent-only addons).
      const allTorrent = ranked.every((r) => r.eligibility.reasons.some((x) => x.code === 'needs-native-torrent'));
      return this.fail('no-eligible-streams', allTorrent ? t('playback.fail.torrentOnly') : describeFailure('no-eligible-streams'));
    }
    return this.runAttempts(this.deps.preferences().maxAttempts, request.startPosition, signal);
  }

  /** Manually play one specific candidate (Advanced: manual source selection). */
  async playCandidate(candidateId: string, startPosition?: number): Promise<PlaybackSessionState> {
    const target = this.state.candidates.find((c) => c.candidate.id === candidateId);
    if (!this.state.request || !target) return this.state;
    this.controller?.abort();
    this.clearStall();
    const controller = new AbortController();
    this.controller = controller;
    this.attempted.delete(candidateId);
    this.order = [target];
    return this.runAttempts(1, startPosition ?? this.lastPosition, controller.signal);
  }

  /** True when another eligible source of this title hasn't been tried yet in this session. */
  hasUntriedSource(): boolean {
    return this.remainingBudget() > 0 && this.order.some((r) => !this.attempted.has(r.candidate.id));
  }

  /**
   * The current version plays but isn't right (its main soundtrack can't be played on this
   * device): try the other versions from the same position. If none of them plays, go back to
   * this one — it is still better than stopping.
   */
  async tryAnotherVersion(kind: PlaybackErrorKind = 'unsupported-format'): Promise<PlaybackSessionState> {
    const original = this.state.current?.candidate.id;
    // Enough attempts left to try others *and* come back to this one.
    if (this.state.phase !== 'active' || !original || !this.hasUntriedSource() || this.remainingBudget() < this.deps.preferences().maxAttempts + 2) return this.state;
    const s = await this.recover(kind);
    if (s.phase === 'failed' && !this.controller?.signal.aborted) return this.playCandidate(original, this.lastPosition);
    return s;
  }

  /**
   * Mid-playback failure: mark the current source failed and continue from the same position
   * with the next untried eligible candidate. Called automatically from engine monitoring.
   */
  async recover(kind: PlaybackErrorKind): Promise<PlaybackSessionState> {
    if (this.state.phase !== 'active') return this.state;
    const current = this.state.current?.candidate.id;
    this.clearStall();
    if (current) {
      this.deps.history.recordFailure(current);
      this.set({ attempts: [...this.state.attempts, { candidateId: current, label: this.state.current!.candidate.label, startedAt: this.deps.now(), endedAt: this.deps.now(), outcome: 'failed', error: { kind, message: describeFailure(kind) } }] });
    }
    this.deps.engine.unload();
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    this.stat({ recoveries: this.state.stats.recoveries + 1 });
    this.set({ phase: 'recovering' });
    return this.runAttempts(this.deps.preferences().maxAttempts, this.lastPosition, controller.signal);
  }

  private remainingBudget() {
    return this.deps.maxTotalAttempts - this.state.attempts.length;
  }

  private async runAttempts(maxThisRun: number, startPosition: number | undefined, signal: AbortSignal): Promise<PlaybackSessionState> {
    const { engine, history } = this.deps;
    let lastKind: PlaybackErrorKind = 'unknown';
    let tried = 0;
    for (const ranked of this.order) {
      if (signal.aborted) return this.state;
      const c = ranked.candidate;
      if (this.attempted.has(c.id)) continue;
      if (tried >= maxThisRun || this.remainingBudget() <= 0) break;
      tried++;
      this.attempted.add(c.id);
      this.set({
        phase: this.state.phase === 'recovering' ? 'recovering' : 'attempting',
        current: ranked,
        error: undefined,
        attempts: [...this.state.attempts, { candidateId: c.id, label: c.label, startedAt: this.deps.now(), outcome: 'pending' }],
      });
      try {
        await withTimeout(engine.load(c.source, { startPosition, signal }), this.deps.attemptTimeoutMs, signal);
        if (signal.aborted) return this.state;
        history.recordSuccess(c.id);
        this.updateAttempt(c.id, { outcome: 'success', endedAt: this.deps.now() });
        if (this.state.stats.startupMs === undefined) this.stat({ startupMs: this.deps.now() - this.startedAt });
        this.set({ phase: 'active' });
        return this.state;
      } catch (error) {
        if (signal.aborted) return this.state;
        const pe = error instanceof PlaybackError ? error : new PlaybackError('unknown', 'Unexpected playback error');
        lastKind = pe.kind;
        this.updateAttempt(c.id, { outcome: 'failed', endedAt: this.deps.now(), error: { kind: pe.kind, message: pe.message } });
        engine.unload();
        if (!pe.candidateSpecific) break;
        history.recordFailure(c.id);
      }
    }
    return this.fail(lastKind, describeFailure(lastKind));
  }

  private fail(kind: PlaybackErrorKind, message: string): PlaybackSessionState {
    this.clearStall();
    this.set({ phase: 'failed', error: { kind, message } });
    return this.state;
  }

  /* ---------------------------------------------------------------- engine monitoring */

  private onEngineState(s: EngineState) {
    if (s.position > 0) this.lastPosition = s.position;
    if (this.state.phase !== 'active') return;
    if (s.status === 'error') {
      const kind = s.error?.kind ?? 'unknown';
      if (s.error && !s.error.candidateSpecific) return;
      void this.recover(kind);
      return;
    }
    if (s.status === 'buffering') {
      if (!this.bufferingSince) {
        this.bufferingSince = this.deps.now();
        this.stat({ bufferingEvents: this.state.stats.bufferingEvents + 1 });
        this.stallTimer = setTimeout(() => void this.recover('timeout'), this.deps.stallTimeoutMs);
      }
    } else if (this.bufferingSince) {
      this.stat({ bufferingMs: this.state.stats.bufferingMs + (this.deps.now() - this.bufferingSince) });
      this.clearStall();
    }
  }

  private clearStall() {
    if (this.stallTimer) clearTimeout(this.stallTimer);
    this.stallTimer = undefined;
    this.bufferingSince = 0;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new PlaybackError('timeout', 'Timed out waiting for the source to start')), ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new PlaybackError('aborted', 'Cancelled', false));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}
