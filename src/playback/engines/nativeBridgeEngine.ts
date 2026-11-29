import { createLogger } from '../../utils/logger';
import {
  PlaybackError,
  type AudioRole,
  type AudioTrack,
  type Container,
  type LoadOptions,
  type PlaybackCapabilities,
  type PlaybackEngine,
  type PlaybackErrorKind,
  type PlaybackSource,
  type SourceKind,
  type SubtitleStyle,
  type VideoCodec,
} from '../types';
import { EngineEmitter } from './base';

const log = createLogger('native-bridge');

/**
 * Web side of the Android TV bridge (protocol v1).
 *
 * The Android host app (android/app) injects `window.LumioNative` with @JavascriptInterface
 * methods and delivers events by calling `window.__lumioNativeEvent(json)`. Video renders in a
 * native SurfaceView behind the transparent WebView, so LUMIO's HTML player chrome stays on top.
 *
 * Everything received from the bridge is validated: a broken or old host cannot crash the UI,
 * and unknown capability values are ignored rather than trusted.
 */

export const BRIDGE_PROTOCOL_VERSION = 1;

/** Methods the Android host exposes. All arguments are primitives (JavascriptInterface limits). */
export interface NativeBridge {
  protocolVersion(): number;
  getCapabilities(): string;
  load(requestId: string, payloadJson: string): void;
  play(): void;
  pause(): void;
  seek(seconds: number): void;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  setSubtitleTrack(url: string, language: string): void;
  setAudioTrack(id: string): void;
  unload(): void;
  release(): void;
  /** Optional (newer hosts): `{"textFraction","bottomFraction","background"}`. */
  setSubtitleStyle?(json: string): void;
  /** Optional (newer hosts): JSON array of ISO 639-1 codes. */
  setAudioPreferences?(json: string): void;
}

export type NativeEvent =
  | { type: 'loaded'; requestId: string; duration?: number }
  | { type: 'loadError'; requestId: string; kind: string; message?: string; recoverable?: boolean }
  | { type: 'state'; status?: string; position?: number; duration?: number; buffered?: number; volume?: number; muted?: boolean; throughput?: number }
  | { type: 'error'; kind: string; message?: string; recoverable?: boolean }
  | { type: 'tracks'; audio?: unknown[] };

type EventSink = { __lumioNativeEvent?: (json: string) => void; LumioNative?: unknown };

const KINDS: SourceKind[] = ['http', 'hls', 'torrent', 'youtube', 'external', 'usenet', 'mock'];
const CONTAINERS: Exclude<Container, null>[] = ['mp4', 'webm', 'mkv', 'avi', 'ts', 'm3u8', 'mov'];
const CODECS: Exclude<VideoCodec, null>[] = ['h264', 'hevc', 'av1', 'vp9', 'xvid'];
const ERROR_KINDS: PlaybackErrorKind[] = ['network', 'source-unavailable', 'unsupported-format', 'decode', 'timeout', 'aborted', 'unknown'];
const STATUSES = ['idle', 'loading', 'ready', 'playing', 'paused', 'buffering', 'ended', 'error'] as const;

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const pick = <T extends string>(value: unknown, allowed: readonly T[]): T[] => (Array.isArray(value) ? value.filter((v): v is T => allowed.includes(v as T)) : []);
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Find a compatible bridge on the page, or null (desktop browsers). */
export function detectNativeBridge(target: EventSink = globalThis as unknown as EventSink): NativeBridge | null {
  const b = target.LumioNative as Partial<NativeBridge> | undefined;
  if (!b || typeof b.load !== 'function' || typeof b.getCapabilities !== 'function' || typeof b.protocolVersion !== 'function') return null;
  try {
    const v = b.protocolVersion();
    if (v !== BRIDGE_PROTOCOL_VERSION) {
      log.warn(`native bridge protocol ${v} not supported (expected ${BRIDGE_PROTOCOL_VERSION})`);
      return null;
    }
  } catch {
    return null;
  }
  return b as NativeBridge;
}

