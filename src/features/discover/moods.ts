import { genreOptions, listCatalogs } from '../../integrations/stremio/catalogs/catalogs';
import type { AddonDescriptor, CatalogExtraArgs, CatalogRef, MetaPreview } from '../../integrations/stremio/types';
import type { MessageKey } from '../../i18n';

/**
 * Discover by mood: a short list of everyday wishes ("something funny"), each mapped to the
 * standard genre names addons use (Cinemeta / IMDb genres). Only moods that the installed
 * catalogs can actually serve are offered.
 */
export interface Mood {
  id: string;
  emoji: string;
  /** Line icon for the Home category tiles. */
  icon: 'clapper' | 'bolt' | 'heart' | 'bear' | 'planet' | 'masks' | 'detective' | 'ghost' | 'doc';
  /** Short category name ("Comedy") for the Home tiles. */
  short: MessageKey;
  label: MessageKey;
  genres: string[];
}

export const MOODS: Mood[] = [
  { id: 'laugh', icon: 'clapper', short: 'category.comedy', emoji: '😂', label: 'mood.laugh', genres: ['Comedy'] },
  { id: 'thrill', icon: 'bolt', short: 'category.action', emoji: '⚡', label: 'mood.thrill', genres: ['Action', 'Thriller', 'Adventure'] },
  { id: 'love', icon: 'heart', short: 'category.romance', emoji: '❤️', label: 'mood.love', genres: ['Romance'] },
  { id: 'family', icon: 'bear', short: 'category.family', emoji: '🧸', label: 'mood.family', genres: ['Family', 'Animation'] },
  { id: 'mind', icon: 'planet', short: 'category.scifi', emoji: '🪐', label: 'mood.mind', genres: ['Sci-Fi', 'Fantasy', 'Mystery'] },
  { id: 'story', icon: 'masks', short: 'category.drama', emoji: '🎭', label: 'mood.story', genres: ['Drama'] },
  { id: 'crime', icon: 'detective', short: 'category.crime', emoji: '🕵️', label: 'mood.crime', genres: ['Crime'] },
  { id: 'scary', icon: 'ghost', short: 'category.horror', emoji: '👻', label: 'mood.scary', genres: ['Horror'] },
  { id: 'real', icon: 'doc', short: 'category.documentary', emoji: '🌍', label: 'mood.real', genres: ['Documentary', 'Biography', 'History'] },
];

export type DiscoverType = 'all' | 'movie' | 'series';

export const typesFor = (t: DiscoverType): string[] => (t === 'all' ? ['movie', 'series'] : [t]);

/** Per type, the first browsable catalog offering any of the genres, with one source per genre. */
export function genreSources(addons: AddonDescriptor[], genres: string[], types: string[]): { ref: CatalogRef; extra: CatalogExtraArgs }[] {
  const sources: { ref: CatalogRef; extra: CatalogExtraArgs }[] = [];
  const used = new Set<string>();
  for (const ref of listCatalogs(addons, { browsable: true })) {
    if (!types.includes(ref.catalog.type) || used.has(ref.catalog.type)) continue;
    const matches = genres.filter((g) => genreOptions(ref.catalog).includes(g));
    if (!matches.length) continue;
    used.add(ref.catalog.type);
    for (const genre of matches) sources.push({ ref, extra: { genre } });
  }
  return sources;
}

export function availableMoods(addons: AddonDescriptor[], types: string[]): Mood[] {
  return MOODS.filter((m) => genreSources(addons, m.genres, types).length > 0);
}

/**
 * Catalogs for the ready-made rows: the catalog with the preferred id when an addon has one
 * (Cinemeta: "imdbRating" = Featured, "year" = New), otherwise the first browsable one; one per type.
 */
export function rowSources(addons: AddonDescriptor[], types: string[], preferredId: string): { ref: CatalogRef; extra: CatalogExtraArgs }[] {
  const all = listCatalogs(addons, { browsable: true }).filter((r) => types.includes(r.catalog.type) && !r.catalog.extra.some((e) => e.isRequired));
  return types.flatMap((type) => {
    const ofType = all.filter((r) => r.catalog.type === type);
    const ref = ofType.find((r) => r.catalog.id === preferredId) ?? ofType[0];
    return ref ? [{ ref, extra: {} }] : [];
  });
}

/** Best first: rated titles by rating, then the rest in their original order. */
export function bestFirst(items: MetaPreview[]): MetaPreview[] {
  return items
    .map((m, i) => ({ m, i }))
    .sort((a, b) => (b.m.imdbRating ?? -1) - (a.m.imdbRating ?? -1) || a.i - b.i)
    .map(({ m }) => m);
}

const yearOf = (m: MetaPreview) => m.year ?? (Number.parseInt(String(m.releaseInfo ?? ''), 10) || 0);

export function newestFirst(items: MetaPreview[]): MetaPreview[] {
  return items
    .map((m, i) => ({ m, i }))
    .sort((a, b) => yearOf(b.m) - yearOf(a.m) || a.i - b.i)
    .map(({ m }) => m);
}

/** "Surprise me": a random well-rated title the viewer hasn't watched yet. */
export function pickSurprise(pool: MetaPreview[], excluded: Set<string>, random = Math.random): MetaPreview | null {
  const unseen = pool.filter((m) => !excluded.has(m.id));
  const good = unseen.filter((m) => (m.imdbRating ?? 0) >= 7);
  const from = good.length ? good : unseen;
  return from.length ? from[Math.floor(random() * from.length)] : null;
}
