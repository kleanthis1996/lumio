import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AddonStreams } from '../../src/integrations/stremio/types';
import { INITIAL_ENGINE_STATE } from '../../src/playback/engines/base';
import { MockPlaybackEngine } from '../../src/playback/engines/mockEngine';
import { InMemoryFailureHistory, PlaybackOrchestrator } from '../../src/playback/orchestrator';
import { PlaybackError, type EngineState, type PlaybackEngine, type PlaybackErrorKind, type PlaybackSource } from '../../src/playback/types';
import { NATIVE_CAPS } from '../fixtures/caps';

/** Engine whose load() outcome is scripted per URL. */
class ScriptedEngine implements PlaybackEngine {
  readonly capabilities = { ...NATIVE_CAPS, sourceKinds: ['http' as const] };
  loads: string[] = [];
  unloads = 0;
  constructor(private outcomes: Record<string, PlaybackErrorKind | 'ok' | 'hang' | { kind: PlaybackErrorKind; specific: boolean }>) {}
  async load(source: PlaybackSource, options: { signal?: AbortSignal } = {}) {
    this.loads.push(source.url!);
    const o = this.outcomes[source.url!] ?? 'ok';
    if (o === 'ok') return;
    if (o === 'hang') {
      await new Promise((_, reject) => options.signal?.addEventListener('abort', () => reject(new PlaybackError('aborted', 'x', false))));
      return;
    }
    if (typeof o === 'object') throw new PlaybackError(o.kind, 'scripted', o.specific);
    throw new PlaybackError(o, 'scripted');
  }
  play() {}
  pause() {}
  seek() {}
  setVolume() {}
  setMuted() {}
  setSubtitleTrack() {}
  getState(): EngineState {
    return INITIAL_ENGINE_STATE;
  }
  subscribe() {
    return () => undefined;
  }
  attach() {}
  unload() {
    this.unloads++;
  }
  destroy() {}
}

const STREAMS: AddonStreams[] = [
  {
    addonId: 'a',
    addonName: 'A',
    streams: [
      { url: 'https://x/4k.mp4', name: '2160p' },
      { url: 'https://x/1080.mp4', name: '1080p' },
      { url: 'https://x/720.mp4', name: '720p' },
      { infoHash: 'f'.repeat(40), name: '2160p torrent' },
    ],
  },
];

function setup(outcomes: ConstructorParameters<typeof ScriptedEngine>[0], { streams = STREAMS, maxAttempts = 3, timeout = 1000 } = {}) {
  const engine = new ScriptedEngine(outcomes);
  const history = new InMemoryFailureHistory();
  const orch = new PlaybackOrchestrator({
    engine,
    history,
    fetchStreams: async () => streams,
    preferences: () => ({ maxResolution: 2160, preferHdr: true, hideNotWebReady: true, maxAttempts }),
    attemptTimeoutMs: timeout,
  });
  return { engine, history, orch };
}

const REQ = { type: 'movie', metaId: 'm', videoId: 'm' };

