/**
 * Playback architecture contracts. The UI talks to a PlaybackSession through the
 * orchestrator; engines (mock, browser <video>, future Android Media3, future native
 * torrent engine) implement PlaybackEngine and declare PlaybackCapabilities.
 */

export type SourceKind = 'http' | 'hls' | 'torrent' | 'youtube' | 'external' | 'usenet' | 'mock';

export interface PlaybackSource {
  kind: SourceKind;
  url?: string;
  infoHash?: string;
  fileIdx?: number;
  ytId?: string;
}

export type Container = 'mp4' | 'webm' | 'mkv' | 'avi' | 'ts' | 'm3u8' | 'mov' | null;
export type VideoCodec = 'h264' | 'hevc' | 'av1' | 'vp9' | 'xvid' | null;
export type HdrFormat = 'dv' | 'hdr10plus' | 'hdr10' | 'hdr' | 'hlg' | null;
export type AudioFormat = 'atmos' | 'truehd' | 'dts-hd' | 'dts' | 'eac3' | 'ac3' | 'aac' | 'opus' | 'mp3' | null;

/** What a candidate declares about itself — parsed only from data the addon actually sent. */
export interface DeclaredQuality {
  resolution: number | null;
  hdr: HdrFormat;
  codec: VideoCodec;
  audio: AudioFormat;
  container: Container;
  sizeBytes: number | null;
  is3d: boolean;
  isCam: boolean;
  /** Audio languages the addon declared (ISO 639-1: 'el', 'en', …, or 'multi'). Empty = not declared. */
  languages: string[];
}

export interface StreamCandidate {
  /** Stable identity used for duplicate detection and failure history. */
  id: string;
  addonId: string;
  addonName: string;
  addonOrder: number;
  originalIndex: number;
  source: PlaybackSource;
  label: string;
  detail: string;
  quality: DeclaredQuality;
  notWebReady: boolean;
  bingeGroup?: string;
  filename?: string;
  videoHash?: string;
  /** Exact file size declared by the addon (behaviorHints.videoSize): with the hash, it lets subtitle addons match this exact release. */
  videoSize?: number;
  /** Subtitles the stream object itself carries (protocol: stream.subtitles). */
  embeddedSubtitles: { id: string; url: string; lang: string }[];
}

export interface PlaybackCapabilities {
  engineId: string;
  displayName: string;
  /** True when playback is simulated (no real media is decoded). */
  simulated: boolean;
  sourceKinds: SourceKind[];
  containers: Exclude<Container, null>[];
  /** Containers that may or may not play (e.g. MKV in Chromium). */
  uncertainContainers: Exclude<Container, null>[];
  videoCodecs: Exclude<VideoCodec, null>[];
  /** True when `videoCodecs` is the device's own decoder list (native), so a missing codec is truly missing. */
  codecsAuthoritative?: boolean;
  /** Highest resolution (picture height) decoded in hardware, per codec; absent = unknown. */
  maxDecode?: Partial<Record<Exclude<VideoCodec, null>, number>>;
  /** HDR formats the display and decoder handle (hdr10, hlg, hdr10plus, dv); absent = unknown. */
  hdrTypes?: string[];
  /** Audio formats the device can play (decoder or HDMI pass-through); absent = unknown. */
  audioCodecs?: string[];
  hdr: boolean;
  /** Engine cannot play streams the addon flags as notWebReady. */
  requiresWebReady: boolean;
  subtitles: boolean;
}

export type PlaybackErrorKind =
  | 'no-streams'
  | 'no-eligible-streams'
  | 'network'
  | 'source-unavailable'
  | 'unsupported-format'
  | 'decode'
  | 'timeout'
  /** Plays, but keeps stopping to buffer (measured). */
  | 'unstable'
  | 'aborted'
  | 'unknown';

export class PlaybackError extends Error {
  constructor(
    readonly kind: PlaybackErrorKind,
    message: string,
    /** Whether trying a different candidate could help. */
    readonly candidateSpecific: boolean = true,
  ) {
    super(message);
    this.name = 'PlaybackError';
  }
}

/** An audio track inside the current stream (only engines that can read tracks report these). */
/** What an audio track is for. Only `main` (and `unknown`) tracks are chosen automatically. */
export type AudioRole = 'main' | 'commentary' | 'description' | 'supplementary' | 'unknown';

export interface AudioTrack {
  id: string;
  /** ISO 639-1/639-2 code when the stream declares it. */
  language?: string;
  label?: string;
  channels?: number;
  /** The track the player has chosen. */
  selected: boolean;
  /**
   * The track the player is really playing, when the engine can tell (Media3: the format being
   * rendered). Shown to the viewer in preference to `selected`.
   */
  active?: boolean;
  /** Declared role (Media3 role flags, HTML `kind`); refined from the label by `audioRoleOf`. */
  role?: AudioRole;
  /** Marked as the stream's default track. */
  isDefault?: boolean;
  /** False when this device can't decode or pass through the track (e.g. TrueHD/DTS on many boxes). */
  supported?: boolean;
  /** Audio format (MIME type), when the engine reports it. */
  codec?: string;
}

