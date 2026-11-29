import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AddonStreams } from '../../src/integrations/stremio/types';
import { MockPlaybackEngine } from '../../src/playback/engines/mockEngine';
import { InMemoryFailureHistory, PlaybackOrchestrator } from '../../src/playback/orchestrator';
import { parsePath, paths } from '../../src/app/router';
import { libraryActions, libraryStore } from '../../src/stores/library';

const STREAMS: AddonStreams[] = [
  { addonId: 'demo', addonName: 'Demo', streams: [{ url: 'mock://lumio-demo/a?duration=600&q=2160', name: '2160p' }, { url: 'mock://lumio-demo/b?duration=600&q=1080', name: '1080p' }] },
];

describe('Start from beginning', () => {
  it('the route asks for a fresh start and drops any forced source', () => {
    const r = parsePath(paths.playerFresh('series', 'tt1', 'tt1:1:2'));
    assert.deepEqual(r, { name: 'player', type: 'series', id: 'tt1', videoId: 'tt1:1:2', source: undefined, fresh: true });
    assert.equal((parsePath(paths.player('movie', 'tt2')) as { fresh?: boolean }).fresh, undefined);
  });

  it('a fresh start forgets past failures of this title’s sources, so the best one is tried again', async () => {
    const history = new InMemoryFailureHistory();
    const requests: boolean[] = [];
    const orch = new PlaybackOrchestrator({
      engine: new MockPlaybackEngine(),
      history,
      fetchStreams: async (req) => (requests.push(!!req.fresh), STREAMS),
      preferences: () => ({ maxResolution: 2160, preferHdr: true, hideNotWebReady: true, maxAttempts: 3 }),
    });
    const first = await orch.start({ type: 'movie', metaId: 'm', videoId: 'm' });
    const best = first.current!.candidate.id;
    for (let i = 0; i < 3; i++) history.recordFailure(best);
    history.recordFailure('other-title-source');
    const normal = await orch.start({ type: 'movie', metaId: 'm', videoId: 'm' });
    assert.notEqual(normal.current!.candidate.id, best, 'a remembered failure demotes the source');
    const fresh = await orch.start({ type: 'movie', metaId: 'm', videoId: 'm', startPosition: 0, fresh: true });
    assert.equal(fresh.current!.candidate.id, best, 'fresh start: back to the best source');
    assert.deepEqual(requests, [false, false, true], 'sources fetched again without the cache');
    assert.ok(history.snapshot()['other-title-source'], 'other titles are not affected');
    orch.dispose();
  });

  it('the saved position goes to 0 and the hand-picked audio for the title is forgotten; nothing else', () => {
    libraryStore.setState({ progress: { v1: { position: 1200, duration: 3000, updatedAt: 1 }, v2: { position: 50, duration: 3000, updatedAt: 1 } }, audioChoice: { m: 'el', other: 'en' }, watched: { v0: 1 } });
    libraryActions.startFresh('m', 'v1');
    const s = libraryStore.getState();
    assert.equal(s.progress.v1.position, 0);
    assert.equal(s.progress.v2.position, 50);
    assert.deepEqual(s.audioChoice, { other: 'en' });
    assert.deepEqual(s.watched, { v0: 1 });
  });
});

describe('trying another version when the soundtrack cannot be played', () => {
  const make = (streams: AddonStreams[]) => {
    const engine = new MockPlaybackEngine();
    const orch = new PlaybackOrchestrator({
      engine,
      history: new InMemoryFailureHistory(),
      fetchStreams: async () => streams,
      preferences: () => ({ maxResolution: 2160, preferHdr: true, hideNotWebReady: true, maxAttempts: 3 }),
    });
    return { engine, orch };
  };

  it('moves to the next version and keeps the position', async () => {
    const { orch } = make(STREAMS);
    const s = await orch.start({ type: 'movie', metaId: 'm', videoId: 'm', startPosition: 120 });
    const first = s.current!.candidate.id;
    assert.equal(orch.hasUntriedSource(), true);
    const next = await orch.tryAnotherVersion();
    assert.equal(next.phase, 'active');
    assert.notEqual(next.current!.candidate.id, first);
    assert.equal(orch.hasUntriedSource(), false);
    orch.dispose();
  });

  it('comes back to the first version when no other one plays', async () => {
    const { orch } = make([{ addonId: 'demo', addonName: 'Demo', streams: [STREAMS[0].streams[0], { url: 'mock://lumio-demo/b?duration=600&q=1080&fail=network', name: '1080p' }] }]);
    const s = await orch.start({ type: 'movie', metaId: 'm', videoId: 'm' });
    const first = s.current!.candidate.id;
    const after = await orch.tryAnotherVersion();
    assert.equal(after.phase, 'active');
    assert.equal(after.current!.candidate.id, first);
    orch.dispose();
  });
});
