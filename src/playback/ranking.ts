import type { Eligibility, IneligibleReason, PlaybackCapabilities, RankedCandidate, StreamCandidate } from './types';

/**
 * Configurable stream-ranking model.
 *
 * Only declared information is scored. Nothing here claims a source *will* play well:
 * seeders, provider names and labels are not treated as quality guarantees. Failure
 * history is the only observed signal, and it only ever lowers a score.
 */

export interface RankingPreferences {
  maxResolution: number;
  preferHdr: boolean;
  hideNotWebReady: boolean;
  /** bingeGroup of the previously played episode, for continuity. */
  previousBingeGroup?: string;
  /** Preferred audio language (ISO 639-1), or null for no preference. */
  preferredAudio?: string | null;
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
};

/** Can this engine plausibly play the candidate, given only what it declared? */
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
    if (c.quality.codec === 'hevc' || c.quality.codec === 'av1') uncertain = true;
    else reasons.push({ code: 'unsupported-codec', value: c.quality.codec });
  }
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
  const langs = c.quality.languages;
  if (prefs.preferredAudio && langs.length > 0) {
    if (langs.includes(prefs.preferredAudio)) b.language = model.audioLanguageMatch;
    else if (langs.includes('multi')) b.language = model.audioLanguageMulti;
    else b.language = model.audioLanguageMismatch;
  }
  if (c.quality.isCam) b.cam = model.camPenalty;
  if (c.quality.is3d) b.threeD = model.threeDPenalty;

  if (c.quality.sizeBytes && res) {
    const minPlausible = res >= 2160 ? 1.5 * 1024 ** 3 : res >= 1080 ? 0.5 * 1024 ** 3 : 0;
    if (c.quality.sizeBytes < minPlausible) b.size = model.tinyFilePenalty;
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
