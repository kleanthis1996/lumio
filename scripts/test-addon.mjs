// A small, controlled Stremio-protocol test addon served over real HTTP.
// It is a fixture for development and automated tests — not a content source.
//
//   npm run test-addon                       -> http://127.0.0.1:7010/manifest.json
//   LUMIO_SAMPLE_VIDEO=/path/clip.mp4 npm run test-addon
//     (optional) serves a video file YOU are authorised to use at /media/sample.mp4
//     so the browser playback engine can be exercised end-to-end.
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';

const GENRES = ['Drama', 'Sci-Fi', 'Comedy'];

const ITEMS = [
  { id: 'lumiotest:m1', type: 'movie', name: 'Test Pattern', genres: ['Sci-Fi'], year: 2021, runtime: '96 min' },
  { id: 'lumiotest:m2', type: 'movie', name: 'Signal Check', genres: ['Drama'], year: 2019, runtime: '104 min' },
  { id: 'lumiotest:m3', type: 'movie', name: 'Calibration Night', genres: ['Comedy'], year: 2023, runtime: '88 min' },
  { id: 'lumiotest:m4', type: 'movie', name: 'Color Bars', genres: ['Drama', 'Sci-Fi'], year: 2018, runtime: '112 min' },
  { id: 'lumiotest:s1', type: 'series', name: 'Fixture Street', genres: ['Comedy'], year: 2020 },
];

function poster(name) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 600"><rect width="400" height="600" fill="#17264A"/><circle cx="200" cy="260" r="120" fill="none" stroke="#5B9CFF" stroke-width="10"/><text x="200" y="500" fill="#F5F7FC" font-family="sans-serif" font-size="34" text-anchor="middle">${name}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export const TEST_MANIFEST = {
  id: 'dev.lumio.test-addon',
  version: '1.0.0',
  name: 'LUMIO Test Addon',
  description: 'Controlled fixture addon for LUMIO development and automated tests.',
  resources: ['catalog', 'meta', { name: 'stream', types: ['movie', 'series'], idPrefixes: ['lumiotest:'] }, 'subtitles'],
  types: ['movie', 'series'],
  idPrefixes: ['lumiotest:'],
  catalogs: [
    {
      type: 'movie',
      id: 'test-movies',
      name: 'Test Movies',
      extra: [{ name: 'genre', options: GENRES }, { name: 'skip' }, { name: 'search' }],
    },
    { type: 'series', id: 'test-series', name: 'Test Series', extra: [{ name: 'search' }] },
  ],
  behaviorHints: { configurable: false },
};

function preview(item) {
  return {
    id: item.id,
    type: item.type,
    name: item.name,
    poster: poster(item.name),
    genres: item.genres,
    releaseInfo: String(item.year),
  };
}

function meta(item) {
  const base = {
    ...preview(item),
    description: `${item.name} is a fixture title used to verify LUMIO's metadata pipeline.`,
    runtime: item.runtime,
    links: [
      { name: 'Ada Fixture', category: 'Cast', url: 'stremio:///search?search=Ada' },
      { name: 'Ben Mock', category: 'Cast', url: 'stremio:///search?search=Ben' },
      { name: 'Cleo Stub', category: 'Directors', url: 'stremio:///search?search=Cleo' },
    ],
    imdbRating: '7.1',
    // A YouTube-shaped id (the e2e test blocks youtube.com, so nothing is fetched).
    trailers: [{ source: 'lumioTest01', type: 'Trailer' }],
  };
  if (item.type === 'series') {
    base.videos = [1, 2, 3].flatMap((season) =>
      [1, 2, 3, 4].map((episode) => ({
        id: `${item.id}:${season}:${episode}`,
        title: `Episode ${episode}`,
        season,
        episode,
        released: new Date(Date.UTC(2020 + season, 0, episode * 7)).toISOString(),
        overview: `Season ${season}, episode ${episode} of ${item.name}.`,
      })),
    );
  }
  return base;
}