describe('playback orchestration', () => {
  it('plays the best eligible candidate first', async () => {
    const { engine, orch } = setup({});
    const s = await orch.start(REQ);
    assert.equal(s.phase, 'active');
    assert.deepEqual(engine.loads, ['https://x/4k.mp4']);
    assert.equal(s.attempts[0].outcome, 'success');
  });

  it('falls back to the next candidate when one fails, and records history', async () => {
    const { engine, orch, history } = setup({ 'https://x/4k.mp4': 'network', 'https://x/1080.mp4': 'decode' });
    const s = await orch.start(REQ);
    assert.equal(s.phase, 'active');
    assert.deepEqual(engine.loads, ['https://x/4k.mp4', 'https://x/1080.mp4', 'https://x/720.mp4']);
    assert.deepEqual(
      s.attempts.map((a) => a.outcome),
      ['failed', 'failed', 'success'],
    );
    assert.equal(s.attempts[0].error?.kind, 'network');
    assert.equal(Object.keys(history.snapshot()).length, 2);
    assert.equal(engine.unloads, 2);
  });

  it('stops after maxAttempts and reports a user-friendly failure', async () => {
    const { engine, orch } = setup({ 'https://x/4k.mp4': 'network', 'https://x/1080.mp4': 'network', 'https://x/720.mp4': 'network' }, { maxAttempts: 2 });
    const s = await orch.start(REQ);
    assert.equal(s.phase, 'failed');
    assert.equal(engine.loads.length, 2);
    assert.equal(s.error!.kind, 'network');
  });

  it('treats timeouts as candidate failures', async () => {
    const { orch } = setup({ 'https://x/4k.mp4': 'hang' }, { timeout: 30 });
    const s = await orch.start(REQ);
    assert.equal(s.phase, 'active');
    assert.equal(s.attempts[0].error?.kind, 'timeout');
  });

  it('does not keep trying after a non-candidate-specific error', async () => {
    const { engine, orch } = setup({ 'https://x/4k.mp4': { kind: 'unknown', specific: false } });
    const s = await orch.start(REQ);
    assert.equal(s.phase, 'failed');
    assert.equal(engine.loads.length, 1);
  });

  it('uses failure history on the next session to skip a known-bad source', async () => {
    const { engine, orch } = setup({ 'https://x/4k.mp4': 'network' });
    await orch.start(REQ);
    engine.loads = [];
    const s = await orch.start(REQ);
    assert.equal(engine.loads[0], 'https://x/1080.mp4');
    assert.equal(s.phase, 'active');
  });

  it('reports "no streams" and "no eligible streams" distinctly', async () => {
    const none = await setup({}, { streams: [{ addonId: 'a', addonName: 'A', streams: [], error: 'The addon took too long to respond.' }] }).orch.start(REQ);
    assert.equal(none.error?.kind, 'no-streams');
    assert.equal(none.addonErrors.length, 1);
    const torrentsOnly = await setup({}, { streams: [{ addonId: 'a', addonName: 'A', streams: [{ infoHash: 'f'.repeat(40) }] }] }).orch.start(REQ);
    assert.equal(torrentsOnly.error?.kind, 'no-eligible-streams');
    assert.equal(torrentsOnly.candidates[0].eligibility.reasons[0].code, 'needs-native-torrent');
  });

  it('can be cancelled mid-attempt', async () => {
    const { orch } = setup({ 'https://x/4k.mp4': 'hang' }, { timeout: 10_000 });
    const p = orch.start(REQ);
    await new Promise((r) => setTimeout(r, 10));
    orch.cancel();
    const s = await p;
    assert.equal(s.phase, 'cancelled');
  });

  it('plays a manually chosen candidate (Advanced Sources)', async () => {
    const { engine, orch } = setup({});
    await orch.start(REQ);
    const target = orch.getState().candidates.find((c) => c.candidate.label === '720p')!;
    const s = await orch.playCandidate(target.candidate.id);
    assert.equal(s.phase, 'active');
    assert.equal(engine.loads.at(-1), 'https://x/720.mp4');
  });
});

describe('mock playback engine', () => {
  it('simulates start-up, playback progress, seeking and requested failures', async () => {
    MockPlaybackEngine.startupMs = 5;
    MockPlaybackEngine.tickMs = 5;
    const e = new MockPlaybackEngine();
    await e.load({ kind: 'mock', url: 'mock://lumio-demo/x?duration=600' }, { startPosition: 10 });
    assert.equal(e.getState().status, 'ready');
    assert.equal(e.getState().position, 10);
    assert.equal(e.getState().simulated, true);
    e.play();
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(e.getState().position > 10);
    e.pause();
    assert.equal(e.getState().status, 'paused');
    e.seek(5000);
    assert.ok(e.getState().position < 600);
    await assert.rejects(e.load({ kind: 'mock', url: 'mock://lumio-demo-fail/x?fail=source-unavailable' }), (err: unknown) => err instanceof PlaybackError && err.kind === 'source-unavailable');
    await assert.rejects(e.load({ kind: 'http', url: 'https://x/y.mp4' }), (err: unknown) => err instanceof PlaybackError && err.kind === 'unsupported-format');
    e.destroy();
  });
});
