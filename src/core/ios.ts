import { sanitizeStreams } from '../integrations/stremio/streams/sanitize';
import { expectedContent } from '../playback/content';
import { normalizeCandidates } from '../playback/normalize';
import { attemptOrder, rankCandidates, type FailureRecord } from '../playback/ranking';
import { assessTiming, rankSubtitles, scaleCues } from '../playback/subtitles/discovery';
import { parseSubtitles } from '../playback/subtitles/cues';
import { toIso1, wantedSubtitleLanguage, type SubtitlePref } from '../playback/tracks';
import type { PlaybackCapabilities } from '../playback/types';
import type { Subtitle } from '../integrations/stremio/types';

/**
 * The iOS app's door into the shared rules: plain JSON text in, JSON text out, so the Swift side
 * needs no knowledge of the TypeScript types and JavaScriptCore needs no fetch, URL or timers.
 */

/** What Apple's player (AVPlayer) plays on iPhone and iPad. MKV waits for the MKV engine. */
export const IOS_AVPLAYER_CAPS: PlaybackCapabilities = {
  engineId: 'avplayer',
  displayName: 'Apple player',
  simulated: false,
  sourceKinds: ['http', 'hls'],
  containers: ['mp4', 'mov', 'm3u8'],
  uncertainContainers: ['ts'],
  videoCodecs: ['h264', 'hevc'],
  audioCodecs: ['aac', 'ac3', 'eac3', 'atmos', 'mp3'],
  hdr: true,
  // A native player has no browser rules (CORS), so "not web ready" sources can still play.
  requiresWebReady: false,
  subtitles: true,
};

export interface PlanInput {
  /** One entry per addon, `raw` being the addon's reply to /stream/… as it arrived. */
  results: { addonId: string; addonName: string; raw: unknown }[];
  meta: { name?: string; year?: number; runtime?: string; language?: string; type?: string };
  video: { season?: number; episode?: number } | null;
  /** ISO 639-1 the viewer prefers ('el', 'en'). */
  preferredAudio?: string | null;
  failures?: Record<string, FailureRecord>;
  now?: number;
  /** Highest picture height to choose (Settings → Stream quality); 2160 when not set. */
  maxResolution?: number;
}

