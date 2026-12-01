import type { Eligibility, ExpectedContent, IneligibleReason, PlaybackCapabilities, RankedCandidate, StreamCandidate } from './types';

/**
 * Configurable stream-ranking model.
 *
 * Order of concerns (docs/PLAYBACK_ENGINE.md → Smart source selection):
 *  1. Is it the requested film/episode, not bonus material? (hard: excluded; commentary
 *     versions and another year's film are pushed to the end)
 *  2. Can this device play it? (hard: codec, container, hardware decode limit)
 *  3. Original / preferred audio.
 *  4. Measured stability (this source's own rebuffering) and the measured connection speed
 *     against the source's bitrate (size ÷ runtime).
 *  5. Picture quality, then HDR / audio quality.
 * Only declared or measured information is used: nothing is invented (no guessed seeders,
 * speeds or bitrates). Observed signals only ever lower a score.
 */

export interface RankingPreferences {
  maxResolution: number;
  preferHdr: boolean;
  hideNotWebReady: boolean;
  /** bingeGroup of the previously played episode, for continuity. */
  previousBingeGroup?: string;
  /** Preferred audio language (ISO 639-1), or null for no preference. */
  preferredAudio?: string | null;
  /** Prefer the film's original language over `preferredAudio` (off when the viewer chose Greek). */
  originalFirst?: boolean;
  /** What was requested (title, year, episode, runtime, original language). */
  expected?: ExpectedContent;
  /** Download speed measured by the player recently (bits/s); absent = not measured. */
  throughputBps?: number;
  /** Measured playback health per source (rebuffering), from earlier sessions. */
  stability?: Record<string, StabilityRecord>;
}

export interface StabilityRecord {
  /** Times playback stopped to buffer after it had started (seeks excluded). */
  rebuffers: number;
  bufferingMs: number;
  /** Time actually played, ms. */
  playedMs: number;
  lastAt: number;
}

export interface FailureRecord {
  count: number;
  lastAt: number;
}

export interface ScoringModel {
  sourceKind: Record<string, number>;
  resolution: { perStep: Record<number, number>; unknown: number; aboveMaxPenalty: number };
  hdrMatch: number;
  hdrUnsupportedPenalty: number;
  codecSupported: number;
  codecUnknown: number;
  containerSupported: number;
  containerUncertain: number;
  audioBonus: Record<string, number>;
  /** The source declares only an audio format the device reported it can't play (e.g. TrueHD on a box without it). */
  audioUnplayablePenalty: number;
  bingeGroupMatch: number;
  /** Declared audio language matches the preference / declared multi-audio / declares only other languages. */
  audioLanguageMatch: number;
  audioLanguageMulti: number;
  audioLanguageMismatch: number;
  camPenalty: number;
  threeDPenalty: number;
  /** Penalty per recorded failure, decaying with this half-life. */
  failurePenalty: number;
  failureHalfLifeMs: number;
  /** Slight preference for addons the user ordered first. */
  addonOrderStep: number;
  /** Files implausibly small for their declared resolution (likely broken/fake). */
  tinyFilePenalty: number;
  /** A version described as a commentary (not "film + commentary track"). Large enough that it never wins on picture quality. */
  commentaryPenalty: number;
  /** Declares a year other than the film's (±1): probably another film of the same name. */
  yearMismatchPenalty: number;
  /** Dolby Vision without HDR10 fallback information, on a display without Dolby Vision. */
  dvUnsupportedPenalty: number;
  /** Bitrate (size ÷ runtime) above this share of the measured speed: likely to buffer. */
  bitrateTight: { ratio: number; penalty: number };
  bitrateOver: { ratio: number; penalty: number };
  /** Penalty per rebuffer per 10 minutes played (measured), capped; decays like failures. */
  rebufferPenalty: number;
  /** The debrid service says it has this version ready (⚡, [TB+]) / still has to download it (⏳, [TB download]). */
  cacheReady: number;
  cachePendingPenalty: number;
}

