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

/** Downloads and parses one subtitle file (cached by URL, 8 s timeout, 2 MB cap). */
export function loadCues(url: string, fetcher: typeof fetch = fetch): Promise<Cue[]> {
  const hit = cache.get(url);
  if (hit) return hit;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const p = fetcher(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal })
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then(parseSubtitles)
    .finally(() => clearTimeout(timer));
  p.catch(() => cache.delete(url));
  cache.set(url, p);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
  return p;
}

/**
 * Tries candidates in order (at most `limit`), one at a time, and returns the first whose
 * timing fits the video — corrected when that is reliable. Unreachable or unfit files are
 * skipped. `skip` excludes files already tried ("Try other subtitles").
 */
export async function findFittingSubtitle(
  ranked: Subtitle[],
  durationSec: number,
  opts: { skip?: Set<string>; limit?: number; signal?: AbortSignal; fetcher?: typeof fetch } = {},
): Promise<LoadedSubtitle | null> {
  let tried = 0;
  for (const sub of ranked) {
    if (opts.signal?.aborted) return null;
    if (opts.skip?.has(sub.url)) continue;
    if (tried++ >= (opts.limit ?? 5)) break;
    try {
      const cues = await loadCues(sub.url, opts.fetcher);
      const timing = assessTiming(cues, durationSec);
      if (timing.ok) return { sub, cues: scaleCues(cues, timing.scale), timing };
    } catch {
      /* unreachable or unreadable: try the next one */
    }
  }
  return null;
}