export interface PlannedSource {
  id: string;
  kind: string;
  url: string;
  label: string;
  detail: string;
  addonName: string;
  resolution: number | null;
  /** For subtitle addons (OpenSubtitles matches by hash and size) and release-name matching. */
  filename?: string;
  videoHash?: string;
  videoSize?: number;
  /** Declared audio languages (ISO 639-1). */
  languages: string[];
  /** Subtitles the stream itself carries. */
  subtitles: { id: string; url: string; lang: string }[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Sources to try, best first (only ones Apple's player can open), plus how many were left out and why. */
export function planSources(inputJson: string): string {
  let input: PlanInput;
  try {
    input = JSON.parse(inputJson) as PlanInput;
  } catch {
    return JSON.stringify({ order: [], total: 0, skipped: {} });
  }
  const results = (Array.isArray(input.results) ? input.results : []).filter(isRecord).map((r) => ({
    addonId: String(r.addonId ?? ''),
    addonName: String(r.addonName ?? 'Addon'),
    streams: sanitizeStreams(r.raw),
  }));
  const meta = isRecord(input.meta) ? input.meta : {};
  const expected = expectedContent(
    { name: typeof meta.name === 'string' ? meta.name : '', year: typeof meta.year === 'number' ? meta.year : undefined, runtime: typeof meta.runtime === 'string' ? meta.runtime : undefined, language: typeof meta.language === 'string' ? meta.language : undefined, type: typeof meta.type === 'string' ? meta.type : 'movie' } as never,
    isRecord(input.video) ? (input.video as never) : null,
  );
  const preferred = typeof input.preferredAudio === 'string' ? input.preferredAudio : 'en';
  const ranked = rankCandidates(
    normalizeCandidates(results),
    IOS_AVPLAYER_CAPS,
    { maxResolution: [2160, 1080, 720].includes(input.maxResolution as number) ? (input.maxResolution as number) : 2160, preferHdr: true, hideNotWebReady: false, preferredAudio: preferred, originalFirst: preferred !== 'el', expected },
    isRecord(input.failures) ? (input.failures as Record<string, FailureRecord>) : {},
    undefined,
    typeof input.now === 'number' ? input.now : Date.now(),
  );
  const skipped: Record<string, number> = {};
  for (const r of ranked) if (!r.eligibility.eligible) for (const reason of r.eligibility.reasons.slice(0, 1)) skipped[reason.code] = (skipped[reason.code] ?? 0) + 1;
  const order: PlannedSource[] = attemptOrder(ranked, 30)
    .filter((r) => !!r.candidate.source.url)
    .map((r) => ({ id: r.candidate.id, kind: r.candidate.source.kind, url: r.candidate.source.url!, label: r.candidate.label, detail: r.candidate.detail, addonName: r.candidate.addonName,
      resolution: r.candidate.quality.resolution,
      filename: r.candidate.filename,
      videoHash: r.candidate.videoHash,
      videoSize: r.candidate.videoSize,
      languages: r.candidate.quality.languages,
      subtitles: r.candidate.embeddedSubtitles,
    }));
  return JSON.stringify({ order, total: ranked.length, skipped });
}

/* ------------------------------------------------------------------ subtitles */

export interface SubtitlePlanInput {
  /** Already checked by the app: https links only. */
  subtitles: { id: string; url: string; lang: string; addonId?: string; addonName?: string }[];
  /** The stream's own subtitles (made for this very file). */
  embedded: { id: string; url: string; lang: string }[];
  preference: SubtitlePref;
  appLanguage: string;
  declaredAudio: string[];
  filename?: string;
}

/**
 * Which language to show (as on the TVs), the languages on offer, and for each language the
 * subtitles best first (the stream's own, then release-name matches, then the addons' order).
 */
export function planSubtitles(inputJson: string): string {
  let input: SubtitlePlanInput;
  try {
    input = JSON.parse(inputJson) as SubtitlePlanInput;
  } catch {
    return JSON.stringify({ wanted: null, languages: [], ranked: {} });
  }
  const clean = (list: unknown): Subtitle[] =>
    (Array.isArray(list) ? list : [])
      .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
      .filter((x) => typeof x.url === 'string' && /^https:\/\//.test(x.url) && typeof x.lang === 'string')
      .slice(0, 300)
      .map((x) => ({ id: String(x.id ?? x.url).slice(0, 120), url: String(x.url), lang: String(x.lang), addonId: String(x.addonId ?? 'stream'), addonName: String(x.addonName ?? '') }));
  const embedded = clean(input.embedded);
  const all = [...embedded, ...clean(input.subtitles)];
  const languages: string[] = [];
  for (const s of all) {
    const l = toIso1(s.lang);
    if (l && !languages.includes(l)) languages.push(l);
  }
  // Greek and English first, then the rest as offered.
  languages.sort((a, b) => (['el', 'en'].indexOf(a) + 1 || 9) - (['el', 'en'].indexOf(b) + 1 || 9));
  const ctx = { embeddedUrls: new Set(embedded.map((s) => s.url)), filename: input.filename };
  const ranked: Record<string, { id: string; url: string; lang: string }[]> = {};
  for (const l of languages) ranked[l] = rankSubtitles(all, l, ctx).slice(0, 15).map((s) => ({ id: s.id, url: s.url, lang: l }));
  const pref = (['auto', 'el', 'en', 'off'] as const).includes(input.preference) ? input.preference : 'auto';
  const wanted = wantedSubtitleLanguage(pref, input.appLanguage === 'en' ? 'en' : 'el', Array.isArray(input.declaredAudio) ? input.declaredAudio : []);
  return JSON.stringify({ wanted, languages, ranked });
}

/**
 * One downloaded subtitle file checked against the video's length (same rules as the TVs):
 * the timed lines, corrected for the 23.976 ↔ 25 fps mismatch when that is reliable, or ok=false.
 */
export function prepareSubtitle(text: string, durationSec: number): string {
  const cues = parseSubtitles(typeof text === 'string' ? text : '');
  const timing = assessTiming(cues, typeof durationSec === 'number' ? durationSec : 0);
  if (!timing.ok) return JSON.stringify({ ok: false, reason: timing.reason, cues: [] });
  return JSON.stringify({ ok: true, reason: timing.reason, cues: scaleCues(cues, timing.scale).map((c) => [Math.round(c.start * 1000) / 1000, Math.round(c.end * 1000) / 1000, c.text]) });
}
