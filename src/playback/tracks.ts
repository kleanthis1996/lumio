import type { Subtitle } from '../integrations/stremio/types';
import type { AudioRole, AudioTrack } from './types';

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
  reason: 'manual' | 'original' | 'preferred' | 'fallback' | 'stream-default' | 'none';
  /** True when the track has to be switched (it is not the one playing now). */
  switchNeeded: boolean;
}

const COMMENTARY = /\b(comment(ary|aire|ario)?s?|director'?s?|filmmakers?|cast|behind[- ]the[- ]scenes|making[- ]of|isolated (score|music)|music only)|σχόλι/i;
const DESCRIPTION = /\b(audio ?description|described|descriptive|visually impaired|for the blind|\bAD\b|DVS)|ακουστική περιγραφή/i;
const SUPPLEMENTARY = /\b(karaoke|sing[- ]?along|trivia|bonus|clean audio)/i;

/**
 * What a track is for: the declared role when the player reports one, refined by its label
 * ("Director's Commentary", "English AD", …). Labels win over a vague declared role.
 */
export function audioRoleOf(t: Pick<AudioTrack, 'role' | 'label'>): AudioRole {
  const label = t.label ?? '';
  if (t.role === 'commentary' || COMMENTARY.test(label)) return 'commentary';
  if (t.role === 'description' || DESCRIPTION.test(label)) return 'description';
  if (t.role === 'supplementary' || SUPPLEMENTARY.test(label)) return 'supplementary';
  return t.role === 'main' ? 'main' : 'unknown';
}

/** Tracks a viewer would normally choose between (no commentary / description / extras). */
export function isRegularAudio(t: AudioTrack, wantDescription = false): boolean {
  const role = audioRoleOf(t);
  return role === 'main' || role === 'unknown' || (wantDescription && role === 'description');
}

/** The track really playing: what the engine reports as active, else what it has selected. */
export function playingTrack(tracks: AudioTrack[]): AudioTrack | undefined {
  return tracks.find((t) => t.active) ?? tracks.find((t) => t.selected);
}

/**
 * Which audio track should play, among the tracks the stream really has (never another one):
 *  1. the language the viewer picked by hand for this title (kept across sources and sessions);
 *  2. the preferred language (English by default) — its *main* soundtrack;
 *  3. English main audio, then the stream's own default main track (usually the original
 *     language), then the app language, then any main track.
 * Commentary, extras and audio description are never chosen automatically (description only
 * when the viewer asked for it in Settings). Among several tracks in one language, the main /
 * default one wins, then the one with more channels.
 * `preferred = null` ("Original") keeps the stream's default main track.
 */
export function chooseAudioTrack(
  tracks: AudioTrack[],
  opts: { preferred: string | null; manual?: string | null; appLocale: string; wantDescription?: boolean; original?: string | null },
): AudioDecision {
  if (tracks.length === 0) return { track: null, reason: 'none', switchNeeded: false };
  const current = playingTrack(tracks) ?? tracks[0];
  const want = !!opts.wantDescription;
  // Only tracks this device can really play (a TrueHD/DTS track a box can't decode is never chosen).
  const playable = tracks.filter((t) => t.supported !== false);
  const pool = playable.filter((t) => isRegularAudio(t, want));
  // Ties between tracks of one language: declared main, the default flag, the full soundtrack
  // (5.1 before a stereo commentary nobody labelled), then file order; staying put only breaks exact ties.
  const score = (t: AudioTrack) =>
    (want && audioRoleOf(t) === 'description' ? 8 : 0) +
    (audioRoleOf(t) === 'main' ? 4 : 0) +
    (t.isDefault ? 2 : 0) +
    Math.min(8, t.channels ?? 2) / 10 -
    tracks.indexOf(t) / 1000 +
    (t === current ? 0.0001 : 0);
  const best = (list: AudioTrack[]) => [...list].sort((a, b) => score(b) - score(a))[0];
  const byLang = (lang: string | null | undefined, list = pool) => (lang ? best(list.filter((t) => toIso1(t.language) === lang)) : undefined);
  const decide = (track: AudioTrack, reason: AudioDecision['reason']): AudioDecision => ({ track, reason, switchNeeded: current.id !== track.id });

  // A language picked by hand ("en", or "en:commentary" when the viewer chose that on purpose).
  const [manualLang, manualRole] = (opts.manual ?? '').split(':');
  const manual = manualRole
    ? playable.find((t) => toIso1(t.language) === manualLang && audioRoleOf(t) === manualRole)
    : byLang(manualLang || null, pool.length ? pool : playable);
  if (manual) return decide(manual, 'manual');
  if (pool.length === 0) {
    // No playable main soundtrack at all: anything but commentary first; commentary only as the
    // very last resort (sound is better than silence) — the player then looks for another version.
    const fallback = best(playable.filter((t) => audioRoleOf(t) !== 'commentary')) ?? best(playable) ?? current;
    return decide(fallback, 'stream-default');
  }
  // The film's original soundtrack, when the metadata states the original language.
  const original = byLang(opts.original);
  if (original) return decide(original, 'original');
  if (opts.preferred) {
    const preferred = byLang(opts.preferred);
    if (preferred) return decide(preferred, 'preferred');
    const english = byLang('en');
    if (english) return decide(english, 'fallback');
  }
  const streamDefault = pool.find((t) => t.isDefault) ?? (pool.includes(current) ? current : undefined);
  if (streamDefault) return decide(streamDefault, opts.preferred ? 'fallback' : 'stream-default');
  const appLang = byLang(opts.appLocale);
  if (appLang) return decide(appLang, 'fallback');
  return decide(best(pool), 'fallback');
}

/**
 * The film's main soundtrack exists in the wanted language (or, failing a playable main track
 * in any language, at all) but this device can't play it. Returns that track, or null.
 * Used to try another version of the film instead of settling for a commentary.
 */
export function unplayableMainTrack(tracks: AudioTrack[], preferred: string | null, wantDescription = false): AudioTrack | null {
  const regular = tracks.filter((t) => isRegularAudio(t, wantDescription));
  const playable = regular.filter((t) => t.supported !== false);
  const blocked = regular.filter((t) => t.supported === false);
  if (!blocked.length) return null;
  if (preferred && !playable.some((t) => toIso1(t.language) === preferred)) return blocked.find((t) => toIso1(t.language) === preferred) ?? (playable.length ? null : blocked[0]);
  return playable.length ? null : blocked[0];
}

/** Friendly name of an audio format, for messages ("Dolby TrueHD"). */
export function audioCodecName(mime: string | undefined): string | null {
  if (!mime) return null;
  const m = mime.toLowerCase();
  if (m.includes('true-hd')) return 'Dolby TrueHD';
  if (m.includes('dts.hd') || m.includes('dts-hd')) return 'DTS-HD';
  if (m.includes('dts')) return 'DTS';
  if (m.includes('eac3')) return 'Dolby Digital Plus';
  if (m.includes('ac3')) return 'Dolby Digital';
  return null;
}

/** Languages in the order the native player should prefer them (Media3 preferred audio languages). */
export function audioLanguageOrder(preferred: string | null, appLocale: string, manual?: string | null, original?: string | null): string[] {
  const order = [manual?.split(':')[0], original, preferred, ...(preferred ? ['en', appLocale] : [])].filter((x): x is string => !!x);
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