export interface EngineState {
  status: 'idle' | 'loading' | 'ready' | 'playing' | 'paused' | 'buffering' | 'ended' | 'error';
  /** Download speed measured by the player (bits/s), when it can measure it (Media3). */
  throughputBps?: number;
  position: number;
  duration: number;
  buffered: number;
  volume: number;
  muted: boolean;
  /** True while the active source is being simulated rather than decoded. */
  simulated: boolean;
  /** Audio tracks of the current stream; empty when the engine cannot read them. */
  audioTracks: AudioTrack[];
  error?: PlaybackError;
}

export interface LoadOptions {
  startPosition?: number;
  signal?: AbortSignal;
}

/** How subtitles look and where they sit; fractions of the picture height. */
export interface SubtitleStyle {
  /** Text height (0.045–0.07). */
  textFraction: number;
  /** Gap between the bottom of the picture and the last subtitle line (includes the TV safe area). */
  bottomFraction: number;
  /** Dark box behind the text; otherwise an outline keeps it readable. */
  background: boolean;
}

export interface PlaybackEngine {
  readonly capabilities: PlaybackCapabilities;
  /** Composite engines: capabilities of the delegate that would handle this source kind. */
  capabilitiesFor?(kind: SourceKind): PlaybackCapabilities | undefined;
  /** Resolves once the source is ready to play; rejects with a PlaybackError otherwise. */
  load(source: PlaybackSource, options?: LoadOptions): Promise<void>;
  play(): void;
  pause(): void;
  seek(seconds: number): void;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  setSubtitleTrack(url: string | null, lang?: string): void;
  /** Present only on engines that can switch audio tracks (native Media3; browsers with audioTracks). */
  setAudioTrack?(id: string): void;
  /**
   * Applies subtitle size, position and appearance immediately, through the engine's own
   * subtitle renderer. Returns false when this engine (or an older host app) cannot.
   */
  setSubtitleStyle?(style: SubtitleStyle): boolean;
  /** Languages the engine should prefer when it picks the initial audio track (ISO 639-1, in order). */
  setAudioPreferences?(languages: string[]): void;
  getState(): EngineState;
  subscribe(listener: (state: EngineState) => void): () => void;
  /** Mount the engine's rendering surface (if any) into the given element. */
  attach(container: HTMLElement | null): void;
  unload(): void;
  destroy(): void;
}

export interface PlaybackAttempt {
  candidateId: string;
  label: string;
  startedAt: number;
  endedAt?: number;
  outcome: 'pending' | 'success' | 'failed' | 'skipped';
  error?: { kind: PlaybackErrorKind; message: string };
}

/** What the viewer asked for, to check each source against (all optional; only what metadata gives). */
export interface ExpectedContent {
  title?: string;
  year?: number;
  season?: number;
  episode?: number;
  runtimeSec?: number;
  /** The film's original language (ISO 639-1), when the metadata states it. */
  originalLanguage?: string;
}

export interface PlaybackRequest {
  type: string;
  metaId: string;
  videoId: string;
  expected?: ExpectedContent;
  startPosition?: number;
  previousBingeGroup?: string;
  /** Force a specific candidate (Advanced Sources). */
  forcedCandidateId?: string;
  /** Start from beginning: fetch the sources again (no cache) and forget their past failures. */
  fresh?: boolean;
}

export type SessionPhase = 'idle' | 'resolving' | 'attempting' | 'active' | 'recovering' | 'failed' | 'cancelled';

export interface PlaybackStats {
  /** Time from Play to the first successful start, ms. */
  startupMs?: number;
  bufferingEvents: number;
  bufferingMs: number;
  /** Mid-playback failures that were recovered by switching source. */
  recoveries: number;
}

export interface PlaybackSessionState {
  phase: SessionPhase;
  request?: PlaybackRequest;
  candidates: RankedCandidate[];
  attempts: PlaybackAttempt[];
  current?: RankedCandidate;
  error?: { kind: PlaybackErrorKind; message: string };
  addonErrors: { addonName: string; message: string }[];
  stats: PlaybackStats;
}

export type IneligibleCode =
  | 'needs-native-torrent'
  | 'external'
  | 'youtube'
  | 'usenet'
  | 'unsupported-kind'
  | 'not-web-ready'
  | 'unsupported-container'
  | 'unsupported-codec'
  /** Bonus material (featurettes, interviews, deleted scenes, trailers, samples…), not the film. */
  | 'not-main-content'
  /** A series file for another episode or season. */
  | 'wrong-episode'
  /** Above what this device decodes in hardware for that codec. */
  | 'beyond-decoder';

export interface IneligibleReason {
  code: IneligibleCode;
  /** Machine values for interpolation (container/codec name, engine name). */
  value?: string;
}

export interface Eligibility {
  eligible: boolean;
  reasons: IneligibleReason[];
  uncertain: boolean;
}

export interface RankedCandidate {
  candidate: StreamCandidate;
  score: number;
  breakdown: Record<string, number>;
  eligibility: Eligibility;
}
