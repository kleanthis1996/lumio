import { useMemo, useSyncExternalStore } from 'react';
import { BUDGETS, effectiveTier, lowerTier, type PerfBudget, type PerfMode } from '../performance/budget';
import { targetWidthPx, type ArtKind } from '../performance/images';
import { JankTracker, sampleFrames, summarizeFrames } from '../performance/jank';
import { Limiter } from '../performance/limiter';
import { browserSignals, classifyDevice, measureRefreshRate, parseNativeProfile, type DeviceSignals, type PerfTier, type TierDecision } from '../performance/profile';
import { resourceCache } from '../services/resource';
import { createLogger } from '../utils/logger';
import { createStore, is } from './createStore';

const log = createLogger('performance');

interface PerfState {
  signals: DeviceSignals;
  detected: TierDecision;
  mode: PerfMode;
  /** Lowered after sustained jank (session; kept as a hint for 7 days). */
  runtimeCap: PerfTier | null;
  runtimeCapAt: number;
  /** Lowered after an OS memory-pressure signal (session only). */
  memoryCap: PerfTier | null;
  tier: PerfTier;
  budget: PerfBudget;
  firstUsableMs: number | null;
  longTasks: number;
  jank: { bursts: number; janky: number; worstMs: number };
  memoryEvents: number;
}

const HINT_MS = 7 * 24 * 3600_000;
const isTier = (v: unknown): v is PerfTier => v === 'low' || v === 'mid' || v === 'high';
const initialSignals: DeviceSignals = { source: 'browser' };

export const perfStore = createStore<PerfState>(
  {
    signals: initialSignals,
    detected: classifyDevice(initialSignals),
    mode: 'auto',
    runtimeCap: null,
    runtimeCapAt: 0,
    memoryCap: null,
    tier: 'mid',
    budget: BUDGETS.mid,
    firstUsableMs: null,
    longTasks: 0,
    jank: { bursts: 0, janky: 0, worstMs: 0 },
    memoryEvents: 0,
  },
  {
    persist: {
      key: 'performance',
      version: 1,
      pick: (s) => ({ mode: s.mode, runtimeCap: s.runtimeCap, runtimeCapAt: s.runtimeCapAt }),
      restore: (raw) => {
        if (!is.record(raw)) return null;
        const mode: PerfMode = raw.mode === 'light' || raw.mode === 'rich' ? raw.mode : 'auto';
        const at = typeof raw.runtimeCapAt === 'number' ? raw.runtimeCapAt : 0;
        const fresh = isTier(raw.runtimeCap) && Date.now() - at < HINT_MS;
        return { mode, runtimeCap: fresh ? (raw.runtimeCap as PerfTier) : null, runtimeCapAt: fresh ? at : 0 };
      },
    },
  },
);

/** Shared by every catalog request (see hooks/useCatalog). */
export const catalogLimiter = new Limiter(BUDGETS.mid.catalogConcurrency);

function recompute() {
  const s = perfStore.getState();
  const tier = effectiveTier(s.detected.tier, s.mode, s.runtimeCap, s.memoryCap);
  const budget = BUDGETS[tier];
  if (tier !== s.tier || budget !== s.budget) perfStore.setState({ tier, budget });
  catalogLimiter.setConcurrency(budget.catalogConcurrency);
  resourceCache.setMaxIdle(budget.cacheEntries);
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.perf = tier;
    document.documentElement.dataset.effects = budget.effects;
  }
  bumpGeometry();
}

/* ---------------------------------------------------------------- artwork sizes */

let geometryVersion = 0;
const geometryListeners = new Set<() => void>();
const subscribeGeometry = (cb: () => void) => {
  geometryListeners.add(cb);
  return () => {
    geometryListeners.delete(cb);
  };
};
const getGeometry = () => geometryVersion;
function bumpGeometry() {
  geometryVersion++;
  geometryListeners.forEach((l) => l());
}
const ART_REM: Record<ArtKind, number> = { poster: 13.5, landscape: 25, backdrop: 120 };

/** Device-pixel width to request for artwork of this kind, within the tier's budget. */
export function artWidth(kind: ArtKind): number {
  const b = perfStore.getState().budget;
  const cap = kind === 'poster' ? b.maxPosterPx : kind === 'landscape' ? b.maxLandscapePx : b.maxBackdropPx;
  if (typeof document === 'undefined') return cap;
  const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const stage = document.querySelector<HTMLElement>('.stage--fixed');
  const scale = stage && stage.offsetWidth ? stage.getBoundingClientRect().width / stage.offsetWidth : 1;
  const rem = kind === 'backdrop' ? window.innerWidth / rootPx : ART_REM[kind];
  return targetWidthPx(rem, rootPx, window.devicePixelRatio || 1, scale, cap);
}

/** Re-renders when the tier or the window geometry changes. */
export function useArtWidth(kind: ArtKind): number {
  const v = useSyncExternalStore(subscribeGeometry, getGeometry, getGeometry);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- v invalidates the measurement
  return useMemo(() => artWidth(kind), [kind, v]);
}

/* ---------------------------------------------------------------- actions */

