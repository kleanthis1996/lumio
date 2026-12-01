import type { Subtitle } from '../../integrations/stremio/types';
import { toIso1 } from '../tracks';
import { parseSubtitles, type Cue } from './cues';

/**
 * Smart subtitle discovery: among every subtitle the installed addons (and the stream itself)
 * offer, find one that fits *this* video, check its timing against the video, and correct the
 * one mismatch that can be corrected reliably. Runs in the background after playback has
 * started; nothing here blocks or restarts the player.
 */

/** Frame-rate mismatch: subtitles timed for a 23.976 fps release shown on a 25 fps (PAL) video run 4 % too long. */
export const PAL_FIX = 23.976 / 25;

export interface Timing {
  ok: boolean;
  /** Multiply every time by this (1 = unchanged). */
  scale: number;
  reason: 'ok' | 'fps-corrected' | 'too-few-lines' | 'longer-than-video' | 'too-short-for-video' | 'starts-too-late';
}

/**
 * Checks subtitle timing against the video's duration. Rules that only reject what is
 * clearly wrong (credits make the last line end well before the video does):
 *  - fewer than 10 lines → not a real subtitle;
 *  - first line after the middle of the video → another cut / episode;
 *  - lines continuing far past the end → a 23.976 ↔ 25 fps mismatch if dividing by 1.0427 fits
 *    (then corrected), otherwise another cut;
 *  - last line before 40 % of the video → another cut / episode.
 */
export function assessTiming(cues: Cue[], durationSec: number): Timing {
  if (cues.length < 10) return { ok: false, scale: 1, reason: 'too-few-lines' };
  if (!(durationSec > 0)) return { ok: true, scale: 1, reason: 'ok' };
  const first = cues[0].start;
  const last = cues.reduce((m, c) => Math.max(m, c.end), 0);
  if (first > durationSec * 0.5) return { ok: false, scale: 1, reason: 'starts-too-late' };
  if (last > durationSec * 1.01 + 20) {
    if (last * PAL_FIX <= durationSec + 20 && last * PAL_FIX >= durationSec * 0.75) return { ok: true, scale: PAL_FIX, reason: 'fps-corrected' };
    return { ok: false, scale: 1, reason: 'longer-than-video' };
  }
  if (last < durationSec * 0.4) return { ok: false, scale: 1, reason: 'too-short-for-video' };
  return { ok: true, scale: 1, reason: 'ok' };
}

export function scaleCues(cues: Cue[], scale: number, offset = 0): Cue[] {
  if (scale === 1 && offset === 0) return cues;
  return cues.map((c) => ({ start: c.start * scale + offset, end: c.end * scale + offset, text: c.text }));
}

const tokens = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .replace(/\.[a-z0-9]{2,4}$/, '')
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length > 1 && !/^(the|and|of|a|mkv|mp4|srt|vtt)$/.test(t)),
  );

/** How much a subtitle's name/id shares with the video file's name (release group, source, resolution…). */
export function releaseSimilarity(subtitleName: string, filename: string | undefined): number {
  if (!filename) return 0;
  const a = tokens(subtitleName);
  const b = tokens(filename);
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return shared / Math.min(a.size, b.size);
}

/**
 * Subtitles in the wanted language, best first:
 *  1. those the stream itself carries (made for this very file);
 *  2. names sharing the release name with the video file;
 *  3. the providers' own order (OpenSubtitles lists hash/size matches first).
 * Duplicates (same file) are removed.
 */
export function rankSubtitles(subs: Subtitle[], wanted: string, ctx: { embeddedUrls: Set<string>; filename?: string }): Subtitle[] {
  const seen = new Set<string>();
  return subs
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => toIso1(s.lang) === wanted && !seen.has(s.url) && (seen.add(s.url), true))
    .map(({ s, i }) => ({ s, i, score: (ctx.embeddedUrls.has(s.url) ? 10 : 0) + releaseSimilarity(`${s.id} ${decodeURIComponent(s.url.split('/').pop() ?? '')}`, ctx.filename) * 3 }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map(({ s }) => s);
}

/* ------------------------------------------------------------------ loading (bounded, cached) */

export interface LoadedSubtitle {
  sub: Subtitle;
  cues: Cue[];
  timing: Timing;
}

const cache = new Map<string, Promise<Cue[]>>();
const CACHE_MAX = 24;
const TIMEOUT_MS = 8000;

/**
 * Subtitle files are often not UTF-8: Greek ones are usually Windows-1253 (or ISO-8859-7),
 * Western ones Windows-1252. Reads UTF-8 / UTF-16 when the file says so, otherwise the
 * language's usual legacy encoding, so Greek letters never turn into symbols.
 */
export function decodeSubtitleText(bytes: Uint8Array, lang?: string): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new globalThis.TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new globalThis.TextDecoder('utf-16be').decode(bytes.subarray(2));
  try {
    return new globalThis.TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    const iso1 = lang ? toIso1(lang) : '';
    const legacy = iso1 === 'el' ? 'windows-1253' : iso1 === 'ru' || iso1 === 'bg' || iso1 === 'sr' || iso1 === 'uk' ? 'windows-1251' : iso1 === 'tr' ? 'windows-1254' : iso1 === 'ar' ? 'windows-1256' : iso1 === 'he' ? 'windows-1255' : ['pl', 'cs', 'hu', 'ro', 'hr', 'sk', 'sl'].includes(iso1) ? 'windows-1250' : 'windows-1252';
    try {
      return new globalThis.TextDecoder(legacy).decode(bytes);
    } catch {
      return new globalThis.TextDecoder('utf-8').decode(bytes);
    }
  }
}

/** Downloads and parses one subtitle file (cached by URL, 8 s timeout, 2 MB cap). */
export function loadCues(url: string, fetcher: typeof fetch = fetch, lang?: string): Promise<Cue[]> {
  const hit = cache.get(url);
  if (hit) return hit;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const p = fetcher(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal })
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((buf) => parseSubtitles(decodeSubtitleText(new Uint8Array(buf.byteLength > 2_000_000 ? buf.slice(0, 2_000_000) : buf), lang)))
    .finally(() => clearTimeout(timer));
  p.catch(() => cache.delete(url));
  cache.set(url, p);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
  return p;
}

/** Files checked at the same time (fast on TVs, gentle on the subtitle sites). */
const BATCH = 3;

/**
 * Tries candidates in rank order (at most `limit`, default 10), a few at a time, and returns the
 * best-ranked one whose timing fits the video — corrected when that is reliable. Unreachable or
 * unfit files are skipped. `skip` excludes files already tried ("Try other subtitles").
 */
export async function findFittingSubtitle(
  ranked: Subtitle[],
  durationSec: number,
  opts: { skip?: Set<string>; limit?: number; signal?: AbortSignal; fetcher?: typeof fetch } = {},
): Promise<LoadedSubtitle | null> {
  const todo = ranked.filter((s) => !opts.skip?.has(s.url)).slice(0, opts.limit ?? 10);
  for (let i = 0; i < todo.length; i += BATCH) {
    if (opts.signal?.aborted) return null;
    const batch = todo.slice(i, i + BATCH);
    const results = await Promise.all(
      batch.map(async (sub) => {
        try {
          const cues = await loadCues(sub.url, opts.fetcher, sub.lang);
          const timing = assessTiming(cues, durationSec);
          return timing.ok ? { sub, cues: scaleCues(cues, timing.scale), timing } : null;
        } catch {
          return null; // unreachable or unreadable: the next one
        }
      }),
    );
    const hit = results.find((r) => r !== null);
    if (hit) return hit;
  }
  return null;
}
