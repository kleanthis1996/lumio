import type { AudioPref, SubtitlePref } from '../playback/tracks';
import { createStore, is } from './createStore';

export type Resolution = 2160 | 1080 | 720 | 480;
export type TvPreview = 'responsive' | '1080p' | '4k';
export type SubtitleSize = 'small' | 'medium' | 'large';
export type TextSize = 'standard' | 'large' | 'xlarge';
export type StartupAnimation = 'full' | 'short' | 'off';
export type TrailerMode = 'off' | 'muted' | 'sound';

export interface Preferences {
  playback: {
    maxResolution: Resolution;
    preferHdr: boolean;
    autoplayNextEpisode: boolean;
    /** Skip candidates the addon marks as not web-ready when using the browser engine. */
    hideNotWebReady: boolean;
    maxAttempts: number;
    /** Advanced: show a source list before playing instead of Smart Play. */
    manualSourceSelection: boolean;
  };
  subtitles: {
    language: SubtitlePref;
    size: SubtitleSize;
    background: boolean;
  };
  audio: {
    language: AudioPref;
  };
  appearance: {
    reduceMotion: boolean;
    textSize: TextSize;
    tvPreview: TvPreview;
    showRemoteOverlay: boolean;
    /** Brand intro on later launches (the very first launch always plays the full intro unless motion is reduced). */
    startupAnimation: StartupAnimation;
    startupSound: boolean;
    /** Trailer autoplay on the Home hero and focused titles. */
    trailers: TrailerMode;
  };
}

export const DEFAULT_PREFERENCES: Preferences = {
  playback: { maxResolution: 2160, preferHdr: true, autoplayNextEpisode: true, hideNotWebReady: true, maxAttempts: 3, manualSourceSelection: false },
  subtitles: { language: 'auto', size: 'large', background: true },
  audio: { language: 'auto' },
  appearance: { reduceMotion: false, textSize: 'standard', tvPreview: 'responsive', showRemoteOverlay: __DEV__, startupAnimation: 'short', startupSound: true, trailers: 'sound' },
};

function mergeSection<T extends object>(defaults: T, raw: unknown): T {
  if (!is.record(raw)) return defaults;
  const out = { ...defaults } as Record<string, unknown>;
  for (const [k, def] of Object.entries(defaults)) {
    const v = raw[k];
    if (typeof v === typeof def) out[k] = v;
  }
  return out as T;
}

const oneOf = <T extends string | number>(value: T, allowed: readonly T[], fallback: T): T => (allowed.includes(value) ? value : fallback);

export const preferencesStore = createStore<Preferences>(DEFAULT_PREFERENCES, {
  persist: {
    key: 'preferences',
    version: 2,
    pick: (s) => s,
    restore: (raw) => {
      if (!is.record(raw)) return null;
      const merged: Preferences = {
        playback: mergeSection(DEFAULT_PREFERENCES.playback, raw.playback),
        subtitles: mergeSection(DEFAULT_PREFERENCES.subtitles, raw.subtitles),
        audio: mergeSection(DEFAULT_PREFERENCES.audio, raw.audio),
        appearance: mergeSection(DEFAULT_PREFERENCES.appearance, raw.appearance),
      };
      merged.playback.maxResolution = oneOf(merged.playback.maxResolution, [2160, 1080, 720, 480], 2160);
      merged.playback.maxAttempts = Math.min(6, Math.max(1, Math.round(merged.playback.maxAttempts)));
      merged.subtitles.language = oneOf(merged.subtitles.language, ['auto', 'el', 'en', 'off'], 'auto');
      merged.subtitles.size = oneOf(merged.subtitles.size, ['small', 'medium', 'large'], 'large');
      merged.audio.language = oneOf(merged.audio.language, ['auto', 'el', 'en'], 'auto');
      merged.appearance.textSize = oneOf(merged.appearance.textSize, ['standard', 'large', 'xlarge'], 'standard');
      merged.appearance.startupAnimation = oneOf(merged.appearance.startupAnimation, ['full', 'short', 'off'], 'short');
      merged.appearance.trailers = oneOf(merged.appearance.trailers, ['off', 'muted', 'sound'], 'sound');
      merged.appearance.tvPreview = oneOf(merged.appearance.tvPreview, ['responsive', '1080p', '4k'], 'responsive');
      return merged;
    },
  },
});

export function setPreference<K extends keyof Preferences>(section: K, changes: Partial<Preferences[K]>) {
  preferencesStore.setState((s) => ({ [section]: { ...s[section], ...changes } }) as Partial<Preferences>);
}

export function resetPreferences() {
  preferencesStore.setState(DEFAULT_PREFERENCES);
}

export const TEXT_SCALE: Record<TextSize, number> = { standard: 1, large: 1.125, xlarge: 1.25 };
