import { isBrowsable, listCatalogs } from '../../integrations/stremio/catalogs/catalogs';
import type { AddonDescriptor, CatalogRef } from '../../integrations/stremio/types';
import type { Translator } from '../../i18n';
import { catalogTitle } from '../../i18n/content';

/**
 * Home holds four things only: the featured hero (with the most recent Continue Watching title
 * as a compact card), Popular movies, Popular series and the main categories. Everything else
 * (genre rows, My List, more catalogs) lives in Discover, Movies, Series and My List.
 */
export type RowPlan = { id: string; title: string; ref: CatalogRef };

/** The "popular" catalog of a type: Cinemeta's "top" when present, otherwise the first browsable one. */
export function popularCatalog(addons: AddonDescriptor[], type: string): CatalogRef | null {
  const ofType = listCatalogs(addons, { browsable: true }).filter((r) => r.catalog.type === type && r.catalog.extra.every((e) => !e.isRequired) && isBrowsable(r.catalog));
  return ofType.find((r) => r.catalog.id === 'top') ?? ofType[0] ?? null;
}

export function planRows(addons: AddonDescriptor[], tr: Translator): RowPlan[] {
  const refs = [popularCatalog(addons, 'movie'), popularCatalog(addons, 'series')].filter((r): r is CatalogRef => !!r);
  // Addons without movie/series catalogs (e.g. only "tv" or "anime"): show their first two.
  if (refs.length === 0) refs.push(...listCatalogs(addons, { browsable: true }).filter((r) => r.catalog.extra.every((e) => !e.isRequired) && isBrowsable(r.catalog)).slice(0, 2));
  return refs.map((ref) => ({ id: `cat:${ref.key}`, title: catalogTitle(ref, tr), ref }));
}

