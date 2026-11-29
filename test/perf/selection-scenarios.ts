/**
 * Which source Smart Play would choose in the brief's scenarios, by ranking alone. Printed
 * as a table by `node scripts/bench-selection.mjs --scenarios`, so a run before and after a
 * change can be compared. (Behaviour during playback is covered by the unit tests.)
 */
import type { RawStream } from '../../src/integrations/stremio/types';
import { normalizeCandidates } from '../../src/playback/normalize';
import { rankCandidates, type RankingPreferences } from '../../src/playback/ranking';
import type { PlaybackCapabilities } from '../../src/playback/types';
import { NATIVE_CAPS, WEB_CAPS } from '../fixtures/caps';

const GB = 1024 ** 3;
const s = (name: string, file: string, sizeGb?: number): RawStream => ({
  url: `https://x.example/${encodeURIComponent(file)}`,
  name,
  description: file,
  behaviorHints: { filename: file, ...(sizeGb ? { videoSize: Math.round(sizeGb * GB) } : {}) },
});
const movie = { title: 'Arrival', year: 2016, runtimeSec: 116 * 60, originalLanguage: 'en' };
const base: RankingPreferences = { maxResolution: 2160, preferHdr: true, hideNotWebReady: true, preferredAudio: 'en' };

export const SCENARIOS: { id: string; name: string; streams: RawStream[]; caps?: PlaybackCapabilities; prefs?: Partial<RankingPreferences> & Record<string, unknown>; expect: string }[] = [
  {
    id: '1', name: 'Several resolutions, all fine', expect: '2160p',
    streams: [s('720p', 'Arrival.2016.720p.BluRay.x264.mkv', 4), s('1080p', 'Arrival.2016.1080p.BluRay.x264.mkv', 10), s('2160p', 'Arrival.2016.2160p.UHD.BluRay.HDR10.HEVC.mkv', 25)],
  },
  {
    id: '2', name: '4K that kept buffering vs stable 1080p', expect: '1080p',
    streams: [s('2160p', 'Arrival.2016.2160p.WEB-DL.HDR.HEVC.mkv', 18), s('1080p', 'Arrival.2016.1080p.WEB-DL.x264.mkv', 6)],
    prefs: { stability: { [`http:@2160`]: { rebuffers: 6, bufferingMs: 40000, playedMs: 300000, lastAt: Date.now() } } },
  },
  {
    id: '3', name: "Director's commentary version vs normal", expect: '1080p',
    streams: [s('2160p', "Arrival.2016.Director's.Commentary.2160p.HEVC.mkv", 20), s('1080p', 'Arrival.2016.1080p.BluRay.x264.mkv', 10)],
  },
  {
    id: '3b', name: 'Bonus features vs the film', expect: '720p',
    streams: [s('1080p', 'Arrival.2016.Featurettes.Behind.The.Scenes.1080p.mkv', 3), s('720p', 'Arrival.2016.720p.BluRay.x264.mkv', 4)],
  },
  {
    id: '3c', name: 'Film whose file also carries a commentary track (main film)', expect: '2160p',
    streams: [s('2160p', 'Arrival.2016.2160p.BluRay.REMUX.HEVC.TrueHD.Atmos.+.Commentary.mkv', 60), s('1080p', 'Arrival.2016.1080p.WEB-DL.x264.mkv', 6)],
  },
  {
    id: '3d', name: 'Another film with the same name (remake year)', expect: '1080p',
    streams: [s('2160p', 'Arrival.1996.2160p.WEB-DL.HEVC.mkv', 15), s('1080p', 'Arrival.2016.1080p.WEB-DL.x264.mkv', 6)],
  },
  {
    id: '3e', name: 'Series: wrong episode file', expect: '720p',
    streams: [s('1080p', 'Show.S01E03.1080p.WEB-DL.mkv', 2), s('720p', 'Show.S01E02.720p.WEB-DL.mkv', 1)],
    prefs: { expected: { title: 'Show', season: 1, episode: 2 } },
  },
  {
    id: '7', name: 'Unsupported video codec (AV1 on a box without it)', expect: '1080p',
    streams: [s('2160p', 'Arrival.2016.2160p.WEB-DL.AV1.mkv', 8), s('1080p', 'Arrival.2016.1080p.WEB-DL.x264.mkv', 6)],
    caps: { ...NATIVE_CAPS, videoCodecs: ['h264', 'hevc'], codecsAuthoritative: true },
  },
  {
    id: '8', name: 'Bitrate above the measured connection (60 GB remux, 25 Mbit/s)', expect: '1080p',
    streams: [s('2160p', 'Arrival.2016.2160p.BluRay.REMUX.HEVC.mkv', 60), s('1080p', 'Arrival.2016.1080p.WEB-DL.x264.mkv', 6)],
    prefs: { throughputBps: 25e6 },
  },
  {
    id: '11', name: 'Box that cannot decode 4K HEVC in hardware', expect: '1080p',
    streams: [s('2160p', 'Arrival.2016.2160p.WEB-DL.HEVC.mkv', 15), s('1080p', 'Arrival.2016.1080p.WEB-DL.HEVC.mkv', 5)],
    caps: { ...NATIVE_CAPS, maxDecode: { hevc: 1080, h264: 1080 } } as PlaybackCapabilities,
  },
  {
    id: '11b', name: 'Dolby Vision-only file on a TV without Dolby Vision', expect: '2160p HDR10',
    streams: [s('2160p DV', 'Arrival.2016.2160p.WEB-DL.DV.HEVC.mkv', 15), s('2160p HDR10', 'Arrival.2016.2160p.WEB-DL.HDR10.HEVC.mkv', 15)],
    caps: { ...NATIVE_CAPS, hdrTypes: ['hdr10', 'hlg'] } as PlaybackCapabilities,
  },
  {
    id: '12', name: 'LG webOS browser player: MKV/HEVC uncertain, MP4 sure', expect: '1080p',
    streams: [s('2160p', 'Arrival.2016.2160p.WEB-DL.HEVC.mkv', 15), s('1080p', 'Arrival.2016.1080p.WEB-DL.x264.mp4', 6)],
    caps: WEB_CAPS,
  },
];

export function runScenarios() {
  return SCENARIOS.map((sc) => {
    const cands = normalizeCandidates([{ addonId: 'a', addonName: 'A', streams: sc.streams }]);
    // Scenario 2's stability record is keyed by resolution placeholder → map to the real id.
    const prefs = { ...base, expected: movie, ...sc.prefs } as RankingPreferences & { stability?: Record<string, unknown> };
    if (prefs.stability && 'http:@2160' in prefs.stability) {
      const id = cands.find((c) => c.quality.resolution === 2160)!.id;
      prefs.stability = { [id]: prefs.stability['http:@2160'] };
    }
    const ranked = rankCandidates(cands, sc.caps ?? NATIVE_CAPS, prefs);
    const winner = ranked.find((r) => r.eligibility.eligible && r.score > -50);
    return { id: sc.id, scenario: sc.name, expected: sc.expect, chosen: winner ? winner.candidate.label : '(none)', ok: winner?.candidate.label === sc.expect };
  });
}
