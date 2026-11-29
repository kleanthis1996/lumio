import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { availableMoods, bestFirst, genreSources, newestFirst, pickSurprise, rowSources } from '../../src/features/discover/moods';
import type { AddonDescriptor, MetaPreview } from '../../src/integrations/stremio/types';

const catalog = (type: string, id: string, genres: string[]) => ({ type, id, name: id, extra: [{ name: 'genre', options: genres, isRequired: false }] });
const addon = (catalogs: ReturnType<typeof catalog>[]): AddonDescriptor =>
  ({ transportUrl: 'https://a/manifest.json', manifest: { id: 'a', name: 'A', resources: [{ name: 'catalog' }], types: ['movie', 'series'], catalogs } }) as never;
const meta = (id: string, rating?: number, year?: number): MetaPreview => ({ id, type: 'movie', name: id, imdbRating: rating, year }) as never;

describe('discover by mood', () => {
  const addons = [addon([catalog('movie', 'top', ['Comedy', 'Horror']), catalog('series', 'top', ['Comedy', 'Documentary']), catalog('movie', 'imdbRating', ['Comedy'])])];

  it('offers only moods the installed catalogs can serve, per type', () => {
    assert.deepEqual(
      availableMoods(addons, ['movie', 'series']).map((m) => m.id),
      ['laugh', 'scary', 'real'],
    );
    assert.deepEqual(
      availableMoods(addons, ['series']).map((m) => m.id),
      ['laugh', 'real'],
    );
  });

  it('uses one catalog per type, one request per matching genre', () => {
    const s = genreSources(addons, ['Comedy', 'Horror'], ['movie', 'series']);
    assert.deepEqual(
      s.map((x) => `${x.ref.catalog.type}/${x.ref.catalog.id}:${x.extra.genre}`),
      ['movie/top:Comedy', 'movie/top:Horror', 'series/top:Comedy'],
    );
  });

  it('prefers the named catalog for the ready-made rows', () => {
    assert.deepEqual(
      rowSources(addons, ['movie', 'series'], 'imdbRating').map((x) => `${x.ref.catalog.type}/${x.ref.catalog.id}`),
      ['movie/imdbRating', 'series/top'],
    );
  });

  it('orders best first and newest first, keeping unrated titles last', () => {
    const items = [meta('a', 6, 2020), meta('b', undefined, 2025), meta('c', 8.5, 2019)];
    assert.deepEqual(bestFirst(items).map((m) => m.id), ['c', 'a', 'b']);
    assert.deepEqual(newestFirst(items).map((m) => m.id), ['b', 'a', 'c']);
  });

  it('surprises with a well-rated title not yet watched', () => {
    const pool = [meta('seen', 9), meta('low', 5), meta('good', 7.4)];
    assert.equal(pickSurprise(pool, new Set(['seen']), () => 0.99)?.id, 'good');
    assert.equal(pickSurprise([meta('low', 5)], new Set(), () => 0)?.id, 'low', 'falls back to anything unseen');
    assert.equal(pickSurprise([meta('x', 9)], new Set(['x'])), null);
  });
});
