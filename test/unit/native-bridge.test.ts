import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AddonStreams } from '../../src/integrations/stremio/types';
import { MockPlaybackEngine } from '../../src/playback/engines/mockEngine';
import { detectNativeBridge, NativeBridgeEngine, parseCapabilities, type NativeBridge } from '../../src/playback/engines/nativeBridgeEngine';
import { RoutingEngine } from '../../src/playback/engines/routingEngine';
import { InMemoryFailureHistory, PlaybackOrchestrator } from '../../src/playback/orchestrator';
import { pickAudioTrack } from '../../src/playback/tracks';

type Sink = { __lumioNativeEvent?: (json: string) => void; LumioNative?: unknown };

/** In-memory stand-in for the Android host: records calls, lets the test emit events. */
class FakeHost implements NativeBridge {
  calls: [string, ...unknown[]][] = [];
  version = 1;
  caps = JSON.stringify({ displayName: 'Media3', sourceKinds: ['http', 'hls', 'torrent'], containers: ['mp4', 'mkv', 'ts'], videoCodecs: ['h264', 'hevc'], hdr: true });
  autoLoad: 'ok' | 'error' | 'never' = 'ok';
  constructor(readonly sink: Sink) {}
  emit(e: object) {
    this.sink.__lumioNativeEvent?.(JSON.stringify(e));
  }
  protocolVersion() {
    return this.version;
  }
  getCapabilities() {
    return this.caps;
  }
  load(requestId: string, payload: string) {
    this.calls.push(['load', requestId, JSON.parse(payload)]);
    if (this.autoLoad === 'ok') queueMicrotask(() => this.emit({ type: 'loaded', requestId, duration: 5400 }));
    if (this.autoLoad === 'error') queueMicrotask(() => this.emit({ type: 'loadError', requestId, kind: 'decode', message: 'no decoder' }));
  }
  play() {
    this.calls.push(['play']);
  }
  pause() {
    this.calls.push(['pause']);
  }
  seek(s: number) {
    this.calls.push(['seek', s]);
  }
  setVolume(v: number) {
    this.calls.push(['setVolume', v]);
  }
  setMuted(m: boolean) {
    this.calls.push(['setMuted', m]);
  }
  setSubtitleTrack(url: string, lang: string) {
    this.calls.push(['setSubtitleTrack', url, lang]);
  }
  setAudioTrack(id: string) {
    this.calls.push(['setAudioTrack', id]);
  }
  unload() {
    this.calls.push(['unload']);
  }
  release() {
    this.calls.push(['release']);
  }
}

function setup() {
  const sink: Sink = {};
  const host = new FakeHost(sink);
  sink.LumioNative = host;
  return { sink, host, engine: new NativeBridgeEngine(host, sink) };
}

const tick = () => new Promise((r) => setTimeout(r, 5));

describe('native bridge: detection and capabilities', () => {
  it('detects only a compatible bridge', () => {
    const sink: Sink = {};
    assert.equal(detectNativeBridge(sink), null, 'desktop browser: no bridge');
    const host = new FakeHost(sink);
    sink.LumioNative = host;
    assert.equal(detectNativeBridge(sink), host);
    host.version = 2;
    assert.equal(detectNativeBridge(sink), null, 'unknown protocol version is refused');
    sink.LumioNative = { load() {} };
    assert.equal(detectNativeBridge(sink), null, 'incomplete bridge is refused');
  });

  it('validates capabilities and falls back safely on garbage', () => {
    const caps = parseCapabilities(JSON.stringify({ sourceKinds: ['http', 'torrent', 'mock', 'ftp'], containers: ['mkv', 'exe'], videoCodecs: ['hevc', 'x'], hdr: 'yes' }));
    assert.deepEqual(caps.sourceKinds, ['http', 'torrent'], 'mock and unknown kinds dropped');
    assert.deepEqual(caps.containers, ['mkv']);
    assert.deepEqual(caps.videoCodecs, ['hevc']);
    assert.equal(caps.hdr, false, 'only literal true counts');
    assert.equal(caps.requiresWebReady, false);
    assert.deepEqual(parseCapabilities('not json').sourceKinds, ['http', 'hls']);
  });
});

