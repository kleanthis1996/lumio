import type { EngineState, LoadOptions, PlaybackCapabilities, PlaybackEngine, PlaybackSource, SubtitleStyle } from '../types';

/**
 * Delegates each source to the engine that can play it (e.g. demo `mock://` sources to the
 * simulated engine, direct HTTP to the browser engine, and — later — torrents to a native
 * engine). Capabilities are the union of its delegates.
 */
export class RoutingEngine implements PlaybackEngine {
  readonly capabilities: PlaybackCapabilities;
  private active: PlaybackEngine;
  private listeners = new Set<(s: EngineState) => void>();
  private unsubs: (() => void)[] = [];
  private container: HTMLElement | null = null;
  private subtitleStyle: SubtitleStyle | null = null;
  private audioLanguages: string[] = [];

  constructor(private readonly engines: PlaybackEngine[]) {
    if (engines.length === 0) throw new Error('RoutingEngine needs at least one engine');
    this.active = engines[0];
    const uniq = <T,>(xs: T[]) => [...new Set(xs)];
    this.capabilities = {
      engineId: engines.map((e) => e.capabilities.engineId).join('+'),
      displayName: engines.find((e) => !e.capabilities.simulated)?.capabilities.displayName ?? engines[0].capabilities.displayName,
      simulated: engines.every((e) => e.capabilities.simulated),
      sourceKinds: uniq(engines.flatMap((e) => e.capabilities.sourceKinds)),
      containers: uniq(engines.filter((e) => !e.capabilities.simulated).flatMap((e) => e.capabilities.containers)),
      uncertainContainers: uniq(engines.filter((e) => !e.capabilities.simulated).flatMap((e) => e.capabilities.uncertainContainers)),
      videoCodecs: uniq(engines.filter((e) => !e.capabilities.simulated).flatMap((e) => e.capabilities.videoCodecs)),
      hdr: engines.some((e) => !e.capabilities.simulated && e.capabilities.hdr),
      requiresWebReady: engines.some((e) => e.capabilities.requiresWebReady),
      subtitles: engines.some((e) => e.capabilities.subtitles),
    };
    for (const engine of engines) {
      this.unsubs.push(engine.subscribe((s) => engine === this.active && this.listeners.forEach((l) => l(s))));
    }
  }

  /** Capabilities used for ranking a given source kind (mock sources rank against the mock engine). */
  capabilitiesFor(kind: PlaybackSource['kind']): PlaybackCapabilities | undefined {
    return this.engines.find((e) => e.capabilities.sourceKinds.includes(kind))?.capabilities;
  }

  load(source: PlaybackSource, options?: LoadOptions) {
    const engine = this.engines.find((e) => e.capabilities.sourceKinds.includes(source.kind)) ?? this.engines[0];
    if (engine !== this.active) {
      this.active.unload();
      this.active.attach(null);
      this.active = engine;
      engine.attach(this.container);
      // Carry the current preferences over to the engine that takes over.
      if (this.subtitleStyle) engine.setSubtitleStyle?.(this.subtitleStyle);
      if (this.audioLanguages.length) engine.setAudioPreferences?.(this.audioLanguages);
    }
    return engine.load(source, options);
  }

  play() {
    this.active.play();
  }
  pause() {
    this.active.pause();
  }
  seek(s: number) {
    this.active.seek(s);
  }
  setVolume(v: number) {
    this.active.setVolume(v);
  }
  setMuted(m: boolean) {
    this.active.setMuted(m);
  }
  setSubtitleTrack(url: string | null, lang?: string) {
    this.active.setSubtitleTrack(url, lang);
  }
  setAudioTrack(id: string) {
    this.active.setAudioTrack?.(id);
  }
  setSubtitleStyle(style: SubtitleStyle): boolean {
    this.subtitleStyle = style;
    return this.active.setSubtitleStyle?.(style) ?? false;
  }
  setAudioPreferences(languages: string[]) {
    this.audioLanguages = languages;
    this.engines.forEach((e) => e.setAudioPreferences?.(languages));
  }
  /** Whether the engine currently playing can switch audio tracks. */
  canSwitchAudio() {
    return typeof this.active.setAudioTrack === 'function';
  }
  getState() {
    return this.active.getState();
  }
  subscribe(listener: (s: EngineState) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  attach(container: HTMLElement | null) {
    this.container = container;
    this.active.attach(container);
  }
  unload() {
    this.active.unload();
  }
  destroy() {
    this.unsubs.forEach((u) => u());
    this.engines.forEach((e) => e.destroy());
  }
}
