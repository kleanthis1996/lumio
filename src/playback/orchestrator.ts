import { t } from '../i18n';
import type { AddonStreams } from '../integrations/stremio/types';
import { isPlaceholderVideo } from './content';
import { normalizeCandidates } from './normalize';
import { attemptOrder, rankCandidates, type FailureRecord, type RankingPreferences, type StabilityRecord } from './ranking';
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

/** Measured playback health per source, kept between sessions (rebuffering, time played). */
export interface StabilityHistory {
  snapshot(): Record<string, StabilityRecord>;
  record(candidateId: string, sample: { rebuffers: number; bufferingMs: number; playedMs: number }): void;
}

/**
 * Streams from the addons. `late` (optional) carries results of addons that answered after
 * playback could already start: they are added as fallbacks, never switched to on their own.
 */
export type StreamFetch = AddonStreams[] | { results: AddonStreams[]; late?: Promise<AddonStreams[]> };

/** Rebuffering that counts as "unstable": within this window, this many stops or this much buffering. */
export const UNSTABLE = { windowMs: 180_000, rebuffers: 3, bufferingMs: 25_000, minGapBetweenSwitchesMs: 600_000, maxSwitchesPerSession: 2 };

export interface OrchestratorDeps {
  engine: PlaybackEngine;
  fetchStreams: (request: PlaybackRequest, signal: AbortSignal) => Promise<StreamFetch>;
  stability?: StabilityHistory;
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
    case 'unstable':
      return t('playback.fail.unstable');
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
  /** Source whose length was already checked against the request (notice videos). */
  private lengthChecked = '';
  private order: RankedCandidate[] = [];
  private startedAt = 0;
  private bufferingSince = 0;
  private stallTimer?: ReturnType<typeof setTimeout>;
  private unsubscribeEngine: () => void;
  private lastPosition = 0;
  /** Health of the source playing now (measured): rebuffers after start, excluding seeks. */
  private health = { id: '', activeAt: 0, lastTick: 0, lastPos: 0, seekAt: 0, rebufferAt: 0, rebuffers: [] as { at: number; ms: number }[], bufferingMs: 0, playedMs: 0 };
  private stabilitySwitches = 0;
  private lastStabilitySwitchAt = 0;

  constructor(deps: OrchestratorDeps) {
    this.deps = {
      attemptTimeoutMs: 20_000,
      stallTimeoutMs: 30_000,
      maxTotalAttempts: 6,
      now: Date.now,
      stability: { snapshot: () => ({}), record: () => undefined },
      ...deps,
    };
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
    this.flushHealth();
    this.controller?.abort();
    this.clearStall();
    this.deps.engine.unload();
    if (this.state.phase !== 'idle') this.set({ phase: 'cancelled' });
  }

