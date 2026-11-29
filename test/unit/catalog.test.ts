import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import { fetchCatalog, isBrowsable, listCatalogs } from '../../src/integrations/stremio/catalogs/catalogs';
import { rankByQuery, searchCatalogs } from '../../src/integrations/stremio/catalogs/search';
import { inspectAddon } from '../../src/integrations/stremio/addons/install';
import { validateManifest } from '../../src/integrations/stremio/addons/manifest';
import { registerBuiltInTransport } from '../../src/integrations/stremio/client/transport';
import { AddonError } from '../../src/integrations/stremio/client/errors';
import { DEMO_TRANSPORT_URL, DemoTransport } from '../../src/integrations/stremio/demo/demoAddon';
import { fetchMeta } from '../../src/integrations/stremio/metadata/meta';
import { normalizeMetaDetail, normalizeMetaList, seasonsOf } from '../../src/integrations/stremio/metadata/normalize';
import type { AddonDescriptor, MetaPreview } from '../../src/integrations/stremio/types';

describe('metadata normalisation', () => {
  it('drops invalid entries, de-duplicates and sanitises artwork', () => {
    const list = normalizeMetaList({
      metas: [
        { id: 'tt1', type: 'movie', name: 'One', poster: 'https://img/1.jpg', releaseInfo: '1999', imdbRating: '7.5' },
        { id: 'tt1', type: 'movie', name: 'One again' },
        { id: 'tt2', type: 'movie' },
        { id: 'tt3', type: 'movie', name: 'Three', poster: 'javascript:alert(1)', links: [{ name: 'Drama', category: 'Genres', url: 'x' }] },
        'garbage',
      ],
    });
    assert.deepEqual(
      list.map((m) => m.id),
      ['tt1', 'tt3'],
    );
    assert.equal(list[0].year, 1999);
    assert.equal(list[0].imdbRating, 7.5);
    assert.equal(list[1].poster, undefined);
    assert.deepEqual(list[1].genres, ['Drama']);
  });

  it('returns an empty list for malformed catalog responses', () => {
    assert.deepEqual(normalizeMetaList(null), []);
    assert.deepEqual(normalizeMetaList({ metas: 'nope' }), []);
  });

  it('normalises full meta: cast/directors from links, sorted videos, seasons', () => {
    const meta = normalizeMetaDetail({
      meta: {
        id: 'tt9',
        type: 'series',
        name: 'Show',
        links: [
          { name: 'A Actor', category: 'Cast', url: 'x' },
          { name: 'D Director', category: 'Directors', url: 'x' },
        ],
        videos: [
          { id: 'tt9:2:1', title: 'S2E1', season: 2, episode: 1, released: '2021-01-01' },
          { id: 'tt9:0:1', title: 'Special', season: 0, episode: 1 },
          { id: 'tt9:1:2', title: 'S1E2', season: 1, episode: 2 },
          { id: 'tt9:1:1', name: 'S1E1', season: 1, number: 1 },
          { id: 'tt9:1:1', title: 'dup', season: 1, episode: 1 },
        ],
        trailers: [{ source: 'abcdEFGH123', type: 'Trailer' }],
      },
    })!;
    assert.deepEqual(meta.cast, ['A Actor']);
    assert.deepEqual(meta.directors, ['D Director']);
    assert.deepEqual(
      meta.videos.map((v) => v.id),
      ['tt9:0:1', 'tt9:1:1', 'tt9:1:2', 'tt9:2:1'],
    );
    assert.equal(meta.videos[1].title, 'S1E1');
    assert.deepEqual(seasonsOf(meta.videos), [1, 2, 0]);
    assert.deepEqual(meta.trailerYtIds, ['abcdEFGH123']);
  });
});

