/**
 * Real HTTP integration: runs the fixture addon (scripts/test-addon.mjs) on a local port
 * and exercises LUMIO's integration layer against it over actual network requests.
 */
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
// @ts-expect-error — plain ESM fixture script without type declarations
import { startTestAddon } from '../../scripts/test-addon.mjs';
import { inspectAddon } from '../../src/integrations/stremio/addons/install';
import { fetchCatalog, listCatalogs } from '../../src/integrations/stremio/catalogs/catalogs';
import { searchCatalogs } from '../../src/integrations/stremio/catalogs/search';
import { fetchMeta } from '../../src/integrations/stremio/metadata/meta';
import { fetchStreams } from '../../src/integrations/stremio/streams/streams';
import { fetchSubtitles } from '../../src/integrations/stremio/subtitles/subtitles';
import type { AddonDescriptor } from '../../src/integrations/stremio/types';
import { normalizeCandidates } from '../../src/playback/normalize';
import { attemptOrder, rankCandidates } from '../../src/playback/ranking';
import type { PlaybackCapabilities } from '../../src/playback/types';

let server: Server;
let base = '';
let addon: AddonDescriptor;

const BROWSER_CAPS: PlaybackCapabilities = {
  engineId: 'html5',
  displayName: 'Browser player',
  simulated: false,
  sourceKinds: ['http'],
  containers: ['mp4', 'webm'],
  uncertainContainers: ['mkv'],
  videoCodecs: ['h264', 'vp9'],
  hdr: false,
  requiresWebReady: true,
  subtitles: true,
};

before(async () => {
  server = (await startTestAddon(0)) as Server;
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}`;
});
after(() => server.close());

describe('fixture addon over real HTTP', () => {
  it('inspects and validates the manifest (local http allowed with a warning)', async () => {
    const r = await inspectAddon(`${base}/manifest.json`);
    if (!r.ok) throw new Error(r.errors.join(', '));
    assert.equal(r.manifest.id, 'dev.lumio.test-addon');
    assert.ok(r.warnings.some((w) => w.includes('unencrypted')));
    addon = { transportUrl: r.transportUrl, manifest: r.manifest };
  });

  it('reports a clear error for an unreachable addon', async () => {
    const r = await inspectAddon('http://127.0.0.1:9/manifest.json', { timeoutMs: 1500, retries: 0 });
    assert.equal(r.ok, false);
  });

  it('requests catalogs with genre filtering and search', async () => {
    const ref = listCatalogs([addon], { type: 'movie' })[0];
    const all = await fetchCatalog(ref);
    assert.equal(all.length, 4);
    const scifi = await fetchCatalog(ref, { genre: 'Sci-Fi' });
    assert.deepEqual(
      scifi.map((m) => m.name).sort(),
      ['Color Bars', 'Test Pattern'],
    );
    const search = await searchCatalogs([addon], 'signal');
    assert.equal(search.groups[0].items[0].name, 'Signal Check');
  });

  it('requests metadata and normalises links into cast/directors and episodes', async () => {
    const meta = await fetchMeta([addon], 'series', 'lumiotest:s1');
    assert.deepEqual(meta.cast, ['Ada Fixture', 'Ben Mock']);
    assert.deepEqual(meta.directors, ['Cleo Stub']);
    assert.equal(meta.videos.length, 12);
  });

  it('requests streams and subtitles, then ranks streams for a browser engine', async () => {
    const results = await fetchStreams([addon], 'movie', 'lumiotest:m1');
    assert.equal(results[0].streams.length, 4);
    const ranked = rankCandidates(normalizeCandidates(results), BROWSER_CAPS, { maxResolution: 2160, preferHdr: true, hideNotWebReady: true });
    const order = attemptOrder(ranked, 3);
    // Torrent and not-web-ready sources are ineligible in the browser; the two HTTP MP4s remain.
    assert.deepEqual(
      order.map((r) => r.candidate.quality.resolution),
      [1080, 720],
    );
    const torrent = ranked.find((r) => r.candidate.source.kind === 'torrent')!;
    assert.equal(torrent.eligibility.eligible, false);

    const subs = await fetchSubtitles([addon], 'movie', 'lumiotest:m1');
    assert.deepEqual(
      subs.map((s) => s.lang),
      ['eng', 'ell'],
    );
  });

  it('does not ask addons for ids outside their idPrefixes', async () => {
    const results = await fetchStreams([addon], 'movie', 'tt0111161');
    assert.equal(results.length, 0);
  });
});