  reset() {
    this.flushHealth();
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
      {
        ...prefs,
        previousBingeGroup: this.state.request?.previousBingeGroup ?? prefs.previousBingeGroup,
        expected: this.state.request?.expected ?? prefs.expected,
        stability: { ...this.deps.stability.snapshot(), ...prefs.stability },
      },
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
    this.flushHealth();
    this.attempted = new Set();
    this.stabilitySwitches = 0;
    this.lastStabilitySwitchAt = 0;
    this.startedAt = this.deps.now();
    this.lastPosition = request.startPosition ?? 0;
    this.set({ ...IDLE, phase: 'resolving', request });

    let results: AddonStreams[];
    let late: Promise<AddonStreams[]> | undefined;
    try {
      const fetched = preloaded ?? (await this.deps.fetchStreams(request, signal));
      if (Array.isArray(fetched)) results = fetched;
      else ({ results, late } = fetched);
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
    if (late) void late.then((more) => !signal.aborted && this.addLateResults(more, results)).catch(() => undefined);
    return this.runAttempts(this.deps.preferences().maxAttempts, request.startPosition, signal);
  }

  /** Addons that answered after the start: their sources become fallbacks (no switch by themselves). */
  private addLateResults(more: AddonStreams[], earlier: AddonStreams[]) {
    const known = new Set(earlier.map((r) => r.addonId));
    const fresh = more.filter((r) => !known.has(r.addonId));
    if (!fresh.length) return;
    const have = new Set(this.state.candidates.map((c) => c.candidate.id));
    const added = normalizeCandidates([...earlier, ...fresh]).filter((c) => !have.has(c.id));
    const addonErrors = [...this.state.addonErrors, ...fresh.filter((r) => r.error).map((r) => ({ addonName: r.addonName, message: r.error! }))];
    if (!added.length) return this.set({ addonErrors });
    this.set({ addonErrors, candidates: [...this.state.candidates, ...added.map((candidate) => ({ candidate, score: 0, breakdown: {}, eligibility: { eligible: true, reasons: [], uncertain: false } }))] });
    const ranked = this.rerank();
    if (this.state.request?.forcedCandidateId) return;
    const inOrder = new Set(this.order.map((r) => r.candidate.id));
    this.order = [...this.order, ...attemptOrder(ranked, Number.MAX_SAFE_INTEGER).filter((r) => !inOrder.has(r.candidate.id))];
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
    this.flushHealth();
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
    this.trackHealth(s);
    const currentId = this.state.current?.candidate.id ?? '';
    if (s.duration > 0 && currentId && this.lengthChecked !== currentId) {
      this.lengthChecked = currentId;
      // The debrid service's "being downloaded" notice instead of the film: the next version.
      if (isPlaceholderVideo(s.duration, this.state.request?.expected) && this.hasUntriedSource()) {
        void this.recover('source-unavailable');
        return;
      }
    }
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

  /* ---------------------------------------------------------------- measured stability */

  private trackHealth(s: EngineState) {
    const now = this.deps.now();
    const h = this.health;
    const id = this.state.current?.candidate.id ?? '';
    if (h.id !== id) {
      this.flushHealth();
      Object.assign(h, { id, activeAt: now, lastTick: 0, lastPos: s.position, seekAt: 0, rebufferAt: 0, rebuffers: [], bufferingMs: 0, playedMs: 0 });
    }
    const elapsed = h.lastTick ? now - h.lastTick : 0;
    if (h.lastTick) h.playedMs += Math.min(elapsed, 2000);
    // A jump in position that playing time can't explain is a seek: buffering right after it is expected.
    if (Math.abs(s.position - h.lastPos) > 5 + elapsed / 1000) h.seekAt = now;
    h.lastPos = s.position;
    h.lastTick = s.status === 'playing' ? now : 0;

    if (s.status === 'buffering') {
      if (!h.rebufferAt && now - h.activeAt > 5000 && now - h.seekAt > 4000) h.rebufferAt = now;
    } else if (h.rebufferAt) {
      const ms = now - h.rebufferAt;
      h.rebufferAt = 0;
      // Blips under a second aren't noticed by viewers and don't count.
      if (ms >= 1000) {
        h.rebuffers.push({ at: now - ms, ms });
        h.bufferingMs += ms;
        this.checkUnstable(now);
      }
    }
  }

  /** Several stops to buffer in a short time — not a one-off: switch to a lighter version if one exists. */
  private checkUnstable(now: number) {
    const h = this.health;
    const recent = h.rebuffers.filter((r) => now - r.at <= UNSTABLE.windowMs);
    const count = recent.length;
    const ms = recent.reduce((sum, r) => sum + r.ms, 0);
    if (count < UNSTABLE.rebuffers && ms < UNSTABLE.bufferingMs) return;
    if (this.stabilitySwitches >= UNSTABLE.maxSwitchesPerSession) return;
    if (this.lastStabilitySwitchAt && now - this.lastStabilitySwitchAt < UNSTABLE.minGapBetweenSwitchesMs) return;
    if (!this.lighterAlternative()) return;
    this.stabilitySwitches++;
    this.lastStabilitySwitchAt = now;
    void this.recover('unstable');
  }

  /** An untried, eligible version that needs less from the connection (lower resolution or a clearly smaller file). */
  private lighterAlternative(): RankedCandidate | undefined {
    const current = this.state.current?.candidate;
    if (!current) return undefined;
    const res = current.quality.resolution ?? 0;
    const size = current.quality.sizeBytes ?? 0;
    return this.order.find((r) => {
      if (this.attempted.has(r.candidate.id)) return false;
      const q = r.candidate.quality;
      return (q.resolution !== null && res > 0 && q.resolution < res) || (size > 0 && q.sizeBytes !== null && q.sizeBytes < size * 0.7);
    });
  }

  private flushHealth() {
    const h = this.health;
    if (h.id && (h.playedMs > 0 || h.rebuffers.length > 0)) this.deps.stability.record(h.id, { rebuffers: h.rebuffers.length, bufferingMs: h.bufferingMs, playedMs: h.playedMs });
    Object.assign(h, { id: '', rebuffers: [], bufferingMs: 0, playedMs: 0, rebufferAt: 0, lastTick: 0 });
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
