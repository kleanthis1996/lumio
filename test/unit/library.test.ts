import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { MetaDetail, Video } from '../../src/integrations/stremio/types';
import { createStore, is, storage } from '../../src/stores/createStore';
import { libraryActions, libraryStore } from '../../src/stores/library';
import { resolvePlayTarget, nextEpisode } from '../../src/features/details/playTarget';

const video = (s: number, e: number): Video => ({ id: `show:${s}:${e}`, title: `S${s}E${e}`, season: s, episode: e });
const show: MetaDetail = {
  id: 'show',
  type: 'series',
  name: 'Show',
  posterShape: 'poster',
  genres: ['Drama'],
  cast: [],
  directors: [],
  writers: [],
  links: [],
  videos: [video(0, 1), video(1, 1), video(1, 2), video(2, 1)],
  trailerYtIds: [],
  isLive: false,
};
const movie: MetaDetail = { ...show, id: 'movie', type: 'movie', name: 'Film', videos: [] };

describe('library', () => {
  beforeEach(() => libraryActions.clear());

  it('adds, toggles and removes My List items without duplicates', () => {
    libraryActions.add(movie);
    libraryActions.add(movie);
    assert.equal(libraryStore.getState().list.length, 1);
    assert.equal(libraryActions.toggle(movie), false);
    assert.equal(libraryStore.getState().list.length, 0);
    assert.equal(libraryActions.toggle(show), true);
    assert.equal(libraryStore.getState().list[0].id, 'show');
  });

  it('records progress and creates a Continue Watching entry', () => {
    libraryActions.recordProgress(movie, null, 1200, 6000);
    const s = libraryStore.getState();
    assert.equal(s.progress.movie.position, 1200);
    assert.equal(s.continueWatching[0].metaId, 'movie');
    const t = resolvePlayTarget(movie, s.continueWatching[0], s.progress, s.watched);
    assert.deepEqual([t.label, t.resumeAt], ['Resume', 1200]);
  });

  it('marks a finished episode watched and advances Continue Watching to the next one', () => {
    const [, e1, e2] = show.videos;
    libraryActions.recordProgress(show, e1, 1000, 1500, nextEpisode(show, e1));
    let s = libraryStore.getState();
    assert.equal(s.continueWatching[0].videoId, e1.id);
    libraryActions.recordProgress(show, e1, 1490, 1500, nextEpisode(show, e1));
    s = libraryStore.getState();
    assert.ok(s.watched[e1.id]);
    assert.equal(s.continueWatching[0].videoId, e2.id);
    const t = resolvePlayTarget(show, s.continueWatching[0], s.progress, s.watched);
    assert.equal(t.videoId, e2.id);
    assert.equal(t.label, 'Continue S1 E2');
  });

  it('removes a series from Continue Watching after the final episode', () => {
    const last = show.videos[3];
    libraryActions.recordProgress(show, last, 1499, 1500, nextEpisode(show, last));
    assert.equal(libraryStore.getState().continueWatching.length, 0);
  });

  it('starts series at the first regular episode, skipping specials', () => {
    const t = resolvePlayTarget(show, undefined, {}, {});
    assert.equal(t.videoId, 'show:1:1');
    assert.equal(t.label, 'Play S1 E1');
  });

  it('supports manual watched toggles and removal from Continue Watching', () => {
    libraryActions.setWatched('show:1:1', true);
    assert.ok(libraryStore.getState().watched['show:1:1']);
    libraryActions.setWatched('show:1:1', false);
    assert.equal(libraryStore.getState().watched['show:1:1'], undefined);
    libraryActions.recordProgress(movie, null, 600, 6000);
    libraryActions.removeFromContinue('movie');
    assert.equal(libraryStore.getState().continueWatching.length, 0);
  });
});

describe('persistence', () => {
  it('persists through the storage backend and restores validated data', () => {
    storage.useMemoryBackend();
    const make = () =>
      createStore(
        { items: [] as string[] },
        {
          persist: {
            key: 'test-store',
            version: 1,
            pick: (s) => s,
            restore: (raw) => (is.record(raw) && is.array(raw.items) ? { items: raw.items.filter(is.string) } : null),
          },
        },
      );
    const a = make();
    a.setState({ items: ['x', 'y'] });
    const b = make();
    assert.deepEqual(b.getState().items, ['x', 'y']);
  });

  it('ignores corrupt stored data instead of crashing', () => {
    storage.useMemoryBackend();
    storage.backend.setItem('lumio:corrupt', '{not json');
    storage.backend.setItem('lumio:wrong-shape', JSON.stringify({ v: 1, data: { items: 'nope' } }));
    const mk = (key: string) =>
      createStore({ items: ['default'] }, { persist: { key, version: 1, pick: (s) => s, restore: (raw) => (is.record(raw) && is.array(raw.items) ? { items: raw.items.filter(is.string) } : null) } });
    assert.deepEqual(mk('corrupt').getState().items, ['default']);
    assert.deepEqual(mk('wrong-shape').getState().items, ['default']);
  });

  it('reports storage usage per key', () => {
    storage.useMemoryBackend();
    storage.write('abc', 1, { hello: 'world' });
    const u = storage.usage();
    assert.equal(u.length, 1);
    assert.equal(u[0].key, 'abc');
    assert.ok(u[0].bytes > 0);
  });
});
