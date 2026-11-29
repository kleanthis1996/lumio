import { PlaybackError, type AudioTrack, type LoadOptions, type PlaybackCapabilities, type PlaybackEngine, type PlaybackErrorKind, type PlaybackSource, type SubtitleStyle } from '../types';
import { EngineEmitter } from './base';

/**
 * Simulated playback for desktop development and demo mode.
 * It decodes nothing: it advances a clock, simulates start-up latency, a buffering stall
 * and failure modes requested by `mock://...&fail=<kind>` URLs. The UI must show a
 * "Simulated playback" indicator whenever this engine is active (state.simulated).
 */
export class MockPlaybackEngine extends EngineEmitter implements PlaybackEngine {
  readonly capabilities: PlaybackCapabilities = {
    engineId: 'mock',
    displayName: 'Simulated player',
    simulated: true,
    sourceKinds: ['mock'],
    containers: ['mp4', 'webm', 'mkv', 'm3u8'],
    uncertainContainers: [],
    videoCodecs: ['h264', 'hevc', 'av1', 'vp9'],
    hdr: true,
    requiresWebReady: false,
    subtitles: true,
  };

  private timer?: ReturnType<typeof setInterval>;
  private bufferedOnce = false;
  private stallUntil = 0;
  private failAfter: number | null = null;
  private failAfterKind: PlaybackErrorKind = 'network';
  static tickMs = 250;
  static startupMs = 700;

  async load(source: PlaybackSource, options: LoadOptions = {}): Promise<void> {
    this.stop();
    if (source.kind !== 'mock' || !source.url) throw new PlaybackError('unsupported-format', 'The simulated player only accepts demo sources.');
    const url = new URL(source.url.replace(/^mock:/, 'http:'));
    const duration = Number(url.searchParams.get('duration')) || 5400;
    const fail = url.searchParams.get('fail') as PlaybackErrorKind | null;
    const failAfter = Number(url.searchParams.get('failAfter'));
    this.failAfter = Number.isFinite(failAfter) && failAfter > 0 ? failAfter : null;
    this.failAfterKind = (url.searchParams.get('failAfterKind') as PlaybackErrorKind | null) ?? 'network';
    this.bufferedOnce = false;
    // Simulated audio tracks: `audio=el,en` → tracks in that order, the first being the stream's default.
    // `audio=zh,en:commentary,en` → language[:role]; the first track is the stream's default.
    const audio = (url.searchParams.get('audio') ?? '').split(',').filter((l) => /^[a-z]{2,3}(:(main|commentary|description))?!?$/.test(l));
    // Like a real player, start on the first track the device can play.
    const first = Math.max(0, audio.findIndex((x) => !x.endsWith('!')));
    const audioTracks: AudioTrack[] = audio.map((spec, i) => {
      // A trailing "!" marks a track the device can't play (e.g. TrueHD on a box without it).
      const unsupported = spec.endsWith('!');
      const [language, role] = spec.replace('!', '').split(':') as [string, AudioTrack['role'] | undefined];
      const label = role === 'commentary' ? `${language.toUpperCase()} Commentary` : role === 'description' ? `${language.toUpperCase()} Audio Description` : language.toUpperCase();
      return { id: `m${i}`, language, label, channels: role ? 2 : 6, selected: i === first, active: i === first, role: role ?? 'main', isDefault: i === 0 || undefined, ...(unsupported ? { supported: false, codec: 'audio/true-hd' } : {}) };
    });
    this.emit({ status: 'loading', position: 0, duration, buffered: 0, simulated: true, error: undefined, audioTracks });

    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, MockPlaybackEngine.startupMs);
      options.signal?.addEventListener('abort', () => {
        clearTimeout(t);
        reject(new PlaybackError('aborted', 'Cancelled', false));
      });
    });
    if (fail) {
      const error = new PlaybackError(fail, 'Simulated failure');
      this.emit({ status: 'error', error });
      throw error;
    }
    const start = Math.min(Math.max(0, options.startPosition ?? 0), duration - 5);
    this.emit({ status: 'ready', position: start, buffered: Math.min(duration, start + 60) });
  }

  play() {
    if (this.state.status === 'idle' || this.state.status === 'error' || this.state.status === 'loading') return;
    if (this.state.status === 'ended') this.emit({ position: 0 });
    this.emit({ status: 'playing' });
    this.stop();
    this.timer = setInterval(() => this.tick(), MockPlaybackEngine.tickMs);
  }

  private tick() {
    const now = Date.now();
    const { position, duration } = this.state;
    if (this.stallUntil > now) return;
    if (this.state.status === 'buffering') this.emit({ status: 'playing' });
    // One short simulated stall, 30 seconds into playback.
    if (!this.bufferedOnce && position > 30) {
      this.bufferedOnce = true;
      this.stallUntil = now + 1200;
      this.emit({ status: 'buffering' });
      return;
    }
    if (this.failAfter !== null && position >= this.failAfter) {
      // Simulated mid-playback failure (used to demonstrate and test automatic recovery).
      this.stop();
      this.emit({ status: 'error', error: new PlaybackError(this.failAfterKind, 'Simulated failure during playback') });
      return;
    }
    const next = position + MockPlaybackEngine.tickMs / 1000;
    if (next >= duration) {
      this.stop();
      this.emit({ position: duration, status: 'ended' });
      return;
    }
    this.emit({ position: next, buffered: Math.min(duration, next + 90) });
  }

  pause() {
    if (this.state.status !== 'playing' && this.state.status !== 'buffering') return;
    this.stop();
    this.emit({ status: 'paused' });
  }

  seek(seconds: number) {
    if (this.state.status === 'error' || this.state.status === 'idle') return;
    const position = Math.min(Math.max(0, seconds), Math.max(0, this.state.duration - 0.5));
    this.emit({ position, buffered: Math.min(this.state.duration, position + 30) });
    if (this.state.status === 'ended') this.emit({ status: 'paused' });
  }

  setVolume(volume: number) {
    this.emit({ volume: Math.min(1, Math.max(0, volume)), muted: false });
  }

  setMuted(muted: boolean) {
    this.emit({ muted });
  }

  setSubtitleTrack() {
    /* Simulated subtitles are rendered by the player UI as sample cues. */
  }

  /** Switching keeps the clock running: no restart, no position change. */
  setAudioTrack(id: string) {
    if (!this.state.audioTracks.some((t) => t.id === id)) return;
    this.emit({ audioTracks: this.state.audioTracks.map((t) => ({ ...t, selected: t.id === id, active: t.id === id })) });
  }

  /** The player UI draws the simulated cue from the same style. */
  subtitleStyle: SubtitleStyle | null = null;
  setSubtitleStyle(style: SubtitleStyle) {
    this.subtitleStyle = style;
    return true;
  }

  attach() {
    /* No rendering surface — the player UI draws the simulated picture. */
  }

  private stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  unload() {
    this.stop();
    this.emit({ status: 'idle', position: 0, duration: 0, buffered: 0, error: undefined });
  }

  destroy() {
    this.unload();
  }
}