export const DEFAULT_SCORING: ScoringModel = {
  sourceKind: { mock: 40, http: 40, hls: 36, torrent: 20, youtube: 5, external: -100, usenet: 10 },
  resolution: { perStep: { 2160: 40, 1440: 34, 1080: 30, 720: 18, 576: 10, 480: 8, 360: 2 }, unknown: 12, aboveMaxPenalty: -60 },
  hdrMatch: 8,
  hdrUnsupportedPenalty: -25,
  codecSupported: 6,
  codecUnknown: 0,
  containerSupported: 6,
  containerUncertain: -8,
  audioBonus: { atmos: 4, truehd: 3, 'dts-hd': 3, eac3: 2, dts: 1, ac3: 1, aac: 1 },
  audioUnplayablePenalty: -30,
  bingeGroupMatch: 30,
  audioLanguageMatch: 14,
  audioLanguageMulti: 6,
  audioLanguageMismatch: -10,
  camPenalty: -80,
  threeDPenalty: -15,
  failurePenalty: -45,
  failureHalfLifeMs: 6 * 60 * 60 * 1000,
  addonOrderStep: -1.5,
  tinyFilePenalty: -20,
  commentaryPenalty: -90,
  yearMismatchPenalty: -70,
  dvUnsupportedPenalty: -40,
  bitrateTight: { ratio: 0.7, penalty: -20 },
  bitrateOver: { ratio: 0.9, penalty: -60 },
  rebufferPenalty: -12,
  cacheReady: 6,
  // Below every ready version, but still tried when nothing else is left.
  cachePendingPenalty: -45,
};

/** Can this engine plausibly play the candidate, given only what it declared? */
/* ------------------------------------------------------------------ content verification */

const sep = '[ ._-]';
/** Bonus material: never the film itself. */
const EXTRAS = new RegExp(
  `\\b(featurettes?|behind${sep}the${sep}scenes|making${sep}of|deleted${sep}scenes?|interviews?|bonus(${sep}(features?|disc|material))?|extras|special${sep}features|gag${sep}reel|bloopers?|outtakes|trailers?|teasers?|promo)\\b`,
  'i',
);
const COMMENTARY = /commentar(y|ies)|kommentar|σχόλια/i;
/** "Film + commentary track": the main film, with an extra track the audio choice skips. */
const COMMENTARY_AS_EXTRA = new RegExp(`(\\+|&|\\band\\b|\\bwith\\b|\\bincl(uding|\\.)?|\\bplus\\b)${sep}*([a-z']+${sep}+){0,2}commentar`, 'i');