describe('catalogs via the demo addon (protocol pipeline)', () => {
  let demo: AddonDescriptor;
  before(async () => {
    DemoTransport.latencyMs = 0;
    const r = await inspectAddon(DEMO_TRANSPORT_URL);
    if (!r.ok) throw new Error(r.errors.join(', '));
    demo = { transportUrl: r.transportUrl, manifest: r.manifest };
  });

  it('discovers browsable catalogs from the manifest', () => {
    const refs = listCatalogs([demo], { browsable: true });
    assert.ok(refs.length >= 4);
    assert.ok(refs.every((r) => isBrowsable(r.catalog)));
    assert.deepEqual(
      listCatalogs([demo], { type: 'series' }).map((r) => r.catalog.id),
      ['popular', 'recent'],
    );
  });

  it('fetches a catalog page with genre filtering and pagination', async () => {
    const ref = listCatalogs([demo], { type: 'movie' }).find((r) => r.catalog.id === 'trending')!;
    const page1 = await fetchCatalog(ref);
    const page2 = await fetchCatalog(ref, { skip: page1.length });
    assert.equal(page1.length, 12);
    assert.ok(page2.length > 0);
    assert.equal(new Set([...page1, ...page2].map((m) => m.id)).size, page1.length + page2.length);
    const drama = await fetchCatalog(ref, { genre: 'Drama' });
    assert.ok(drama.length > 0 && drama.every((m) => m.genres.includes('Drama')));
    assert.ok(drama.every((m) => m.sourceAddonId === demo.manifest.id));
  });

  it('only sends extras the catalog declares', async () => {
    const ref = listCatalogs([demo], { type: 'movie' }).find((r) => r.catalog.id === 'recent')!;
    // "recent" does not declare genre; passing one must not filter.
    const all = await fetchCatalog(ref);
    const withGenre = await fetchCatalog(ref, { genre: 'Comedy' });
    assert.equal(withGenre.length, all.length);
  });

  it('fetches meta from the addon that declares it, and errors when none does', async () => {
    const meta = await fetchMeta([demo], 'series', 'lumiodemo:harbor-lights');
    assert.equal(meta.name, 'Harbor Lights');
    assert.ok(meta.videos.length >= 12);
    await assert.rejects(fetchMeta([demo], 'movie', 'tt0111161'), (e: unknown) => e instanceof AddonError && e.kind === 'unsupported');
  });
});

describe('search', () => {
  const okManifest = validateManifest({
    id: 'test.search',
    version: '1.0.0',
    name: 'Search Test',
    types: ['movie', 'series'],
    resources: ['catalog'],
    catalogs: [
      { type: 'series', id: 's', name: 'S', extra: [{ name: 'search', isRequired: true }] },
      { type: 'movie', id: 'm', name: 'M', extra: [{ name: 'search', isRequired: true }] },
    ],
  }).manifest!;
  const failingManifest = { ...okManifest, id: 'test.fail', name: 'Broken' };

  registerBuiltInTransport('lumio-test-search://', (url) => ({
    manifest: async () => ({}),
    resource: async (_res, type, _id, extra) => {
      if (url.includes('fail')) throw new AddonError('network', 'down');
      const q = String(extra?.search ?? '');
      const items = type === 'movie' ? [{ id: 'm1', type, name: `${q} movie` }, { id: 'm2', type, name: `Something ${q}` }] : [{ id: 's1', type, name: q }];
      return { metas: items };
    },
  }));

  it('groups results by type, ranks by match quality and reports failures', async () => {
    const result = await searchCatalogs(
      [
        { transportUrl: 'lumio-test-search://ok/manifest.json', manifest: okManifest },
        { transportUrl: 'lumio-test-search://fail/manifest.json', manifest: failingManifest },
      ],
      'Orbit',
    );
    assert.deepEqual(
      result.groups.map((g) => g.type),
      ['movie', 'series'],
    );
    assert.equal(result.groups[0].items[0].name, 'Orbit movie');
    assert.equal(result.failures.length, 2);
    assert.equal(result.failures[0].addon, 'Broken');
  });

  it('ranks exact > prefix > word prefix > contains', () => {
    const mk = (name: string) => ({ id: name, type: 'movie', name, genres: [], posterShape: 'poster' }) as MetaPreview;
    const ranked = rankByQuery([mk('The Orbit'), mk('Orbiters'), mk('Corbit'), mk('Orbit')], 'orbit');
    assert.deepEqual(
      ranked.map((m) => m.name),
      ['Orbit', 'Orbiters', 'The Orbit', 'Corbit'],
    );
  });
});
