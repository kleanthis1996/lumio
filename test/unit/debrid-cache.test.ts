import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AddonStreams, RawStream } from '../../src/integrations/stremio/types';
import { INITIAL_ENGINE_STATE } from '../../src/playback/engines/base';
import { isPlaceholderVideo } from '../../src/playback/content';
import { normalizeCandidates } from '../../src/playback/normalize';
import { InMemoryFailureHistory, PlaybackOrchestrator } from '../../src/playback/orchestrator';
import { attemptOrder, cacheStatusOf, rankCandidates } from '../../src/playback/ranking';
import type { EngineState, PlaybackEngine, PlaybackSource } from '../../src/playback/types';
import { NATIVE_CAPS } from '../fixtures/caps';

const c = (label: string, detail = '') => ({ label, detail, filename: undefined });

describe('debrid: ready versions before ones still downloading', () => {
  it('reads the marks addons use', () => {
    assert.equal(cacheStatusOf(c('[TB+] Torrentio 1080p')), 'ready');
    assert.equal(cacheStatusOf(c('[RD download] Torrentio 1080p')), 'pending');
    assert.equal(cacheStatusOf(c('[TORBOX⚡] Comet 4K')), 'ready');
    assert.equal(cacheStatusOf(c('[TORBOX⬇️] Comet 4K')), 'pending');
    assert.equal(cacheStatusOf(c('MediaFusion ⏳ 1080p')), 'pending');
    assert.equal(cacheStatusOf(c('Film 1080p', 'uncached')), 'pending');
    assert.equal(cacheStatusOf(c('Some addon 1080p', 'Download speed great')), null);
    assert.equal(cacheStatusOf(c('Plain 1080p')), null);
  });

  it('a ready 720p comes before a 4K that still has to download; pending ones are still tried last', () => {
    const streams: RawStream[] = [
      { url: 'https://x/4k.mp4', name: '[TB download] Torrentio\n4k', title: 'Film.2020.2160p.mp4' },
      { url: 'https://x/720.mp4', name: '[TB+] Torrentio\n720p', title: 'Film.2020.720p.mp4' },
      { url: 'https://x/1080.mp4', name: '[TB+] Torrentio\n1080p', title: 'Film.2020.1080p.mp4' },
    ];
    const ranked = rankCandidates(normalizeCandidates([{ addonId: 'a', addonName: 'A', streams }]), NATIVE_CAPS, { maxResolution: 2160, preferHdr: true, hideNotWebReady: false });
    assert.deepEqual(
      attemptOrder(ranked, 10).map((r) => r.candidate.source.url),
      ['https://x/1080.mp4', 'https://x/720.mp4', 'https://x/4k.mp4'],
    );
  });
});

describe('the "being downloaded" notice video', () => {
  it('is recognised by its length', () => {
    assert.equal(isPlaceholderVideo(45), true);
    assert.equal(isPlaceholderVideo(6 * 60, { runtimeSec: 120 * 60 }), true);
    assert.equal(isPlaceholderVideo(110 * 60, { runtimeSec: 120 * 60 }), false);
    assert.equal(isPlaceholderVideo(22 * 60, { season: 1, runtimeSec: 120 * 60 }), false, 'episodes: only the 2-minute rule');
    assert.equal(isPlaceholderVideo(0), false, 'unknown length');
    assert.equal(isPlaceholderVideo(20 * 60), false);
  });

  it('on the TVs, playback moves on to the next version', async () => {
    let emit: (s: EngineState) => void = () => undefined;
    const loads: string[] = [];
    const engine: PlaybackEngine = {
      capabilities: { ...NATIVE_CAPS, sourceKinds: ['http'] },
      async load(source: PlaybackSource) {
        loads.push(source.url!);
      },
      play() {},
      pause() {},
      seek() {},
      setVolume() {},
      setMuted() {},
      setSubtitleTrack() {},
      getState: () => INITIAL_ENGINE_STATE,
      subscribe(l: (s: EngineState) => void) {
        emit = l;
        return () => undefined;
      },
      attach() {},
      unload() {},
      destroy() {},
    } as unknown as PlaybackEngine;
    const streams: AddonStreams[] = [{ addonId: 'a', addonName: 'A', streams: [{ url: 'https://x/a.mp4', name: '1080p' }, { url: 'https://x/b.mp4', name: '720p' }] }];
    const orch = new PlaybackOrchestrator({ engine, history: new InMemoryFailureHistory(), fetchStreams: async () => streams, preferences: () => ({ maxResolution: 2160, preferHdr: true, hideNotWebReady: false, maxAttempts: 3 }), attemptTimeoutMs: 1000 });
    await orch.start({ type: 'movie', metaId: 'm', videoId: 'm', expected: { runtimeSec: 7200 } });
    assert.deepEqual(loads, ['https://x/a.mp4']);
    emit({ ...INITIAL_ENGINE_STATE, status: 'playing', position: 1, duration: 40 });
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(loads, ['https://x/a.mp4', 'https://x/b.mp4']);
    // The film itself (2 h) is left alone.
    emit({ ...INITIAL_ENGINE_STATE, status: 'playing', position: 1, duration: 7100 });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(loads.length, 2);
  });
});
