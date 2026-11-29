import { PlaybackError, type AudioRole, type AudioTrack, type LoadOptions, type PlaybackCapabilities, type PlaybackEngine, type PlaybackSource, type SubtitleStyle } from '../types';
import { isRegularAudio, toIso1 } from '../tracks';
import { lunaCall, platform } from '../../platform/platform';

/** HTMLMediaElement.audioTracks (Safari, webOS/Tizen browsers; not desktop Chrome). */
interface MediaAudioTrack {
  id: string;
  /** "main", "alternative", "commentary", "descriptions", "main-desc", "translation", "". */
  kind?: string;
  language: string;
  label: string;
  enabled: boolean;
}

const KIND_ROLE: Record<string, AudioRole> = { main: 'main', translation: 'main', commentary: 'commentary', descriptions: 'description', 'main-desc': 'description', alternative: 'unknown' };
interface MediaAudioTrackList extends EventTarget {
  readonly length: number;
  [index: number]: MediaAudioTrack;
}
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
  private style: SubtitleStyle = { textFraction: 0.068, bottomFraction: 0.075, background: true };
  private audioLanguages: string[] = [];

  constructor(webos = platform() === 'webos') {
    super();
    this.video = document.createElement('video');
    this.video.className = 'lumio-video';
    this.video.playsInline = true;
    this.video.preload = 'auto';
    // No crossOrigin attribute: debrid and addon servers rarely send CORS headers for video, and
    // the picture is never read back (subtitles are fetched separately and added as blobs).
    const canHls = this.video.canPlayType('application/vnd.apple.mpegurl') !== '' || webos;
    const canHevc = this.video.canPlayType('video/mp4; codecs="hvc1"') !== '' || this.video.canPlayType('video/mp4; codecs="hev1.1.6.L93.B0"') !== '';
    this.capabilities = webos
      ? {
          // LG webOS: <video> uses the TV's own media pipeline (hardware decoders): MKV, MPEG-TS,
          // HEVC and HDR10 play natively, so sources need not be "web-ready".
          engineId: 'webos-video',
          displayName: 'TV player',
          simulated: false,
          sourceKinds: ['http', 'hls'],
          containers: ['mp4', 'mkv', 'webm', 'mov', 'ts', 'm3u8'],
          uncertainContainers: ['avi'],
          videoCodecs: ['h264', 'hevc', 'vp9', ...(this.video.canPlayType('video/mp4; codecs="av01.0.08M.08"') !== '' ? (['av1'] as const) : [])],
          hdr: true,
          requiresWebReady: false,
          subtitles: true,
        }
      : {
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
    // Audio tracks, where the browser exposes them: preferred language first, then report.
    const list = this.audioList();
    if (list) {
      const report = () => this.emit({ audioTracks: this.readAudioTracks() });
      const onAdd = () => {
        this.applyAudioPreference();
        report();
      };
      list.addEventListener('addtrack', onAdd);
      list.addEventListener('change', report);
      list.addEventListener('removetrack', report);
      this.cleanup.push(() => {
        list.removeEventListener('addtrack', onAdd);
        list.removeEventListener('change', report);
        list.removeEventListener('removetrack', report);
      });
    }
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

  private audioList(): MediaAudioTrackList | null {
    return (this.video as unknown as { audioTracks?: MediaAudioTrackList }).audioTracks ?? null;
  }

  private readAudioTracks(): AudioTrack[] {
    const list = this.audioList();
    if (!list) return [];
    const out: AudioTrack[] = [];
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      out.push({ id: t.id || `h${i}`, language: t.language || undefined, label: t.label || undefined, selected: t.enabled, role: KIND_ROLE[t.kind ?? ''] ?? 'unknown', isDefault: i === 0 || undefined });
    }
    return out;
  }

  /** On a new source: enable the main track of the first preferred language the stream has (never commentary). */
  private applyAudioPreference() {
    const list = this.audioList();
    if (!list || list.length < 2) return;
    const tracks = this.readAudioTracks();
    for (const lang of this.audioLanguages) {
      const index = tracks.findIndex((t) => toIso1(t.language) === lang && isRegularAudio(t));
      if (index >= 0) {
        if (!tracks[index].selected) this.setAudioTrack(tracks[index].id);
        return;
      }
    }
  }

  /** Switches the audio track in place (no reload, same position). No-op without audioTracks. */
  setAudioTrack(id: string) {
    const list = this.audioList();
    if (!list) return;
    const tracks = this.readAudioTracks();
    const index = tracks.findIndex((t) => t.id === id);
    if (index < 0) return;
    for (let j = 0; j < list.length; j++) list[j].enabled = j === index;
    // LG webOS: the TV's media pipeline does not always follow `enabled`; its media service does
    // the real switch (documented webOS media API, using the element's mediaId).
    const mediaId = (this.video as unknown as { mediaId?: string }).mediaId;
    if (platform() === 'webos' && mediaId) void lunaCall('luna://com.webos.media/selectTrack', { mediaId, type: 'audio', index });
    this.emit({ audioTracks: this.readAudioTracks() });
    // Report again once the pipeline has had time to switch, so the UI shows what it really did.
    setTimeout(() => this.emit({ audioTracks: this.readAudioTracks() }), 1200);
  }

  setAudioPreferences(languages: string[]) {
    this.audioLanguages = languages;
  }

  /**
   * The browser draws the cues itself: position each cue with the WebVTT line setting
   * (percent from the top, bottom-aligned), size and look via ::cue rules on the element.
   */
  setSubtitleStyle(style: SubtitleStyle): boolean {
    this.style = style;
    const v = this.video;
    v.style.setProperty('--cue-size', `${(style.textFraction * 100).toFixed(2)}vh`);
    v.dataset.cueBg = String(style.background);
    this.positionCues();
    return true;
  }

  private positionCues() {
    const cues = this.track?.track.cues;
    if (!cues) return;
    const line = Math.round((1 - this.style.bottomFraction) * 100);
    for (let i = 0; i < cues.length; i++) {
      const cue = cues[i] as VTTCue;
      if (!('snapToLines' in cue)) continue;
      cue.snapToLines = false;
      cue.line = line;
      cue.lineAlign = 'end';
    }
    // Browsers keep the layout of a cue already on screen: re-show the track so it moves now.
    const tt = this.track?.track;
    if (tt && tt.mode === 'showing') {
      tt.mode = 'hidden';
      tt.mode = 'showing';
    }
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
        track.addEventListener('load', () => this.positionCues(), { once: true });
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
