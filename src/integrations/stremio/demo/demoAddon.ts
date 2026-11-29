import { hashString } from '../../../utils/hash';
import { AddonError } from '../client/errors';
import { DEMO_SCHEME, registerBuiltInTransport, type AddonTransport } from '../client/transport';
import type { CatalogExtraArgs, RawStream } from '../types';
import { backdropArt, posterArt, thumbnailArt } from './artwork';
import { DEMO_GENRES, DEMO_TITLES, type DemoTitle } from './catalog';

/**
 * The LUMIO Demo addon: a protocol-conformant addon served in-process from fixtures.
 * Its responses are shaped exactly like HTTP addon responses and go through the same
 * validation and normalisation as real addons. All streams are `mock://` URLs that only
 * the simulated playback engine accepts.
 */

export const DEMO_TRANSPORT_URL = `${DEMO_SCHEME}catalog/manifest.json`;
export const DEMO_ADDON_ID = 'app.lumio.demo';
export const DEMO_ID_PREFIX = 'lumiodemo:';
const PAGE = 12;

export const DEMO_MANIFEST = {
  id: DEMO_ADDON_ID,
  version: '1.0.0',
  name: 'LUMIO Demo Library',
  description: 'Built-in demo content with original placeholder artwork and simulated streams. Not real titles.',
  types: ['movie', 'series'],
  idPrefixes: [DEMO_ID_PREFIX],
  resources: ['catalog', 'meta', 'stream', 'subtitles'],
  catalogs: [
    { type: 'movie', id: 'trending', name: 'Trending Movies', extra: [{ name: 'genre', options: DEMO_GENRES }, { name: 'search' }, { name: 'skip' }] },
    { type: 'series', id: 'popular', name: 'Popular Series', extra: [{ name: 'genre', options: DEMO_GENRES }, { name: 'search' }, { name: 'skip' }] },
    { type: 'movie', id: 'recent', name: 'Recently Added Movies', extra: [{ name: 'skip' }] },
    { type: 'series', id: 'recent', name: 'New Series', extra: [{ name: 'skip' }] },
  ],
  behaviorHints: { configurable: false },
};

const idOf = (t: DemoTitle) => `${DEMO_ID_PREFIX}${t.slug}`;

function preview(t: DemoTitle) {
  return {
    id: idOf(t),
    type: t.type,
    name: t.name,
    poster: posterArt(idOf(t), t.name, t.art),
    posterShape: 'poster',
    background: backdropArt(idOf(t), t.art),
    description: t.synopsis,
    releaseInfo: t.type === 'series' ? `${t.year}–` : String(t.year),
    imdbRating: t.rating.toFixed(1),
    genres: t.genres,
    runtime: `${t.runtimeMin} min`,
  };
}

function meta(t: DemoTitle) {
  const base = {
    ...preview(t),
    cast: t.cast,
    director: [t.director],
    language: 'English',
    country: 'LUMIO Demo',
  };
  if (t.type !== 'series' || !t.seasons) return { ...base, behaviorHints: { defaultVideoId: idOf(t) } };
  const videos = t.seasons.flatMap((season, si) =>
    season.episodes.map((title, ei) => ({
      id: `${idOf(t)}:${si + 1}:${ei + 1}`,
      title,
      season: si + 1,
      episode: ei + 1,
      released: new Date(Date.UTC(t.year + si, 1 + ei, 3)).toISOString(),
      thumbnail: thumbnailArt(`${idOf(t)}:${si + 1}:${ei + 1}`, t.art, `E${ei + 1}`),
      overview: episodeLine(t, si, ei),
    })),
  );
  return { ...base, videos };
}

function episodeLine(t: DemoTitle, si: number, ei: number): string {
  const lines = [
    'Loyalties shift as an old debt is called in.',
    'A small mistake has large consequences.',
    'An unexpected visitor changes the plan.',
    'Secrets surface at the worst possible moment.',
    'The team splits up to cover more ground.',
    'Everything converges on a single night.',
    'A quiet episode with a loud ending.',
    'Nothing is quite where it was left.',
  ];
  return lines[(hashString(t.slug) + si * 3 + ei) % lines.length];
}

