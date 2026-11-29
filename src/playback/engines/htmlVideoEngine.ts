import { PlaybackError, type LoadOptions, type PlaybackCapabilities, type PlaybackEngine, type PlaybackSource } from '../types';
import { EngineEmitter } from './base';

/**
 * Real playback of direct HTTP(S) sources through the browser's <video> element.
 * It cannot play torrents, cannot send custom request headers, and supports whatever
 * containers/codecs the host browser supports (MKV/HEVC vary by browser — "uncertain").
 */
export class HtmlVideoEngine extends EngineEmitter implements PlaybackEngine {
  readonly capabilities: PlaybackCapabilities;
  private video: HTMLVideoElement;
  private track?: HTMLTrackElement;
  private trackUrl?: string;
  private cleanup: (() => void)[] = [];

  constructor() {
    super();
    this.video = document.createElement('video');
    this.video.className = 'lumio-video';
    this.video.playsInline = true;
    this.video.preload = 'auto';
    this.video.crossOrigin = 'anonymous';
    const canHls = this.video.canPlayType('application/vnd.apple.mpegurl') !== '';
    const canHevc = this.video.canPlayType('video/mp4; codecs="hvc1"') !== '';
    this.capabilities = {
      engineId: 'html5',
      displayName: 'Browser player',
      simulated: false,
      sourceKinds: canHls ? ['http', 'hls'] : ['http'],
      containers: ['mp4', 'webm', 'mov', ...(canHls ? (['m3u8'] as const) : [])],
      uncertainContainers: ['mkv'],
      videoCodecs: ['h264', 'vp9', 'av1', ...(canHevc ? (['hevc'] as const) : [])],
      hdr: false,
      requiresWebReady: true,
      subtitles: true,
    };
    this.bindEvents();
  }

  private bindEvents() {
    const v = this.video;
    const on = (event: string, fn: () => void) => {
      v.addEventListener(event, fn);
      this.cleanup.push(() => v.removeEventListener(event, fn));
    };
    on('timeupdate', () => this.emit({ position: v.currentTime, buffered: this.bufferedEnd() }));
    on('durationchange', () => this.emit({ duration: Number.isFinite(v.duration) ? v.duration : 0 }));
    on('playing', () => this.emit({ status: 'playing' }));
    on('pause', () => this.state.status !== 'ended' && this.emit({ status: 'paused' }));
    on('waiting', () => this.emit({ status: 'buffering' }));
    on('ended', () => this.emit({ status: 'ended' }));
    on('volumechange', () => this.emit({ volume: v.volume, muted: v.muted }));
    on('progress', () => this.emit({ buffered: this.bufferedEnd() }));
    // Errors after start-up (network drop, decode failure mid-stream) — the orchestrator recovers.
    on('error', () => {
      if (this.state.status === 'loading' || this.state.status === 'idle') return;
      this.emit({ status: 'error', error: classifyMediaError(v.error) });
    });
  }

  private bufferedEnd() {
    const b = this.video.buffered;
    return b.length ? b.end(b.length - 1) : 0;
  }

  load(source: PlaybackSource, options: LoadOptions = {}): Promise<void> {
    if ((source.kind !== 'http' && source.kind !== 'hls') || !source.url) {
      return Promise.reject(new PlaybackError('unsupported-format', 'The browser player only plays direct HTTP sources.'));
    }
    const v = this.video;
    this.emit({ status: 'loading', position: 0, duration: 0, buffered: 0, simulated: false, error: undefined });
    return new Promise<void>((resolve, reject) => {
      const done = () => {
        v.removeEventListener('canplay', onReady);
        v.removeEventListener('error', onError);
        options.signal?.removeEventListener('abort', onAbort);
      };
      const onReady = () => {
        done();
        this.emit({ status: 'ready', duration: Number.isFinite(v.duration) ? v.duration : 0 });
        resolve();
      };
      const onError = () => {
        done();
        const error = classifyMediaError(v.error);
        this.emit({ status: 'error', error });
        reject(error);
      };
      const onAbort = () => {
        done();
        v.removeAttribute('src');
        v.load();
        reject(new PlaybackError('aborted', 'Cancelled', false));
      };
      v.addEventListener('canplay', onReady);
      v.addEventListener('error', onError);
      options.signal?.addEventListener('abort', onAbort, { once: true });
      v.src = source.url!;
      if (options.startPosition && options.startPosition > 0) {
        const seekOnce = () => {
          v.currentTime = options.startPosition!;
          v.removeEventListener('loadedmetadata', seekOnce);
        };
        v.addEventListener('loadedmetadata', seekOnce);
      }
      v.load();
    });
  }

  play() {
    void this.video.play().catch(() => this.emit({ status: 'paused' }));
  }
  pause() {
    this.video.pause();
  }
  seek(seconds: number) {
    if (Number.isFinite(seconds)) this.video.currentTime = Math.max(0, seconds);
  }
  setVolume(volume: number) {
    this.video.volume = Math.min(1, Math.max(0, volume));
    this.video.muted = false;
  }
  setMuted(muted: boolean) {
    this.video.muted = muted;
  }

  /** WebVTT natively; SRT is converted client-side when the server allows CORS. */
  setSubtitleTrack(url: string | null, lang = 'und') {
    this.track?.remove();
    this.track = undefined;
    if (this.trackUrl) URL.revokeObjectURL(this.trackUrl);
    this.trackUrl = undefined;
    if (!url) return;
    void fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((text) => {
        const vtt = text.trimStart().startsWith('WEBVTT') ? text : srtToVtt(text);
        this.trackUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
        const track = document.createElement('track');
        track.kind = 'subtitles';
        track.srclang = lang.slice(0, 3);
        track.src = this.trackUrl;
        track.default = true;
        this.video.appendChild(track);
        track.track.mode = 'showing';
        this.track = track;
      })
      .catch(() => this.emit({ error: new PlaybackError('network', 'Subtitles could not be loaded.', false) }));
  }

  attach(container: HTMLElement | null) {
    if (container) container.appendChild(this.video);
    else this.video.remove();
  }

  unload() {
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    this.setSubtitleTrack(null);
    this.emit({ status: 'idle', position: 0, duration: 0, buffered: 0, error: undefined });
  }

  destroy() {
    this.unload();
    this.cleanup.forEach((fn) => fn());
    this.video.remove();
  }
}

function classifyMediaError(error: MediaError | null): PlaybackError {
  switch (error?.code) {
    case 1:
      return new PlaybackError('aborted', 'Loading was aborted', false);
    case 2:
      return new PlaybackError('network', 'Network error while loading the source');
    case 3:
      return new PlaybackError('decode', 'The video could not be decoded');
    case 4:
      return new PlaybackError('unsupported-format', 'The source or its format is not supported');
    default:
      return new PlaybackError('unknown', 'Unknown media error');
  }
}

export function srtToVtt(srt: string): string {
  const body = srt
    .replace(/\r+/g, '')
    .replace(/^\uFEFF/, '')
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return `WEBVTT\n\n${body}`;
}