function parseExtra(segment) {
  const out = {};
  if (!segment) return out;
  for (const part of segment.split('&')) {
    const [k, v = ''] = part.split('=');
    out[decodeURIComponent(k)] = decodeURIComponent(v);
  }
  return out;
}

function streamsFor(origin) {
  return [
    {
      name: 'LUMIO Test\nTorrent',
      description: 'Fixture.Torrent.2160p.HDR.HEVC.mkv',
      infoHash: '0123456789abcdef0123456789abcdef01234567',
      fileIdx: 0,
    },
    {
      name: 'LUMIO Test\n1080p',
      description: 'Fixture.Missing.1080p.H264.mp4\n💾 1.4 GB',
      url: `${origin}/media/missing.mp4`,
      behaviorHints: { bingeGroup: 'lumiotest-1080p' },
    },
    {
      name: 'LUMIO Test\n720p',
      description: 'Fixture.Sample.720p.H264.AAC.mp4',
      url: `${origin}/media/sample.mp4`,
      behaviorHints: { bingeGroup: 'lumiotest-720p' },
    },
    {
      name: 'LUMIO Test\n1080p MKV',
      description: 'Fixture.NotWebReady.1080p.HEVC.DTS.mkv',
      url: `${origin}/media/notwebready.mkv`,
      behaviorHints: { notWebReady: true },
    },
  ];
}

function json(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'cache-control': 'max-age=60',
  });
  res.end(JSON.stringify(body));
}

export function startTestAddon(port = 7010, host = '127.0.0.1') {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
    const origin = `http://${req.headers.host}`;
    if (req.method === 'OPTIONS') return json(res, 204, {});
    if (url.pathname === '/manifest.json') return json(res, 200, TEST_MANIFEST);

    if (url.pathname === '/media/sample.mp4' && process.env.LUMIO_SAMPLE_VIDEO) {
      const file = process.env.LUMIO_SAMPLE_VIDEO;
      const info = await stat(file).catch(() => null);
      if (!info) return json(res, 404, { err: 'sample video not found' });
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': info.size, 'access-control-allow-origin': '*' });
      return createReadStream(file).pipe(res);
    }

    const m = url.pathname.match(/^\/(catalog|meta|stream|subtitles)\/([^/]+)\/([^/]+?)(?:\/([^/]+))?\.json$/);
    if (!m) return json(res, 404, { err: 'not found' });
    const [, resource, type, rawId, rawExtra] = m;
    const id = decodeURIComponent(rawId);
    const extra = parseExtra(rawExtra);

    if (resource === 'catalog') {
      let items = ITEMS.filter((i) => i.type === type);
      if (id === 'test-movies' && type !== 'movie') items = [];
      if (extra.genre) items = items.filter((i) => i.genres.includes(extra.genre));
      if (extra.search) items = items.filter((i) => i.name.toLowerCase().includes(extra.search.toLowerCase()));
      const skip = Number(extra.skip ?? 0) || 0;
      return json(res, 200, { metas: items.slice(skip, skip + 100).map(preview) });
    }
    if (resource === 'meta') {
      const item = ITEMS.find((i) => i.id === id && i.type === type);
      return item ? json(res, 200, { meta: meta(item) }) : json(res, 404, { err: 'not found' });
    }
    if (resource === 'stream') {
      return json(res, 200, { streams: id.startsWith('lumiotest:') ? streamsFor(origin) : [] });
    }
    if (resource === 'subtitles') {
      return json(res, 200, {
        subtitles: [
          { id: 'fixture-en', url: `${origin}/subs/en.vtt`, lang: 'eng' },
          { id: 'fixture-el', url: `${origin}/subs/el.vtt`, lang: 'ell' },
        ],
      });
    }
    return json(res, 404, { err: 'not found' });
  });
  return new Promise((ok) => server.listen(port, host, () => ok(server)));
}

if (process.argv[1]?.endsWith('test-addon.mjs')) {
  const port = Number(process.env.PORT ?? 7010);
  await startTestAddon(port);
  console.info(`LUMIO test addon: http://127.0.0.1:${port}/manifest.json`);
}
