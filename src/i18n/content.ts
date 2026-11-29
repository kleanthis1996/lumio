import { DEMO_ADDON_ID } from '../integrations/stremio/demo/demoAddon';
import type { CatalogRef } from '../integrations/stremio/types';
import type { MessageKey } from './en';
import type { Translator } from './index';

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

export function catalogTitle(ref: CatalogRef, tr: Pick<Translator, 't'>): string {
  if (ref.addon.manifest.id === DEMO_ADDON_ID) {
    const key = DEMO_CATALOGS[`${ref.catalog.type}/${ref.catalog.id}`];
    if (key) return tr.t(key);
  }
  return ref.catalog.name;
}
