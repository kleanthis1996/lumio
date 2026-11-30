import { sanitizeStreams } from '../integrations/stremio/streams/sanitize';
import { expectedContent } from '../playback/content';
import { normalizeCandidates } from '../playback/normalize';
import { attemptOrder, rankCandidates, type FailureRecord } from '../playback/ranking';
import type { PlaybackCapabilities } from '../playback/types';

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
}

export interface PlannedSource {
  id: string;
  kind: string;
  url: string;
  label: string;
  detail: string;
  addonName: string;
  resolution: number | null;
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
    { maxResolution: 2160, preferHdr: true, hideNotWebReady: false, preferredAudio: preferred, originalFirst: preferred !== 'el', expected },
    isRecord(input.failures) ? (input.failures as Record<string, FailureRecord>) : {},
    undefined,
    typeof input.now === 'number' ? input.now : Date.now(),
  );
  const skipped: Record<string, number> = {};
  for (const r of ranked) if (!r.eligibility.eligible) for (const reason of r.eligibility.reasons.slice(0, 1)) skipped[reason.code] = (skipped[reason.code] ?? 0) + 1;
  const order: PlannedSource[] = attemptOrder(ranked, 30)
    .filter((r) => !!r.candidate.source.url)
    .map((r) => ({ id: r.candidate.id, kind: r.candidate.source.kind, url: r.candidate.source.url!, label: r.candidate.label, detail: r.candidate.detail, addonName: r.candidate.addonName, resolution: r.candidate.quality.resolution }));
  return JSON.stringify({ order, total: ranked.length, skipped });
}