/** Parse and validate the capabilities JSON the host reports. Never throws. */
export function parseCapabilities(json: string): PlaybackCapabilities {
  let raw: unknown = null;
  try {
    raw = JSON.parse(json);
  } catch {
    /* fall through to safe defaults */
  }
  const r = isRecord(raw) ? raw : {};
  const sourceKinds = pick(r.sourceKinds, KINDS).filter((k) => k !== 'mock');
  return {
    engineId: 'native',
    displayName: typeof r.displayName === 'string' ? r.displayName.slice(0, 60) : 'Android TV player',
    simulated: false,
    sourceKinds: sourceKinds.length ? sourceKinds : ['http', 'hls'],
    containers: pick(r.containers, CONTAINERS),
    uncertainContainers: pick(r.uncertainContainers, CONTAINERS),
    videoCodecs: pick(r.videoCodecs, CODECS),
    audioCodecs: Array.isArray(r.audioCodecs) ? pick(r.audioCodecs, AUDIO_CODECS) : undefined,
    codecsAuthoritative: r.codecsAuthoritative === true,
    maxDecode: parseMaxDecode(r.maxDecode),
    hdrTypes: Array.isArray(r.hdrTypes) ? pick(r.hdrTypes, ['hdr10', 'hlg', 'hdr10plus', 'dv'] as const) : undefined,
    hdr: r.hdr === true,
    requiresWebReady: false,
    subtitles: r.subtitles !== false,
  };
}

function parseMaxDecode(v: unknown): PlaybackCapabilities['maxDecode'] {
  if (!isRecord(v)) return undefined;
  const out: NonNullable<PlaybackCapabilities['maxDecode']> = {};
  for (const k of ['h264', 'hevc', 'av1', 'vp9'] as const) if (typeof v[k] === 'number' && v[k] >= 240 && v[k] <= 4320) out[k] = v[k] as number;
  return Object.keys(out).length ? out : undefined;
}

const AUDIO_CODECS = ['aac', 'ac3', 'eac3', 'eac3-joc', 'truehd', 'dts', 'dts-hd', 'opus', 'mp3'] as const;
const ROLES: AudioRole[] = ['main', 'commentary', 'description', 'supplementary', 'unknown'];

function parseTracks(list: unknown[] | undefined): AudioTrack[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter(isRecord)
    .map((t) => ({
      id: typeof t.id === 'string' ? t.id.slice(0, 64) : '',
      language: typeof t.language === 'string' ? t.language.slice(0, 8) : undefined,
      label: typeof t.label === 'string' ? t.label.slice(0, 80) : undefined,
      channels: typeof t.channels === 'number' ? t.channels : undefined,
      selected: t.selected === true,
      active: typeof t.active === 'boolean' ? t.active : undefined,
      role: ROLES.includes(t.role as AudioRole) ? (t.role as AudioRole) : undefined,
      isDefault: t.isDefault === true || undefined,
      supported: t.supported === false ? false : undefined,
      codec: typeof t.codec === 'string' ? t.codec.slice(0, 40) : undefined,
    }))
    .filter((t) => t.id)
    .slice(0, 32);
}

function toError(kind: unknown, message: unknown, recoverable: unknown): PlaybackError {
  const k = ERROR_KINDS.includes(kind as PlaybackErrorKind) ? (kind as PlaybackErrorKind) : 'unknown';
  return new PlaybackError(k, typeof message === 'string' ? message.slice(0, 200) : 'Native player error', recoverable !== false);
}

export class NativeBridgeEngine extends EngineEmitter implements PlaybackEngine {
  readonly capabilities: PlaybackCapabilities;
  private pending = new Map<string, { resolve: () => void; reject: (e: PlaybackError) => void }>();
  private seq = 0;
  private previousSink?: (json: string) => void;

  constructor(
    private readonly bridge: NativeBridge,
    private readonly sink: EventSink = globalThis as unknown as EventSink,
  ) {
    super();
    this.capabilities = parseCapabilities(safe(() => bridge.getCapabilities(), '{}'));
    this.previousSink = sink.__lumioNativeEvent;
    sink.__lumioNativeEvent = (json: string) => this.onEvent(json);
  }

