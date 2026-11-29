import { fetchStreams } from '../integrations/stremio/streams/streams';
import type { MetaDetail, Video } from '../integrations/stremio/types';
import { HtmlVideoEngine } from '../playback/engines/htmlVideoEngine';
import { MockPlaybackEngine } from '../playback/engines/mockEngine';
import { RoutingEngine } from '../playback/engines/routingEngine';
import { detectNativeBridge, NativeBridgeEngine } from '../playback/engines/nativeBridgeEngine';
import type { PlaybackEngine } from '../playback/types';
import { PlaybackOrchestrator, type FailureHistory } from '../playback/orchestrator';
import type { FailureRecord } from '../playback/ranking';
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

export function clearPlaybackHistory() {
  historyStore.setState({ records: {} });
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
      fetchStreams: (req, signal) => fetchStreams(addonStore.getState().active, req.type, req.videoId, req.fresh ? { signal, cacheTtlMs: 0 } : { signal }),
      preferences: () => {
        const p = preferencesStore.getState().playback;
        const prefs = preferencesStore.getState();
        return {
          maxResolution: p.maxResolution,
          preferHdr: p.preferHdr,
          hideNotWebReady: p.hideNotWebReady,
          maxAttempts: p.maxAttempts,
          preferredAudio: preferredAudioLanguage(prefs.audio.language),
        };
      },
    });
    unsubscribers.push(engine.subscribe((s) => playerStore.setState({ engine: s })));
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
