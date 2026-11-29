/** Movies / Series quick filters (pure; unit-tested). */

/** Genres offered directly on the screen (in this order, when the catalog has them). */
const QUICK_GENRES = ['Action', 'Comedy', 'Drama', 'Sci-Fi', 'Thriller', 'Animation', 'Family', 'Romance', 'Crime', 'Horror'];
export const QUICK_COUNT = 6;

export function quickGenres(genres: string[], selected?: string): string[] {
  const quick = QUICK_GENRES.filter((g) => genres.includes(g)).slice(0, QUICK_COUNT);
  if (quick.length < QUICK_COUNT) quick.push(...genres.filter((g) => !quick.includes(g)).slice(0, QUICK_COUNT - quick.length));
  if (selected && genres.includes(selected) && !quick.includes(selected)) quick.unshift(selected);
  return quick;
}

/** Number of filters changed from their defaults that are not visible on the quick bar. */
export function hiddenFilterCount(f: { catalogKey: string | null; sort: string; text: string }, firstCatalogKey: string | null, typeChanged: boolean): number {
  return Number(!!f.catalogKey && f.catalogKey !== firstCatalogKey) + Number(f.sort !== 'default') + Number(!!f.text.trim()) + Number(typeChanged);
}