  private onEvent(json: string) {
    let e: unknown;
    try {
      e = JSON.parse(json);
    } catch {
      return;
    }
    if (!isRecord(e)) return;
    switch (e.type) {
      case 'loaded': {
        const p = this.pending.get(String(e.requestId));
        if (!p) return;
        this.pending.delete(String(e.requestId));
        this.emit({ status: 'ready', duration: num(e.duration, this.state.duration) });
        p.resolve();
        return;
      }
      case 'loadError': {
        const p = this.pending.get(String(e.requestId));
        if (!p) return;
        this.pending.delete(String(e.requestId));
        const error = toError(e.kind, e.message, e.recoverable);
        this.emit({ status: 'error', error });
        p.reject(error);
        return;
      }
      case 'state': {
        const status = STATUSES.includes(e.status as (typeof STATUSES)[number]) ? (e.status as (typeof STATUSES)[number]) : this.state.status;
        this.emit({
          status,
          position: num(e.position, this.state.position),
          duration: num(e.duration, this.state.duration),
          buffered: num(e.buffered, this.state.buffered),
          volume: num(e.volume, this.state.volume),
          muted: typeof e.muted === 'boolean' ? e.muted : this.state.muted,
          // Measured by Media3's bandwidth meter; ignored unless plausible (64 kbit/s – 10 Gbit/s).
          throughputBps: typeof e.throughput === 'number' && e.throughput > 64_000 && e.throughput < 1e10 ? e.throughput : this.state.throughputBps,
        });
        return;
      }
      case 'error':
        // Errors after start-up: the orchestrator recovers with the next candidate.
        this.emit({ status: 'error', error: toError(e.kind, e.message, e.recoverable) });
        return;
      case 'tracks':
        this.emit({ audioTracks: parseTracks(e.audio as unknown[] | undefined) });
        return;
    }
  }

  load(source: PlaybackSource, options: LoadOptions = {}): Promise<void> {
    if (!this.capabilities.sourceKinds.includes(source.kind)) {
      return Promise.reject(new PlaybackError('unsupported-format', 'Source kind not supported by the native player'));
    }
    const requestId = `r${++this.seq}`;
    this.emit({ status: 'loading', position: 0, duration: 0, buffered: 0, simulated: false, error: undefined, audioTracks: [] });
    return new Promise<void>((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject });
      options.signal?.addEventListener(
        'abort',
        () => {
          if (!this.pending.delete(requestId)) return;
          safe(() => this.bridge.unload(), undefined);
          reject(new PlaybackError('aborted', 'Cancelled', false));
        },
        { once: true },
      );
      const payload = JSON.stringify({
        kind: source.kind,
        url: source.url,
        infoHash: source.infoHash,
        fileIdx: source.fileIdx,
        startPosition: options.startPosition ?? 0,
      });
      try {
        this.bridge.load(requestId, payload);
      } catch {
        this.pending.delete(requestId);
        reject(new PlaybackError('unknown', 'Native player unavailable'));
      }
    });
  }

  play() {
    safe(() => this.bridge.play(), undefined);
  }
  pause() {
    safe(() => this.bridge.pause(), undefined);
  }
  seek(seconds: number) {
    if (Number.isFinite(seconds)) safe(() => this.bridge.seek(Math.max(0, seconds)), undefined);
  }
  setVolume(volume: number) {
    safe(() => this.bridge.setVolume(Math.min(1, Math.max(0, volume))), undefined);
  }
  setMuted(muted: boolean) {
    safe(() => this.bridge.setMuted(muted), undefined);
  }
  setSubtitleTrack(url: string | null, lang?: string) {
    safe(() => this.bridge.setSubtitleTrack(url ?? '', lang ?? ''), undefined);
  }
  setAudioTrack(id: string) {
    safe(() => this.bridge.setAudioTrack(id), undefined);
  }
  setSubtitleStyle(style: SubtitleStyle): boolean {
    if (typeof this.bridge.setSubtitleStyle !== 'function') return false;
    const clamp = (x: number, lo: number, hi: number) => (Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : lo);
    const payload = { textFraction: clamp(style.textFraction, 0.03, 0.1), bottomFraction: clamp(style.bottomFraction, 0, 0.3), background: !!style.background };
    return safe(() => (this.bridge.setSubtitleStyle!(JSON.stringify(payload)), true), false);
  }
  setAudioPreferences(languages: string[]) {
    if (typeof this.bridge.setAudioPreferences !== 'function') return;
    const clean = languages.filter((l) => /^[a-z]{2,3}$/.test(l)).slice(0, 5);
    safe(() => this.bridge.setAudioPreferences!(JSON.stringify(clean)), undefined);
  }
  attach() {
    /* Video renders natively behind the WebView; nothing to mount in the DOM. */
  }
  unload() {
    for (const [, p] of this.pending) p.reject(new PlaybackError('aborted', 'Unloaded', false));
    this.pending.clear();
    safe(() => this.bridge.unload(), undefined);
    this.emit({ status: 'idle', position: 0, duration: 0, buffered: 0, error: undefined, audioTracks: [] });
  }
  destroy() {
    this.unload();
    safe(() => this.bridge.release(), undefined);
    if (this.sink.__lumioNativeEvent) this.sink.__lumioNativeEvent = this.previousSink;
  }
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch (error) {
    log.warn('native bridge call failed', error);
    return fallback;
  }
}