/** Commentary named inside an audio-track list ("English | English (Commentary)", "[Commentary]"). */
const COMMENTARY_IN_TRACK_LIST = /[([|,/]\s*[^()[\]|,/\n]{0,30}commentar/i;

const textOf = (c: Pick<StreamCandidate, 'label' | 'detail' | 'filename'>) => `${c.label}\n${c.detail}\n${c.filename ?? ''}`;

const DEBRID = '(rd|ad|pm|dl|tb|oc|pp|ed|torbox|real-?debrid|alldebrid|premiumize|debrid-?link|easydebrid|offcloud)';
const CACHE_PENDING = new RegExp(`⏳|⬇|\\[${DEBRID}[ _-]?download\\]|\\buncached\\b|\\bnot[ _-]cached\\b`, 'i');
const CACHE_READY = new RegExp(`⚡|\\[${DEBRID}\\+\\]|\\[${DEBRID}[ _-]?cached\\]|\\bcached\\b`, 'i');

/**
 * Whether the debrid service already has this version, as the addon marks it in the name
 * (Torrentio "[TB+]" / "[TB download]", Comet and MediaFusion ⚡ / ⏳ / ⬇️). Null when not marked.
 * A version that isn't ready plays the service's "being downloaded" notice video, not the film.
 */
export function cacheStatusOf(c: Pick<StreamCandidate, 'label' | 'detail' | 'filename'>): 'ready' | 'pending' | null {
  const text = `${c.label}\n${c.detail}`;
  if (CACHE_PENDING.test(text)) return 'pending';
  if (CACHE_READY.test(text)) return 'ready';
  return null;
}

/** Removes the requested title from the text, so a film *called* "Extras" isn't mistaken for bonus material. */
function withoutTitle(text: string, title?: string): string {
  if (!title) return text;
  const words = title.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (!words.length) return text;
  return text.replace(new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^a-z0-9]+'), 'gi'), ' ');
}

/** Season/episode numbers a file declares (S01E02, S01E02E03, 1x02); null when none. */
export function declaredEpisodes(text: string): { season: number; episodes: number[] } | null {
  const m = text.match(/\bs(\d{1,2})[ ._-]?((?:e\d{1,3}[ ._-]?)+)/i);
  if (m) return { season: Number(m[1]), episodes: [...m[2].matchAll(/e(\d{1,3})/gi)].map((x) => Number(x[1])) };
  const x = text.match(/\b(\d{1,2})x(\d{2,3})\b/i);
  if (x) return { season: Number(x[1]), episodes: [Number(x[2])] };
  const season = text.match(/\b(?:s|season[ ._-]?)(\d{1,2})\b(?![ ._-]?e\d)/i);
  if (season) return { season: Number(season[1]), episodes: [] };
  return null;
}

/** Years a release declares (1920–2039), ignoring numbers that are part of the title. */
export function declaredYears(text: string): number[] {
  return [...text.matchAll(/(?<![0-9])(19[2-9]\d|20[0-3]\d)(?![0-9p])/g)].map((m) => Number(m[1]));
}

export interface ContentCheck {
  exclude?: IneligibleReason;
  commentary?: boolean;
  yearMismatch?: boolean;
}

/**
 * Is this source the requested film / episode? Several signals together, never one keyword
 * on its own: the title is removed first; a commentary mention that reads as an extra track
 * ("+ Commentary", "with commentary") keeps the source as the main film.
 */
export function checkContent(c: Pick<StreamCandidate, 'label' | 'detail' | 'filename'> & { quality?: { sizeBytes: number | null } }, expected?: ExpectedContent): ContentCheck {
  const text = withoutTitle(textOf(c), expected?.title);
  const out: ContentCheck = {};
  if (EXTRAS.test(text)) return { exclude: { code: 'not-main-content' } };
  // A "sample" is a short preview clip: only when the size says so too.
  const size = c.quality?.sizeBytes;
  if (/\bsample\b/i.test(text) && size && size < 400 * 1024 ** 2) return { exclude: { code: 'not-main-content' } };
  if (COMMENTARY.test(text) && !COMMENTARY_AS_EXTRA.test(text) && !COMMENTARY_IN_TRACK_LIST.test(text)) out.commentary = true;
  if (expected?.season != null && expected.episode != null) {
    const ep = declaredEpisodes(text);
    if (ep && (ep.season !== expected.season || (ep.episodes.length > 0 && !ep.episodes.includes(expected.episode)))) return { ...out, exclude: { code: 'wrong-episode', value: `S${ep.season}${ep.episodes.length ? `E${ep.episodes.join('-')}` : ''}` } };
  } else if (expected?.year) {
    const years = declaredYears(text);
    if (years.length && !years.some((y) => Math.abs(y - expected.year!) <= 1)) out.yearMismatch = true;
  }
  return out;
}

/** Average bitrate from the declared size and the film's runtime (bits/s); null when either is unknown. */
export function estimatedBitrate(c: Pick<StreamCandidate, 'quality'>, runtimeSec?: number): number | null {
  if (!c.quality.sizeBytes || !runtimeSec || runtimeSec < 600) return null;
  return (c.quality.sizeBytes * 8) / runtimeSec;
}

/** Formats able to carry a source's declared soundtrack (Atmos is TrueHD in remuxes, E-AC-3 in web releases). */
export function audioNeeds(c: Pick<StreamCandidate, 'quality' | 'label' | 'detail' | 'filename'>): string[] | null {
  const text = `${c.label} ${c.detail} ${c.filename ?? ''}`.toLowerCase();
  switch (c.quality.audio) {
    case 'truehd':
      return ['truehd'];
    case 'dts-hd':
      return ['dts-hd', 'dts'];
    case 'dts':
      return ['dts', 'dts-hd'];
    case 'atmos':
      if (/\btruehd\b/.test(text)) return ['truehd'];
      if (/\b(e-?ac-?3|ddp|dd\+)/.test(text)) return ['eac3-joc', 'eac3'];
      return null;
    default:
      return null;
  }
}

export function checkEligibility(c: StreamCandidate, caps: PlaybackCapabilities, prefs: RankingPreferences): Eligibility {
  const reasons: IneligibleReason[] = [];
  let uncertain = false;
  if (!caps.sourceKinds.includes(c.source.kind)) {
    if (c.source.kind === 'torrent') reasons.push({ code: 'needs-native-torrent' });
    else if (c.source.kind === 'external') reasons.push({ code: 'external' });
    else if (c.source.kind === 'youtube') reasons.push({ code: 'youtube' });
    else if (c.source.kind === 'usenet') reasons.push({ code: 'usenet' });
    else reasons.push({ code: 'unsupported-kind', value: c.source.kind });
  }
  if (c.notWebReady && caps.requiresWebReady && prefs.hideNotWebReady) reasons.push({ code: 'not-web-ready' });
  const container = c.quality.container;
  if (container && !caps.containers.includes(container)) {
    if (caps.uncertainContainers.includes(container)) uncertain = true;
    else reasons.push({ code: 'unsupported-container', value: container });
  }
  if (c.quality.codec && !caps.videoCodecs.includes(c.quality.codec)) {
    // A native player lists its own decoders, so a missing codec is really missing.
    if ((c.quality.codec === 'hevc' || c.quality.codec === 'av1') && !caps.codecsAuthoritative) uncertain = true;
    else reasons.push({ code: 'unsupported-codec', value: c.quality.codec });
  }
  const limit = c.quality.codec ? caps.maxDecode?.[c.quality.codec] : undefined;
  if (limit && c.quality.resolution && c.quality.resolution > limit) reasons.push({ code: 'beyond-decoder', value: `${c.quality.resolution}p` });
  const content = checkContent(c, prefs.expected);
  if (content.exclude) reasons.push(content.exclude);
  return { eligible: reasons.length === 0, reasons, uncertain };
}

export function scoreCandidate(
  c: StreamCandidate,
  caps: PlaybackCapabilities,
  prefs: RankingPreferences,
  failures: Record<string, FailureRecord> = {},
  model: ScoringModel = DEFAULT_SCORING,
  now = Date.now(),
): { score: number; breakdown: Record<string, number> } {
  const b: Record<string, number> = {};
  b.source = model.sourceKind[c.source.kind] ?? 0;

  const res = c.quality.resolution;
  if (res === null) b.resolution = model.resolution.unknown;
  else if (res > prefs.maxResolution) b.resolution = model.resolution.aboveMaxPenalty;
  else b.resolution = model.resolution.perStep[res] ?? model.resolution.unknown;

  if (c.quality.hdr) b.hdr = caps.hdr ? (prefs.preferHdr ? model.hdrMatch : 0) : model.hdrUnsupportedPenalty;
  // Dolby Vision on a display that reports HDR formats without Dolby Vision: many DV files
  // (profile 5) have no HDR10 picture to fall back on and show wrong colours.
  if (c.quality.hdr === 'dv' && caps.hdrTypes && !caps.hdrTypes.includes('dv') && !/\bhdr10\b/i.test(textOf(c))) b.hdr = model.dvUnsupportedPenalty;
  if (c.quality.codec) b.codec = caps.videoCodecs.includes(c.quality.codec) ? model.codecSupported : model.codecUnknown;
  if (c.quality.container) {
    b.container = caps.containers.includes(c.quality.container) ? model.containerSupported : caps.uncertainContainers.includes(c.quality.container) ? model.containerUncertain : 0;
  }
  if (c.quality.audio) {
    const needs = audioNeeds(c);
    // Only when the device told us what it plays: a version whose soundtrack it can't play would
    // leave just a commentary or another language, so it goes down the list instead of up.
    if (caps.audioCodecs && needs && !needs.some((codec) => caps.audioCodecs!.includes(codec))) b.audio = model.audioUnplayablePenalty;
    else b.audio = model.audioBonus[c.quality.audio] ?? 0;
  }
  if (prefs.previousBingeGroup && c.bingeGroup && c.bingeGroup === prefs.previousBingeGroup) b.bingeGroup = model.bingeGroupMatch;
  const content = checkContent(c, prefs.expected);
  if (content.commentary) b.commentary = model.commentaryPenalty;
  if (content.yearMismatch) b.year = model.yearMismatchPenalty;
  const langs = c.quality.languages;
  const original = prefs.originalFirst === false ? undefined : prefs.expected?.originalLanguage;
  if (original && langs.includes(original)) b.language = model.audioLanguageMatch;
  else if (prefs.preferredAudio && langs.length > 0) {
    if (langs.includes(prefs.preferredAudio)) b.language = model.audioLanguageMatch;
    else if (langs.includes('multi')) b.language = model.audioLanguageMulti;
    else b.language = model.audioLanguageMismatch;
  }
  const cache = cacheStatusOf(c);
  if (cache === 'ready') b.cache = model.cacheReady;
  else if (cache === 'pending') b.cache = model.cachePendingPenalty;
  if (c.quality.isCam) b.cam = model.camPenalty;
  if (c.quality.is3d) b.threeD = model.threeDPenalty;

  if (c.quality.sizeBytes && res) {
    const minPlausible = res >= 2160 ? 1.5 * 1024 ** 3 : res >= 1080 ? 0.5 * 1024 ** 3 : 0;
    if (c.quality.sizeBytes < minPlausible) b.size = model.tinyFilePenalty;
  }

  // Network fit: the source's average bitrate against the speed the player measured.
  const bitrate = estimatedBitrate(c, prefs.expected?.runtimeSec);
  if (bitrate && prefs.throughputBps && prefs.throughputBps > 0) {
    const ratio = bitrate / prefs.throughputBps;
    if (ratio > model.bitrateOver.ratio) b.network = model.bitrateOver.penalty;
    else if (ratio > model.bitrateTight.ratio) b.network = model.bitrateTight.penalty;
  }

  // Measured stability of this very source: rebuffers per 10 minutes played.
  const st = prefs.stability?.[c.id];
  if (st && st.rebuffers > 0) {
    const per10 = st.rebuffers / Math.max(1, st.playedMs / 600_000);
    const decay = 0.5 ** ((now - st.lastAt) / model.failureHalfLifeMs);
    b.stability = Math.round(model.rebufferPenalty * Math.min(6, per10) * decay * 10) / 10;
  }

  const f = failures[c.id];
  if (f && f.count > 0) {
    const decay = 0.5 ** ((now - f.lastAt) / model.failureHalfLifeMs);
    b.failures = Math.round(model.failurePenalty * Math.min(3, f.count) * decay * 10) / 10;
  }
  b.addonOrder = model.addonOrderStep * c.addonOrder;

  const score = Object.values(b).reduce((sum, v) => sum + v, 0);
  return { score: Math.round(score * 10) / 10, breakdown: b };
}

/**
 * Rank all candidates. Eligible ones first (by score desc), then ineligible ones, so the
 * Advanced Sources screen can show everything with reasons. Ties keep addon order.
 */
export type CapabilityResolver = PlaybackCapabilities | ((c: StreamCandidate) => PlaybackCapabilities);

export function rankCandidates(
  candidates: StreamCandidate[],
  capsOrResolver: CapabilityResolver,
  prefs: RankingPreferences,
  failures: Record<string, FailureRecord> = {},
  model: ScoringModel = DEFAULT_SCORING,
  now = Date.now(),
): RankedCandidate[] {
  return candidates
    .map((candidate) => {
      // Each candidate is judged against the engine that would actually play it.
      const caps = typeof capsOrResolver === 'function' ? capsOrResolver(candidate) : capsOrResolver;
      const eligibility = checkEligibility(candidate, caps, prefs);
      const { score, breakdown } = scoreCandidate(candidate, caps, prefs, failures, model, now);
      return { candidate, score, breakdown, eligibility };
    })
    .sort((a, b) => {
      if (a.eligibility.eligible !== b.eligibility.eligible) return a.eligibility.eligible ? -1 : 1;
      if (b.score !== a.score) return b.score - a.score;
      return a.candidate.originalIndex - b.candidate.originalIndex;
    });
}

/** The ordered list of candidates the orchestrator will actually try. */
export function attemptOrder(ranked: RankedCandidate[], maxAttempts: number, forcedId?: string): RankedCandidate[] {
  if (forcedId) {
    const forced = ranked.find((r) => r.candidate.id === forcedId);
    return forced ? [forced] : [];
  }
  return ranked.filter((r) => r.eligibility.eligible && r.score > -50).slice(0, Math.max(1, maxAttempts));
}
