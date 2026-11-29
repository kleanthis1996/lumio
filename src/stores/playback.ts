import { fetchStreamsEarly } from '../integrations/stremio/streams/streams';
import type { MetaDetail, Video } from '../integrations/stremio/types';
import { HtmlVideoEngine } from '../playback/engines/htmlVideoEngine';
import { MockPlaybackEngine } from '../playback/engines/mockEngine';
import { RoutingEngine } from '../playback/engines/routingEngine';
import { detectNativeBridge, NativeBridgeEngine } from '../playback/engines/nativeBridgeEngine';
import type { PlaybackEngine } from '../playback/types';
import { PlaybackOrchestrator, type FailureHistory, type StabilityHistory } from '../playback/orchestrator';
import type { FailureRecord, StabilityRecord } from '../playback/ranking';
import type { EngineState, PlaybackSessionState } from '../playback/types';
import { INITIAL_ENGINE_STATE } from '../playback/engines/base';
import { addonStore } from './addons';
import { createStore, is } from './createStore';
import { preferencesStore } from './preferences';
import { preferredAudioLanguage } from '../playback/tracks';

/* ---------------------------------------------------------------- failure history (persisted) */

const historyStore = createStore<{ records: Record<string, FailureRecord> }>(
  { records: {} },
  {
    persist: {
      key: 'playback-history',
      version: 1,
      pick: (s) => s,
      restore: (raw) => {
        if (!is.record(raw) || !is.record(raw.records)) return null;
        const records: Record<string, FailureRecord> = {};
        const cutoff = Date.now() - 7 * 24 * 3600_000;
        for (const [k, v] of Object.entries(raw.records)) {
          if (is.record(v) && is.number(v.count) && is.number(v.lastAt) && v.lastAt > cutoff) records[k] = { count: v.count, lastAt: v.lastAt };
        }
        return { records };
      },
    },
  },
);

const persistedHistory: FailureHistory = {
  snapshot: () => historyStore.getState().records,
  recordFailure(id) {
    historyStore.setState((s) => {
      const prev = s.records[id];
      const entries = Object.entries({ ...s.records, [id]: { count: (prev?.count ?? 0) + 1, lastAt: Date.now() } });
      return { records: Object.fromEntries(entries.sort((a, b) => b[1].lastAt - a[1].lastAt).slice(0, 300)) };
    });
  },
  forget(ids) {
    const records = { ...historyStore.getState().records };
    let changed = false;
    for (const id of ids) {
      if (!records[id]) continue;
      delete records[id];
      changed = true;
    }
    if (changed) historyStore.setState({ records });
  },
  recordSuccess(id) {
    if (!historyStore.getState().records[id]) return;
    historyStore.setState((s) => {
      const records = { ...s.records };
      delete records[id];
      return { records };
    });
  },
};

export const failureSnapshot = () => historyStore.getState().records;

/* ---------------------------------------------------------------- measured stability (persisted) */

const stabilityStore = createStore<{ records: Record<string, StabilityRecord> }>(
  { records: {} },
  {
    persist: {
      key: 'playback-stability',
      version: 1,
      pick: (s) => s,
      restore: (raw) => {
        if (!is.record(raw) || !is.record(raw.records)) return null;
        const records: Record<string, StabilityRecord> = {};
        const cutoff = Date.now() - 7 * 24 * 3600_000;
        for (const [k, v] of Object.entries(raw.records)) {
          if (is.record(v) && is.number(v.rebuffers) && is.number(v.bufferingMs) && is.number(v.playedMs) && is.number(v.lastAt) && v.lastAt > cutoff)
            records[k] = { rebuffers: v.rebuffers, bufferingMs: v.bufferingMs, playedMs: v.playedMs, lastAt: v.lastAt };
        }
        return { records };
      },
    },
  },
);

const persistedStability: StabilityHistory = {
  snapshot: () => stabilityStore.getState().records,
  record(id, sample) {
    stabilityStore.setState((s) => {
      const prev = s.records[id];
      // Older sessions count less, so a source that has recovered is trusted again.
      const keep = prev ? 0.5 : 0;
      const next: StabilityRecord = {
        rebuffers: (prev?.rebuffers ?? 0) * keep + sample.rebuffers,
        bufferingMs: (prev?.bufferingMs ?? 0) * keep + sample.bufferingMs,
        playedMs: (prev?.playedMs ?? 0) * keep + sample.playedMs,
        lastAt: Date.now(),
      };
      const entries = Object.entries({ ...s.records, [id]: next });
      return { records: Object.fromEntries(entries.sort((a, b) => b[1].lastAt - a[1].lastAt).slice(0, 300)) };
    });
  },
};

/* ---------------------------------------------------------------- measured connection speed (persisted) */

