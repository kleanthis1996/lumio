import type { PerfTier } from './profile';

/**
 * What each tier is allowed to do at once. Design, layout and features are identical on every
 * tier; only the amount of work changes.
 */
export interface PerfBudget {
  tier: PerfTier;
  /** Upper bound for artwork widths in device pixels (the actual size on screen decides first). */
  maxPosterPx: number;
  maxLandscapePx: number;
  maxBackdropPx: number;
  /** Cards per row loaded eagerly (high fetch priority); the rest are lazy. */
  eagerCards: number;
  /** Home rows that load immediately; later rows load as they approach the screen. */
  eagerRows: number;
  /** Cards rendered per row at first; more are added as focus approaches the end. */
  rowWindow: number;
  /** Concurrent catalog requests across all addons. */
  catalogConcurrency: number;
  /** Decorative effects: 'rich' = everything, 'standard' = no blur / looping decorations, 'minimal' = also no entrance animations or glow. */
  effects: 'rich' | 'standard' | 'minimal';
  /** Fetch rarely used screens' code in idle time after start-up. */
  prefetchScreens: boolean;
  /** Remote-data cache entries kept when nothing on screen uses them. */
  cacheEntries: number;
}

export const BUDGETS: Record<PerfTier, PerfBudget> = {
  low: {
    tier: 'low',
    maxPosterPx: 185,
    maxLandscapePx: 500,
    maxBackdropPx: 1280,
    eagerCards: 4,
    eagerRows: 2,
    rowWindow: 14,
    catalogConcurrency: 2,
    effects: 'minimal',
    prefetchScreens: false,
    cacheEntries: 30,
  },
  mid: {
    tier: 'mid',
    maxPosterPx: 342,
    maxLandscapePx: 780,
    maxBackdropPx: 1920,
    eagerCards: 6,
    eagerRows: 4,
    rowWindow: 24,
    catalogConcurrency: 4,
    effects: 'standard',
    prefetchScreens: true,
    cacheEntries: 80,
  },
  high: {
    tier: 'high',
    maxPosterPx: 500,
    maxLandscapePx: 1280,
    maxBackdropPx: 3840,
    eagerCards: 8,
    eagerRows: 6,
    rowWindow: 40,
    catalogConcurrency: 6,
    effects: 'rich',
    prefetchScreens: true,
    cacheEntries: 160,
  },
};

const ORDER: PerfTier[] = ['low', 'mid', 'high'];
export const lowerTier = (t: PerfTier): PerfTier => ORDER[Math.max(0, ORDER.indexOf(t) - 1)];
export const minTier = (a: PerfTier, b: PerfTier): PerfTier => (ORDER.indexOf(a) <= ORDER.indexOf(b) ? a : b);

export type PerfMode = 'auto' | 'light' | 'rich';

/**
 * Effective tier = detected tier, lowered by runtime evidence (sustained jank, memory pressure),
 * then the user's choice: "light" forces low; "rich" asks for high but never overrides memory
 * pressure, which protects the app from being killed.
 */
export function effectiveTier(detected: PerfTier, mode: PerfMode, runtimeCap: PerfTier | null, memoryCap: PerfTier | null): PerfTier {
  let tier = detected;
  if (mode === 'light') tier = 'low';
  else if (mode === 'rich') tier = 'high';
  else if (runtimeCap) tier = minTier(tier, runtimeCap);
  if (memoryCap) tier = minTier(tier, memoryCap);
  return tier;
}
