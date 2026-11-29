import { DEMO_ADDON_ID } from '../integrations/stremio/demo/demoAddon';
import type { CatalogRef } from '../integrations/stremio/types';
import type { MessageKey } from './en';
import { typeLabel, type Translator } from './index';

/**
 * Catalog names come from addon manifests (usually English). The built-in demo addon's names
 * are localised here; third-party addon names are shown as the addon provides them.
 */
const DEMO_CATALOGS: Record<string, MessageKey> = {
  'movie/trending': 'demo.catalog.trendingMovies',
  'series/popular': 'demo.catalog.popularSeries',
  'movie/recent': 'demo.catalog.recentMovies',
  'series/recent': 'demo.catalog.newSeries',
};

/** Cinemeta (Stremio's standard catalog addon) uses the same names for movies and series. */
const CINEMETA_CATALOGS: Record<string, MessageKey> = {
  'movie/top': 'catalog.popularMovies',
  'series/top': 'catalog.popularSeries',
  'movie/imdbRating': 'catalog.featuredMovies',
  'series/imdbRating': 'catalog.featuredSeries',
  'movie/year': 'catalog.newMovies',
  'series/year': 'catalog.newSeries',
};

export function catalogTitle(ref: CatalogRef, tr: Pick<Translator, 't'>): string {
  const key = `${ref.catalog.type}/${ref.catalog.id}`;
  if (ref.addon.manifest.id === DEMO_ADDON_ID && DEMO_CATALOGS[key]) return tr.t(DEMO_CATALOGS[key]);
  if (ref.addon.manifest.id === 'com.linvo.cinemeta' && CINEMETA_CATALOGS[key]) return tr.t(CINEMETA_CATALOGS[key]);
  // Other addons: add the type when the name doesn't say it ("Popular" → "Popular · Series"),
  // so a movie and a series catalog with the same name can be told apart.
  const name = ref.catalog.name;
  if (ref.catalog.type !== 'movie' && ref.catalog.type !== 'series') return name;
  const type = typeLabel(ref.catalog.type, tr);
  const mentions = /movie|film|series|show|tv|ταιν|σειρ/i.test(name);
  return mentions ? name : `${name} · ${type}`;
}
