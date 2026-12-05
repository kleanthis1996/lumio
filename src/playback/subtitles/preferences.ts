import type { Subtitle } from '../../integrations/stremio/types';
import { languageName, toIso1 } from '../../i18n/languages';

/**
 * Subtitle language preferences: one ordered list per profile (synced with the profile's other
 * preferences). These are wishes, not promises: a language is used only when a subtitle in it is
 * actually available for the video.
 *
 *  - preferred languages: the user's ordered list (initially Greek, then English);
 *  - available languages: what this video's sources and add-ons really offer;
 *  - current subtitle: the file showing now (chosen automatically or by hand in the player);
 *  - off: subtitles disabled (`language: 'off'`), the list is kept for later.
 */

export const DEFAULT_SUBTITLE_LANGUAGES: readonly string[] = ['el', 'en'];
export const MAX_SUBTITLE_LANGUAGES = 8;

/** Language codes LUMIO can name (and so offer in the selector), ISO 639-1. */
export const isSupportedLanguage = (code: string) => languageName(code, 'en') !== null;

/** Valid, de-duplicated ISO 639-1 codes (regional forms such as pt-BR become pt), at most 8. */
export function normalizeLanguages(list: unknown): string[] {
  if (!Array.isArray(list)) return [...DEFAULT_SUBTITLE_LANGUAGES];
  const out: string[] = [];
  for (const v of list) {
    if (typeof v !== 'string') continue;
    const lower = v.trim().toLowerCase().replace('_', '-');
    let code = toIso1(lower);
    if (!isSupportedLanguage(code)) code = toIso1(lower.split('-')[0]);
    if (isSupportedLanguage(code) && !out.includes(code)) out.push(code);
    if (out.length >= MAX_SUBTITLE_LANGUAGES) break;
  }
  return out;
}

export interface SubtitleLanguagePrefs {
  /** 'off' = subtitles disabled; anything else = use `languages`. */
  language: string;
  languages: string[];
}

/**
 * Languages to look for, best first. Empty when subtitles are off, when the list is empty, or when
 * the video is declared to be spoken in the viewer's first language already (a Greek film for a
 * viewer whose first choice is Greek needs no Greek subtitles).
 */
export function subtitleOrder(prefs: SubtitleLanguagePrefs, declaredAudio: string[] = []): string[] {
  if (prefs.language === 'off' || !prefs.languages.length) return [];
  const audio = declaredAudio.map((l) => toIso1(l));
  if (audio.length && audio.includes(prefs.languages[0])) return [];
  return [...prefs.languages];
}

export interface SubtitleLanguageChoice {
  /** Language to use, or null for none. */
  wanted: string | null;
  /**
   * off: nothing wanted · preferred: the first choice is available · fallback: a later choice is
   * used because the earlier ones are not available · unavailable: none of the choices is available.
   */
  status: 'off' | 'preferred' | 'fallback' | 'unavailable';
}

/** The first preferred language that this video actually has subtitles in. */
export function chooseSubtitleLanguage(order: string[], available: Pick<Subtitle, 'lang'>[]): SubtitleLanguageChoice {
  if (!order.length) return { wanted: null, status: 'off' };
  const have = new Set(available.map((s) => toIso1(s.lang)));
  const i = order.findIndex((l) => have.has(l));
  if (i === -1) return { wanted: null, status: 'unavailable' };
  return { wanted: order[i], status: i === 0 ? 'preferred' : 'fallback' };
}

/* ------------------------------------------------------------------ editing the list */

export function addLanguage(list: string[], code: string): string[] {
  const c = toIso1(code);
  if (!isSupportedLanguage(c) || list.includes(c) || list.length >= MAX_SUBTITLE_LANGUAGES) return list;
  return [...list, c];
}

export function removeLanguage(list: string[], code: string): string[] {
  return list.filter((l) => l !== code);
}

/** Moves a language one place up (-1) or down (+1). */
export function moveLanguage(list: string[], code: string, by: -1 | 1): string[] {
  const i = list.indexOf(code);
  const j = i + by;
  if (i === -1 || j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** A language picked by hand in the player becomes the first choice (the rest keep their order). */
export function preferFirst(list: string[], code: string): string[] {
  const c = toIso1(code);
  if (!isSupportedLanguage(c)) return list;
  return [c, ...list.filter((l) => l !== c)].slice(0, MAX_SUBTITLE_LANGUAGES);
}

/** Languages for the selector: suggested ones first, then every other supported one A–Z. */
export const SUGGESTED_LANGUAGES = ['el', 'en', 'de', 'fr', 'es', 'it', 'pt', 'ar', 'tr', 'ru', 'ja', 'ko', 'zh', 'pl', 'nl', 'sv'] as const;