describe('native bridge: playback engine', () => {
  it('loads through the bridge and resolves only when the host reports "loaded"', async () => {
    const { host, engine } = setup();
    host.autoLoad = 'never';
    let resolved = false;
    const p = engine.load({ kind: 'http', url: 'https://cdn/x.mkv' }, { startPosition: 42 }).then(() => (resolved = true));
    await tick();
    assert.equal(resolved, false, 'not "playable" before the host confirms');
    const [, requestId, payload] = host.calls[0];
    assert.deepEqual(payload, { kind: 'http', url: 'https://cdn/x.mkv', startPosition: 42 });
    host.emit({ type: 'loaded', requestId: 'someone-else' });
    await tick();
    assert.equal(resolved, false, 'events for other requests are ignored');
    host.emit({ type: 'loaded', requestId, duration: 7200 });
    await p;
    assert.equal(engine.getState().status, 'ready');
    assert.equal(engine.getState().duration, 7200);
  });

  it('maps load errors to PlaybackError kinds', async () => {
    const { host, engine } = setup();
    host.autoLoad = 'error';
    await assert.rejects(engine.load({ kind: 'http', url: 'https://x/y' }), (e: unknown) => (e as { kind: string }).kind === 'decode');
  });

  it('refuses source kinds the host did not declare', async () => {
    const { engine } = setup();
    await assert.rejects(engine.load({ kind: 'youtube', ytId: 'abc' }), (e: unknown) => (e as { kind: string }).kind === 'unsupported-format');
  });

  it('cancels a pending load and tells the host to unload', async () => {
    const { host, engine } = setup();
    host.autoLoad = 'never';
    const ac = new AbortController();
    const p = engine.load({ kind: 'http', url: 'https://x/y' }, { signal: ac.signal });
    ac.abort();
    await assert.rejects(p, (e: unknown) => (e as { kind: string }).kind === 'aborted');
    assert.ok(host.calls.some((c) => c[0] === 'unload'));
  });

  it('forwards controls and clamps values', () => {
    const { host, engine } = setup();
    engine.play();
    engine.seek(-5);
    engine.setVolume(3);
    engine.setSubtitleTrack(null);
    engine.setAudioTrack('a2');
    assert.deepEqual(host.calls, [['play'], ['seek', 0], ['setVolume', 1], ['setSubtitleTrack', '', ''], ['setAudioTrack', 'a2']]);
  });

  it('applies state and audio-track events, ignoring malformed ones', () => {
    const { host, engine } = setup();
    host.emit({ type: 'state', status: 'playing', position: 12.5, buffered: 40 });
    host.emit({ type: 'state', status: 'exploded', position: 'NaN' });
    host.sink.__lumioNativeEvent?.('{broken');
    assert.equal(engine.getState().status, 'playing');
    assert.equal(engine.getState().position, 12.5);
    host.emit({ type: 'tracks', audio: [{ id: 'a1', language: 'eng', selected: true }, { id: 'a2', language: 'ell', label: 'Ελληνικά 5.1' }, { nope: 1 }] });
    assert.deepEqual(
      engine.getState().audioTracks.map((x) => [x.id, x.language, x.selected]),
      [
        ['a1', 'eng', true],
        ['a2', 'ell', false],
      ],
    );
  });

  it('restores the previous event sink and releases the host on destroy', () => {
    const sink: Sink = {};
    const previous = () => undefined;
    sink.__lumioNativeEvent = previous;
    const host = new FakeHost(sink);
    const engine = new NativeBridgeEngine(host, sink);
    assert.notEqual(sink.__lumioNativeEvent, previous);
    engine.destroy();
    assert.equal(sink.__lumioNativeEvent, previous);
    assert.ok(host.calls.some((c) => c[0] === 'release'));
  });
});

describe('native bridge: with Smart Play', () => {
  const streams: AddonStreams[] = [
    {
      addonId: 'a',
      addonName: 'A',
      streams: [
        { infoHash: 'a'.repeat(40), name: '2160p HEVC' },
        { url: 'https://x/1080.mkv', name: '1080p HEVC' },
        { url: 'https://x/720.mp4', name: '720p' },
      ],
    },
  ];

  it('makes torrents and MKV/HEVC eligible when the native player declares them, and recovers mid-play', async () => {
    const { host, engine } = setup();
    const routing = new RoutingEngine([new MockPlaybackEngine(), engine]);
    const orch = new PlaybackOrchestrator({
      engine: routing,
      history: new InMemoryFailureHistory(),
      fetchStreams: async () => streams,
      preferences: () => ({ maxResolution: 2160, preferHdr: true, hideNotWebReady: true, maxAttempts: 3 }),
    });
    const s = await orch.start({ type: 'movie', metaId: 'm', videoId: 'm' });
    assert.equal(s.phase, 'active');
    // Direct HTTP is preferred by design; the torrent is eligible as the next option.
    assert.equal(s.current?.candidate.label, '1080p HEVC');
    assert.ok(s.candidates.every((c) => c.eligibility.eligible));
    host.emit({ type: 'state', status: 'playing', position: 1800 });
    host.emit({ type: 'error', kind: 'network', message: 'connection reset' });
    await tick();
    assert.equal(orch.getState().current?.candidate.source.kind, 'torrent');
    const lastLoad = host.calls.filter((c) => c[0] === 'load').at(-1)!;
    assert.deepEqual(lastLoad[2], { kind: 'torrent', infoHash: 'a'.repeat(40), startPosition: 1800 });
    orch.dispose();
  });

  it('picks the preferred audio track among those the stream really has', () => {
    const tracks = [
      { id: 'a1', language: 'eng', selected: true },
      { id: 'a2', language: 'gre', selected: false },
    ];
    assert.equal(pickAudioTrack(tracks, 'el')?.id, 'a2');
    assert.equal(pickAudioTrack(tracks, 'en'), null, 'already selected');
    assert.equal(pickAudioTrack(tracks, null), null);
    assert.equal(pickAudioTrack([{ id: 'a1', language: 'eng', selected: true }], 'el'), null);
  });
});
