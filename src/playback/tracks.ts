import type { Subtitle } from '../integrations/stremio/types';
import type { AudioTrack } from './types';

/**
 * Audio / subtitle language preferences, independent from the interface language.
 * Nothing here guarantees availability: preferences only steer ranking and track choice
 * among what sources and addons actually declare.
 */

export type AudioPref = 'auto' | 'el' | 'en';
export type SubtitlePref = 'auto' | 'el' | 'en' | 'off';

const ALIASES: Record<string, string> = { ell: 'el', gre: 'el', gr: 'el', eng: 'en', spa: 'es', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', ita: 'it', por: 'pt', rus: 'ru', tur: 'tr' };

/** Normalise ISO 639-2 / common codes to ISO 639-1 ('ell' → 'el'). */
export function toIso1(code: string | undefined): string {
  const c = (code ?? '').toLowerCase().trim();
  return ALIASES[c] ?? c;
}

/** Audio preference used for ranking; 'auto' means no language preference. */
export function preferredAudioLanguage(pref: AudioPref): string | null {
  return pref === 'auto' ? null : pref;
}

/**
 * Which subtitle language to show, if any.
 * - 'off' → none; 'el' / 'en' → that language.
 * - 'auto' → the interface language when the audio is (declared or likely) in another language.
 *   With a Greek interface and undeclared audio, Greek subtitles are wanted; with an English
 *   interface and undeclared audio, none.
 */
export function wantedSubtitleLanguage(pref: SubtitlePref, appLocale: string, declaredAudio: string[]): string | null {
  if (pref === 'off') return null;
  if (pref !== 'auto') return pref;
  if (declaredAudio.includes(appLocale)) return null;
  if (declaredAudio.length === 0) return appLocale === 'en' ? null : appLocale;
  return appLocale;
}

export interface SubtitleChoice {
  subtitle: Subtitle | null;
  wanted: string | null;
  status: 'off' | 'matched' | 'unavailable';
}

/** Pick the first subtitle in the wanted language; never silently substitutes another language. */
export function pickSubtitle(subtitles: Subtitle[], wanted: string | null): SubtitleChoice {
  if (!wanted) return { subtitle: null, wanted: null, status: 'off' };
  const match = subtitles.find((s) => toIso1(s.lang) === wanted);
  return match ? { subtitle: match, wanted, status: 'matched' } : { subtitle: null, wanted, status: 'unavailable' };
}

export interface AudioDecision {
  /** The track that should be playing (null when the stream reports no tracks). */
  track: AudioTrack | null;
  /** Why it was chosen. */
  reason: 'manual' | 'preferred' | 'fallback' | 'stream-default' | 'none';
  /** True when the track has to be switched (it is not the one playing now). */
  switchNeeded: boolean;
}

/**
 * Which audio track should play, among the tracks the stream really has (never another one):
 *  1. the language the viewer picked by hand for this title (kept across sources and sessions);
 *  2. the preferred language (English by default);
 *  3. English, then the app language (sensible fallbacks for a Greek/English household);
 *  4. otherwise the stream's own default track (usually the original language).
 * `preferred = null` ("Original") skips 2-3 and keeps the stream's default.
 */
export function chooseAudioTrack(tracks: AudioTrack[], opts: { preferred: string | null; manual?: string | null; appLocale: string }): AudioDecision {
  if (tracks.length === 0) return { track: null, reason: 'none', switchNeeded: false };
  const current = tracks.find((t) => t.selected) ?? tracks[0];
  const byLang = (lang: string | null | undefined) => (lang ? tracks.find((t) => toIso1(t.language) === lang) : undefined);
  const decide = (track: AudioTrack, reason: AudioDecision['reason']): AudioDecision => ({ track, reason, switchNeeded: !track.selected });
  const manual = byLang(opts.manual);
  if (manual) return decide(manual, 'manual');
  if (opts.preferred) {
    const preferred = byLang(opts.preferred);
    if (preferred) return decide(preferred, 'preferred');
    for (const lang of ['en', opts.appLocale]) {
      const t = byLang(lang);
      if (t) return decide(t, 'fallback');
    }
  }
  return { track: current, reason: 'stream-default', switchNeeded: false };
}

/** Languages in the order the native player should prefer them (Media3 preferred audio languages). */
export function audioLanguageOrder(preferred: string | null, appLocale: string, manual?: string | null): string[] {
  const order = [manual, preferred, ...(preferred ? ['en', appLocale] : [])].filter((x): x is string => !!x);
  return [...new Set(order)];
}

/**
 * Choose the audio track matching the preference among the tracks the stream really has.
 * Returns null when there is no preference, no match, or the matching track is already selected.
 */
export function pickAudioTrack(tracks: AudioTrack[], preferred: string | null): AudioTrack | null {
  if (!preferred || tracks.length < 2) return null;
  const match = tracks.find((t) => toIso1(t.language) === preferred);
  if (!match || match.selected) return null;
  return match;
}

export interface SubtitleMenuItem {
  sub: Subtitle;
  /** "Greek", or "Greek 2" when several files share the language. */
  label: string;
  /** Where it comes from: the addon's name, or `inVideo` for subtitles inside the stream. */
  source: string;
}

/**
 * The subtitle list shown to the viewer: duplicates (same file) removed, the preferred language
 * first, then the app language, then the rest alphabetically; options of one language numbered.
 */
export function subtitleMenu(
  subtitles: Subtitle[],
  opts: { preferred: string | null; appLocale: string; embeddedUrls: Set<string>; inVideo: string; languageName: (code: string) => string },
): SubtitleMenuItem[] {
  const seen = new Set<string>();
  const unique = subtitles.filter((x) => (seen.has(x.url) ? false : (seen.add(x.url), true)));
  const rank = (x: Subtitle) => (opts.preferred && toIso1(x.lang) === opts.preferred ? 0 : toIso1(x.lang) === opts.appLocale ? 1 : 2);
  const sorted = unique
    .map((x, i) => ({ x, i }))
    .sort((a, b) => rank(a.x) - rank(b.x) || opts.languageName(a.x.lang).localeCompare(opts.languageName(b.x.lang)) || a.i - b.i)
    .map(({ x }) => x);
  const total = new Map<string, number>();
  sorted.forEach((x) => total.set(toIso1(x.lang), (total.get(toIso1(x.lang)) ?? 0) + 1));
  const count = new Map<string, number>();
  return sorted.map((x) => {
    const key = toIso1(x.lang);
    const n = (count.get(key) ?? 0) + 1;
    count.set(key, n);
    const name = opts.languageName(x.lang);
    return { sub: x, label: (total.get(key) ?? 0) > 1 ? `${name} ${n}` : name, source: opts.embeddedUrls.has(x.url) ? opts.inVideo : x.addonName };
  });
}
