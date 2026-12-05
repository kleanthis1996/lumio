import type { AudioPref, SubtitlePref } from '../playback/tracks';
import { DEFAULT_SUBTITLE_LANGUAGES, isSupportedLanguage, normalizeLanguages } from '../playback/subtitles/preferences';
import { createStore, is } from './createStore';

export type Resolution = 2160 | 1080 | 720 | 480;
export type TvPreview = 'responsive' | '1080p' | '4k';
export type SubtitleSize = 'small' | 'medium' | 'large';
export type SubtitlePosition = 'lower' | 'standard' | 'higher';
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
    /** 'off' = subtitles disabled; 'auto' = use `languages`. ('el' / 'en' from older versions or the iPad app become the first language.) */
    language: SubtitlePref;
    /** Subtitle languages to look for, best first (ISO 639-1). See src/playback/subtitles/preferences.ts. */
    languages: string[];
    size: SubtitleSize;
    background: boolean;
    /** Distance of the subtitles from the bottom edge (see SUBTITLE_BOTTOM). */
    position: SubtitlePosition;
  };
  audio: {
    /** Preferred audio language (ISO 639-1), or 'auto' for the film's original. */
    language: AudioPref;
    /** Accessibility: prefer audio-description tracks when a film has one. */
    description: boolean;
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
  subtitles: { language: 'auto', languages: [...DEFAULT_SUBTITLE_LANGUAGES], size: 'large', background: true, position: 'standard' },
  // English first: the most widely available audio track; Greek or "Original" can be chosen.
  audio: { language: 'en', description: false },
  appearance: { reduceMotion: false, textSize: 'standard', tvPreview: 'responsive', showRemoteOverlay: __DEV__, startupAnimation: 'full', startupSound: true, trailers: 'sound' },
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

/** Validates stored preferences and migrates older versions (see the v3 note). */
export function restorePreferences(raw: unknown, version: number): Preferences | null {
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
  // v5: one ordered list of subtitle languages. A single language chosen before (or by the iPad
  // app, which still stores one) becomes the first choice of the list.
  const rawSubs = is.record(raw.subtitles) ? raw.subtitles : {};
  merged.subtitles.languages = Array.isArray(rawSubs.languages) ? normalizeLanguages(rawSubs.languages) : [...DEFAULT_SUBTITLE_LANGUAGES];
  if (merged.subtitles.language === 'el' || merged.subtitles.language === 'en') {
    const first = merged.subtitles.language;
    merged.subtitles.languages = [first, ...merged.subtitles.languages.filter((l) => l !== first)];
    merged.subtitles.language = 'auto';
  }
  merged.subtitles.size = oneOf(merged.subtitles.size, ['small', 'medium', 'large'], 'large');
  if (merged.audio.language !== 'auto' && !isSupportedLanguage(merged.audio.language)) merged.audio.language = 'en';
  // v3: English became the default audio language. Earlier versions stored the old default
  // ("auto") for everyone who never chose; those move to English. Greek/English choices stay.
  if (version < 3 && merged.audio.language === 'auto') merged.audio.language = 'en';
  merged.subtitles.position = oneOf(merged.subtitles.position, ['lower', 'standard', 'higher'], 'standard');
  merged.appearance.textSize = oneOf(merged.appearance.textSize, ['standard', 'large', 'xlarge'], 'standard');
  merged.appearance.startupAnimation = oneOf(merged.appearance.startupAnimation, ['full', 'short', 'off'], 'full');
  // v4: the full intro became the default on every launch (the short one felt cut off).
  if (version < 4 && merged.appearance.startupAnimation === 'short') merged.appearance.startupAnimation = 'full';
  merged.appearance.trailers = oneOf(merged.appearance.trailers, ['off', 'muted', 'sound'], 'sound');
  merged.appearance.tvPreview = oneOf(merged.appearance.tvPreview, ['responsive', '1080p', '4k'], 'responsive');
  return merged;
}

export const preferencesStore = createStore<Preferences>(DEFAULT_PREFERENCES, {
  persist: {
    key: 'preferences',
    version: 5,
    pick: (s) => s,
    restore: restorePreferences,
  },
});

export function setPreference<K extends keyof Preferences>(section: K, changes: Partial<Preferences[K]>) {
  preferencesStore.setState((s) => ({ [section]: { ...s[section], ...changes } }) as Partial<Preferences>);
}

export function resetPreferences() {
  preferencesStore.setState(DEFAULT_PREFERENCES);
}

/**
 * Subtitle bottom gap as a fraction of the picture height. "Standard" = just above the TV safe
 * area (5 %, overscan) with a visible gap — tuned on a real TV (12 % looked too high).
 */
export const SUBTITLE_BOTTOM: Record<SubtitlePosition, number> = { lower: 0.05, standard: 0.075, higher: 0.11 };
/** Subtitle text height as a fraction of the picture height (Media3's default is 0.0533). */
export const SUBTITLE_TEXT: Record<SubtitleSize, number> = { small: 0.045, medium: 0.055, large: 0.068 };

export const TEXT_SCALE: Record<TextSize, number> = { standard: 1, large: 1.125, xlarge: 1.25 };