function demoStreams(videoId: string, title: DemoTitle): RawStream[] {
  const seconds = title.runtimeMin * 60;
  const base = `mock://lumio-demo/${encodeURIComponent(videoId)}?duration=${seconds}`;
  const streams: RawStream[] = [
    {
      name: 'LUMIO Demo\n4K',
      description: `Simulated stream · 2160p · HDR10 · HEVC · Dolby Atmos · Multi audio (Greek, English commentary, English)\n💾 ${(title.runtimeMin * 0.14).toFixed(1)} GB`,
      // Greek is the stream's default track here, so the English-first choice is visible.
      // "Northbound": a remux whose English soundtrack the device "can't play" (marked "!"),
      // with an English commentary that plays — LUMIO must move to another version, not use it.
      url: `${base}&q=2160&audio=${title.slug === 'northbound' ? 'en!,en:commentary,el' : 'el,en:commentary,en'}${hashString(title.slug) % 3 === 1 ? '&failAfter=45' : ''}`,
      behaviorHints: { bingeGroup: 'lumio-demo-2160', filename: `${title.slug}.2160p.HDR10.HEVC.Atmos.mp4`, videoSize: Math.round(title.runtimeMin * 0.14 * 1024 ** 3) },
    },
    {
      name: 'LUMIO Demo\n1080p',
      description: `Simulated stream · 1080p · H.264 · AAC 5.1 · Multi audio (English, Greek)\n💾 ${(title.runtimeMin * 0.035).toFixed(1)} GB`,
      url: `${base}&q=1080&audio=en,el`,
      behaviorHints: { bingeGroup: 'lumio-demo-1080', filename: `${title.slug}.1080p.H264.AAC.mp4`, videoSize: Math.round(title.runtimeMin * 0.035 * 1024 ** 3) },
    },
    {
      name: 'LUMIO Demo\n720p',
      description: 'Simulated stream · 720p · H.264 · AAC · Multi audio (French, Greek)',
      // No English track: the fallback order applies.
      url: `${base}&q=720&audio=fr,el`,
      behaviorHints: { bingeGroup: 'lumio-demo-720', filename: `${title.slug}.720p.H264.AAC.mp4` },
    },
    {
      name: 'LUMIO Demo\nP2P',
      description: 'Torrent example · 2160p · HEVC — needs a native engine',
      infoHash: (hashString(videoId).toString(16).padStart(8, '0').repeat(5)).slice(0, 40),
      fileIdx: 0,
    },
  ];
  // For roughly a third of titles the best-looking candidate is deliberately broken (fails to
  // start), and for another third the 4K stream drops 45 s in, so automatic fallback and
  // mid-playback recovery can be seen working in demo mode.
  if (hashString(title.slug) % 3 === 0) {
    streams.unshift({
      name: 'LUMIO Demo\n4K DV',
      description: 'Simulated stream · 2160p · Dolby Vision · HEVC · Atmos · English (unavailable by design)',
      url: `mock://lumio-demo-fail/${encodeURIComponent(videoId)}?duration=${seconds}&q=2160&fail=source-unavailable`,
      behaviorHints: { bingeGroup: 'lumio-demo-dv', filename: `${title.slug}.2160p.DV.HEVC.Atmos.mp4` },
    });
  }
  return streams;
}

function findTitle(id: string): DemoTitle | undefined {
  const base = id.split(':').slice(0, 2).join(':');
  return DEMO_TITLES.find((t) => idOf(t) === base);
}

function catalog(type: string, id: string, extra: CatalogExtraArgs) {
  let items = DEMO_TITLES.filter((t) => t.type === type);
  if (id === 'recent') items = [...items].sort((a, b) => a.addedDaysAgo - b.addedDaysAgo);
  else items = [...items].sort((a, b) => a.rank - b.rank);
  if (extra.genre) items = items.filter((t) => t.genres.includes(String(extra.genre)));
  if (extra.search) {
    const q = String(extra.search).toLowerCase();
    items = items.filter((t) => t.name.toLowerCase().includes(q) || t.cast.some((c) => c.toLowerCase().includes(q)) || t.director.toLowerCase().includes(q));
  }
  const skip = Number(extra.skip ?? 0) || 0;
  return { metas: items.slice(skip, skip + PAGE).map(preview) };
}

/** Simulated latency so loading states are visible and realistic. */
const delay = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new AddonError('aborted', 'Request cancelled'));
    });
  });

export class DemoTransport implements AddonTransport {
  static latencyMs = 220;

  async manifest() {
    return JSON.parse(JSON.stringify(DEMO_MANIFEST)) as unknown;
  }

  async resource(resource: string, type: string, id: string, extra: CatalogExtraArgs = {}, options: { signal?: AbortSignal } = {}) {
    await delay(DemoTransport.latencyMs, options.signal);
    switch (resource) {
      case 'catalog':
        return catalog(type, id, extra);
      case 'meta': {
        const t = findTitle(id);
        if (!t || t.type !== type) throw new AddonError('http', 'Not found', 404);
        return { meta: meta(t) };
      }
      case 'stream': {
        const t = findTitle(id);
        return { streams: t ? demoStreams(id, t) : [] };
      }
      case 'subtitles': {
        if (!findTitle(id)) return { subtitles: [] };
        return {
          subtitles: [
            { id: 'demo-eng', url: 'https://lumio.invalid/demo/subtitles/eng.vtt', lang: 'eng' },
            { id: 'demo-ell', url: 'https://lumio.invalid/demo/subtitles/ell.vtt', lang: 'ell' },
            { id: 'demo-spa', url: 'https://lumio.invalid/demo/subtitles/spa.vtt', lang: 'spa' },
          ],
        };
      }
      default:
        throw new AddonError('http', 'Not found', 404);
    }
  }
}

registerBuiltInTransport(DEMO_SCHEME, () => new DemoTransport());
