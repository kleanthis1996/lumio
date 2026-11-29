import { safeExternalUrl, safeImageUrl } from '../../../utils/url';
import type { MetaDetail, MetaLink, MetaPreview, PosterShape, Video } from '../types';

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function text(value: unknown, max: number): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value).slice(0, max);
  if (typeof value !== 'string') return undefined;
  const t = value.trim();
  return t ? t.slice(0, max) : undefined;
}

function list(value: unknown, max = 30, itemMax = 80): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const v of value) {
    const t = text(v, itemMax);
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

function numberish(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number.parseFloat(value) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

function parseYear(releaseInfo: string | undefined, released: unknown): number | undefined {
  const m = releaseInfo?.match(/(19|20)\d{2}/);
  if (m) return Number(m[0]);
  if (typeof released === 'string') {
    const y = new Date(released).getUTCFullYear();
    if (Number.isFinite(y) && y > 1880) return y;
  }
  return undefined;
}

function links(value: unknown): MetaLink[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(isRecord)
    .map((l) => ({ name: text(l.name, 80) ?? '', category: text(l.category, 40) ?? '', url: typeof l.url === 'string' ? l.url.slice(0, 500) : undefined }))
    .filter((l) => l.name && l.category)
    .slice(0, 80);
}

function fromLinks(all: MetaLink[], ...categories: string[]): string[] {
  const wanted = categories.map((c) => c.toLowerCase());
  return [...new Set(all.filter((l) => wanted.includes(l.category.toLowerCase())).map((l) => l.name))];
}

const SHAPES: PosterShape[] = ['poster', 'landscape', 'square'];

/** Returns null for entries that are not usable (missing id/type/name). */
export function normalizeMetaPreview(raw: unknown, sourceAddonId?: string): MetaPreview | null {
  if (!isRecord(raw)) return null;
  const id = text(raw.id, 200);
  const type = text(raw.type, 40);
  const name = text(raw.name, 200);
  if (!id || !type || !name) return null;
  const releaseInfo = text(raw.releaseInfo, 40);
  const allLinks = links(raw.links);
  const genres = list(raw.genres, 12, 40);
  const rating = numberish(raw.imdbRating);
  return {
    id,
    type,
    name,
    poster: safeImageUrl(raw.poster),
    posterShape: SHAPES.includes(raw.posterShape as PosterShape) ? (raw.posterShape as PosterShape) : 'poster',
    background: safeImageUrl(raw.background),
    logo: safeImageUrl(raw.logo),
    description: text(raw.description, 2000),
    releaseInfo,
    year: parseYear(releaseInfo, raw.released),
    imdbRating: rating !== undefined && rating > 0 && rating <= 10 ? rating : undefined,
    genres: genres.length > 0 ? genres : fromLinks(allLinks, 'Genres', 'Genre').slice(0, 12),
    runtime: text(raw.runtime, 40),
    sourceAddonId,
  };
}

export function normalizeMetaList(raw: unknown, sourceAddonId?: string): MetaPreview[] {
  const metas = isRecord(raw) && Array.isArray(raw.metas) ? raw.metas : [];
  const seen = new Set<string>();
  const out: MetaPreview[] = [];
  for (const item of metas.slice(0, 500)) {
    const meta = normalizeMetaPreview(item, sourceAddonId);
    if (!meta || seen.has(meta.id)) continue;
    seen.add(meta.id);
    out.push(meta);
  }
  return out;
}

function normalizeVideo(raw: unknown): Video | null {
  if (!isRecord(raw)) return null;
  const id = text(raw.id, 240);
  if (!id) return null;
  const season = numberish(raw.season);
  const episode = numberish(raw.episode ?? raw.number);
  return {
    id,
    title: text(raw.title ?? raw.name, 200) ?? (episode !== undefined ? `Episode ${episode}` : 'Video'),
    released: text(raw.released, 40),
    thumbnail: safeImageUrl(raw.thumbnail),
    overview: text(raw.overview ?? raw.description, 1500),
    season: season !== undefined ? Math.floor(season) : undefined,
    episode: episode !== undefined ? Math.floor(episode) : undefined,
    available: raw.available === false ? false : undefined,
  };
}

export function sortVideos(videos: Video[]): Video[] {
  return [...videos].sort((a, b) => {
    const sa = a.season ?? 0;
    const sb = b.season ?? 0;
    if (sa !== sb) return sa - sb;
    const ea = a.episode ?? 0;
    const eb = b.episode ?? 0;
    if (ea !== eb) return ea - eb;
    return (a.released ?? '').localeCompare(b.released ?? '');
  });
}

export function normalizeMetaDetail(raw: unknown, sourceAddonId?: string): MetaDetail | null {
  const body = isRecord(raw) && 'meta' in raw ? raw.meta : raw;
  const preview = normalizeMetaPreview(body, sourceAddonId);
  if (!preview || !isRecord(body)) return null;
  const allLinks = links(body.links);
  const cast = list(body.cast, 20);
  const directors = list(body.director, 6);
  const writers = list(body.writer, 6);
  const videos: Video[] = [];
  const seen = new Set<string>();
  if (Array.isArray(body.videos)) {
    for (const v of body.videos.slice(0, 3000)) {
      const video = normalizeVideo(v);
      if (video && !seen.has(video.id)) {
        seen.add(video.id);
        videos.push(video);
      }
    }
  }
  // Trailers: `trailers[].source` (type "Trailer"; clips last) and `trailerStreams[].ytId` — YouTube ids only.
  const trailerList = Array.isArray(body.trailers) ? body.trailers.filter(isRecord) : [];
  const trailerIds = [
    ...trailerList.filter((t) => t.type === undefined || t.type === 'Trailer').map((t) => t.source),
    ...(Array.isArray(body.trailerStreams) ? body.trailerStreams.filter(isRecord).map((t) => t.ytId) : []),
    ...trailerList.filter((t) => t.type !== undefined && t.type !== 'Trailer').map((t) => t.source),
  ];
  const hints = isRecord(body.behaviorHints) ? body.behaviorHints : {};
  return {
    ...preview,
    cast: cast.length ? cast : fromLinks(allLinks, 'Cast').slice(0, 20),
    directors: directors.length ? directors : fromLinks(allLinks, 'Directors', 'Director').slice(0, 6),
    writers: writers.length ? writers : fromLinks(allLinks, 'Writers', 'Writer').slice(0, 6),
    links: allLinks,
    videos: sortVideos(videos),
    language: text(body.language, 80),
    country: text(body.country, 80),
    awards: text(body.awards, 300),
    website: safeExternalUrl(body.website),
    trailerYtIds: [...new Set(trailerIds.map((t) => text(t, 20)).filter((s): s is string => !!s && /^[\w-]{6,20}$/.test(s)))].slice(0, 3),
    defaultVideoId: text(hints.defaultVideoId, 240),
    isLive: hints.isLive === true,
  };
}

/** Seasons present in a series, with specials (season 0) last. */
export function seasonsOf(videos: Video[]): number[] {
  const seasons = [...new Set(videos.map((v) => v.season).filter((s): s is number => s !== undefined))];
  return seasons.sort((a, b) => (a === 0 ? 1 : b === 0 ? -1 : a - b));
}