/** Download speed the player measured (Media3 bandwidth meter), smoothed. Only real measurements. */
const networkStore = createStore<{ throughputBps: number; measuredAt: number }>(
  { throughputBps: 0, measuredAt: 0 },
  {
    persist: {
      key: 'playback-network',
      version: 1,
      pick: (s) => s,
      restore: (raw) => (is.record(raw) && is.number(raw.throughputBps) && is.number(raw.measuredAt) ? { throughputBps: raw.throughputBps, measuredAt: raw.measuredAt } : null),
    },
  },
);

export function recordThroughput(bps: number, now = Date.now()) {
  if (!(bps > 0) || !Number.isFinite(bps)) return;
  const prev = networkStore.getState();
  // Write at most every 10 s; smooth so one fast/slow moment doesn't decide.
  if (prev.measuredAt && now - prev.measuredAt < 10_000) return;
  const fresh = !prev.throughputBps || now - prev.measuredAt > 6 * 3600_000;
  networkStore.setState({ throughputBps: fresh ? bps : prev.throughputBps * 0.6 + bps * 0.4, measuredAt: now });
}

/** The measured speed, if measured in the last 24 hours (the network may have changed since). */
export function measuredThroughput(now = Date.now()): number | undefined {
  const n = networkStore.getState();
  return n.throughputBps > 0 && now - n.measuredAt < 24 * 3600_000 ? n.throughputBps : undefined;
}

export function clearPlaybackHistory() {
  historyStore.setState({ records: {} });
  stabilityStore.setState({ records: {} });
}

/* ---------------------------------------------------------------- player store */

export interface NowPlaying {
  meta: MetaDetail;
  video: Video | null;
  nextVideo: Video | null;
}

interface PlayerState {
  session: PlaybackSessionState;
  engine: EngineState;
  nowPlaying: NowPlaying | null;
  subtitleId: string | null;
}

export const playerStore = createStore<PlayerState>({
  session: { phase: 'idle', candidates: [], attempts: [], addonErrors: [], stats: { bufferingEvents: 0, bufferingMs: 0, recoveries: 0 } },
  engine: INITIAL_ENGINE_STATE,
  nowPlaying: null,
  subtitleId: null,
});

let engine: RoutingEngine | null = null;
let orchestrator: PlaybackOrchestrator | null = null;

/** Lazily constructed: the browser engine needs a DOM. */
export function getPlayback() {
  if (!engine || !orchestrator) {
    // On Android TV the host app provides a native Media3 player; in a browser, <video> is used.
    const bridge = detectNativeBridge();
    const real: PlaybackEngine = bridge ? new NativeBridgeEngine(bridge) : new HtmlVideoEngine();
    engine = new RoutingEngine([new MockPlaybackEngine(), real]);
    orchestrator = new PlaybackOrchestrator({
      engine,
      history: persistedHistory,
      stability: persistedStability,
      // Starts once one addon has sources and the others had 2 s more; later answers become fallbacks.
      fetchStreams: (req, signal) => fetchStreamsEarly(addonStore.getState().active, req.type, req.videoId, req.fresh ? { signal, cacheTtlMs: 0 } : { signal }),
      preferences: () => {
        const p = preferencesStore.getState().playback;
        const prefs = preferencesStore.getState();
        return {
          maxResolution: p.maxResolution,
          preferHdr: p.preferHdr,
          hideNotWebReady: p.hideNotWebReady,
          maxAttempts: p.maxAttempts,
          preferredAudio: preferredAudioLanguage(prefs.audio.language),
          originalFirst: prefs.audio.language !== 'el',
          throughputBps: measuredThroughput(),
        };
      },
    });
    unsubscribers.push(
      engine.subscribe((s) => {
        playerStore.setState({ engine: s });
        if (s.throughputBps && s.status === 'playing') recordThroughput(s.throughputBps);
      }),
    );
    unsubscribers.push(orchestrator.subscribe((s) => playerStore.setState({ session: s })));
  }
  return { engine, orchestrator };
}

const unsubscribers: (() => void)[] = [];

/** Application lifecycle: release the player, timers and listeners (e.g. on page unload / app exit). */
export function disposePlayback() {
  unsubscribers.splice(0).forEach((u) => u());
  orchestrator?.dispose();
  engine?.destroy();
  orchestrator = null;
  engine = null;
}

export function isPlaybackAllocated() {
  return engine !== null;
}

export function setNowPlaying(nowPlaying: NowPlaying | null) {
  playerStore.setState({ nowPlaying, subtitleId: null });
}

/** Read-only diagnostics for automated tests and support (no secrets, no URLs). */
if (typeof window !== 'undefined') {
  (window as unknown as { __lumioDebug?: unknown }).__lumioDebug = {
    attempts: () => playerStore.getState().session.attempts.map((a) => a.outcome),
    phase: () => playerStore.getState().session.phase,
    recoveries: () => playerStore.getState().session.stats.recoveries,
    engineStatus: () => playerStore.getState().engine.status,
    position: () => playerStore.getState().engine.position,
    audio: () => playerStore.getState().engine.audioTracks.map((t) => `${t.language}${t.selected ? '*' : ''}`).join(','),
    allocated: () => engine !== null,
  };
}