export const perfActions = {
  setMode(mode: PerfMode) {
    // Choosing a mode explicitly also forgets an automatic downgrade.
    perfStore.setState({ mode, runtimeCap: null, runtimeCapAt: 0 });
    recompute();
  },

  /** OS says memory is low (Android onTrimMemory) or the page detected pressure. */
  memoryPressure(level: 'moderate' | 'critical') {
    const s = perfStore.getState();
    resourceCache.trim(level === 'critical' ? 0 : Math.floor(s.budget.cacheEntries / 2));
    perfStore.setState({ memoryEvents: s.memoryEvents + 1, memoryCap: level === 'critical' ? 'low' : s.memoryCap ?? lowerTier(s.tier) });
    log.info(`memory pressure (${level}): caches trimmed, tier ${perfStore.getState().tier}`);
    recompute();
  },

  markFirstUsable() {
    if (perfStore.getState().firstUsableMs !== null || typeof performance === 'undefined') return;
    const ms = Math.round(performance.now());
    perfStore.setState({ firstUsableMs: ms });
    try {
      performance.mark('lumio:first-usable');
    } catch {
      /* older engines */
    }
  },
};

/** Window frame statistics from the Android host (JankStats), when available. Pulled on demand. */
export function nativeFrameStats(): { frames: number; janky: number } | null {
  try {
    const host = (window as unknown as { LumioNative?: { getFrameStats?: () => string } }).LumioNative;
    const raw = host?.getFrameStats ? (JSON.parse(host.getFrameStats()) as Record<string, unknown>) : null;
    if (!raw || typeof raw.frames !== 'number' || typeof raw.janky !== 'number') return null;
    return { frames: raw.frames, janky: raw.janky };
  } catch {
    return null;
  }
}

export const selectBudget = (s: PerfState) => s.budget;
export const selectTier = (s: PerfState) => s.tier;

/* ---------------------------------------------------------------- start-up */

type NativeHost = { LumioNative?: { getDeviceProfile?: () => string }; __lumioNativeAppEvent?: (json: string) => void };

let installed = false;

/** Detect the device, apply the budget and start the (input-driven) smoothness check. */
export function installPerformance(target: NativeHost & Window = window as NativeHost & Window) {
  if (installed) return;
  installed = true;

  let signals: DeviceSignals | null = null;
  try {
    const json = target.LumioNative?.getDeviceProfile?.();
    if (typeof json === 'string') signals = parseNativeProfile(json);
  } catch {
    signals = null;
  }
  signals ??= browserSignals();
  perfStore.setState({ signals, detected: classifyDevice(signals) });
  recompute();

  // App-level events from the Android host (memory pressure). Validated like everything else.
  target.__lumioNativeAppEvent = (json: string) => {
    try {
      const e = JSON.parse(json) as { type?: unknown; level?: unknown };
      if (e.type === 'memory') perfActions.memoryPressure(e.level === 'critical' ? 'critical' : 'moderate');
    } catch {
      /* ignore malformed */
    }
  };

  // Measure the refresh rate once, at idle, when the host did not report it.
  const idle = (fn: () => void) => ('requestIdleCallback' in target ? target.requestIdleCallback(fn, { timeout: 3000 }) : setTimeout(fn, 1500));
  if (!signals.refreshHz) {
    idle(() => {
      void measureRefreshRate().then((hz) => {
        if (hz) perfStore.setState({ signals: { ...perfStore.getState().signals, refreshHz: hz } });
      });
    });
  }

  // Long tasks (> 50 ms blocking the main thread), where the engine reports them.
  try {
    const po = new PerformanceObserver((list) => perfStore.setState({ longTasks: perfStore.getState().longTasks + list.getEntries().length }));
    po.observe({ type: 'longtask', buffered: true });
  } catch {
    /* unsupported */
  }

  // Smoothness: sample frames only for ~1 s after remote input, at most once every 3 s.
  const tracker = new JankTracker();
  let sampling = false;
  let lastSample = 0;
  target.addEventListener(
    'keydown',
    () => {
      const now = performance.now();
      if (sampling || now - lastSample < 3000 || document.visibilityState !== 'visible') return;
      sampling = true;
      lastSample = now;
      void sampleFrames(1000).then((deltas) => {
        sampling = false;
        const hz = perfStore.getState().signals.refreshHz ?? 60;
        const struggling = tracker.add(summarizeFrames(deltas, 1000 / hz));
        perfStore.setState({ jank: { bursts: tracker.bursts, janky: tracker.jankyBursts, worstMs: Math.round(tracker.worstMs) } });
        const s = perfStore.getState();
        if (struggling && s.mode === 'auto' && s.tier !== 'low') {
          perfStore.setState({ runtimeCap: lowerTier(s.tier), runtimeCapAt: Date.now() });
          log.info(`sustained slow frames: lighter effects (${perfStore.getState().runtimeCap})`);
          recompute();
        }
      });
    },
    { passive: true, capture: true },
  );

  // Hidden for a while (Home button, screen saver): keep only half of the idle cache.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') resourceCache.trim(Math.floor(perfStore.getState().budget.cacheEntries / 2));
  });
  target.addEventListener('resize', bumpGeometry);
}
