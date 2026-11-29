import { supportsResource } from '../addons/manifest';
import type { RequestOptions } from '../client/http';
import { resolveTransport } from '../client/transport';
import { normalizeMetaList } from '../metadata/normalize';
import type { AddonDescriptor, CatalogDescriptor, CatalogExtraArgs, CatalogRef, ContentType, MetaPreview } from '../types';

export const PAGE_SIZE_HINT = 100; // Stremio catalogs page via `skip`; most addons return up to 100.

export function catalogKey(addon: AddonDescriptor, catalog: CatalogDescriptor): string {
  return `${addon.manifest.id}/${catalog.type}/${catalog.id}`;
}

export function extraOf(catalog: CatalogDescriptor, name: string) {
  return catalog.extra.find((e) => e.name === name);
}

export function supportsExtra(catalog: CatalogDescriptor, name: string): boolean {
  return !!extraOf(catalog, name);
}

/** Catalogs that can be browsed without user input (no required extra besides ones we can fill). */
export function isBrowsable(catalog: CatalogDescriptor): boolean {
  return catalog.extra.every((e) => !e.isRequired || (e.name === 'genre' && e.options.length > 0));
}

export function genreOptions(catalog: CatalogDescriptor): string[] {
  return extraOf(catalog, 'genre')?.options ?? [];
}

export function listCatalogs(addons: AddonDescriptor[], filter: { type?: ContentType; browsable?: boolean; extra?: string } = {}): CatalogRef[] {
  const out: CatalogRef[] = [];
  for (const addon of addons) {
    if (!supportsAnyCatalog(addon)) continue;
    for (const catalog of addon.manifest.catalogs) {
      if (filter.type && catalog.type !== filter.type) continue;
      if (filter.browsable && !isBrowsable(catalog)) continue;
      if (filter.extra && !supportsExtra(catalog, filter.extra)) continue;
      out.push({ key: catalogKey(addon, catalog), addon, catalog });
    }
  }
  return out;
}

function supportsAnyCatalog(addon: AddonDescriptor): boolean {
  return addon.manifest.resources.some((r) => r.name === 'catalog');
}

/** Content types for which at least one browsable catalog exists, in a stable display order. */
export function catalogTypes(addons: AddonDescriptor[]): ContentType[] {
  const order = ['movie', 'series', 'channel', 'tv'];
  const types = new Set(listCatalogs(addons, { browsable: true }).map((c) => c.catalog.type));
  return [...types].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
}

export async function fetchCatalog(ref: CatalogRef, extra: CatalogExtraArgs = {}, options: RequestOptions = {}): Promise<MetaPreview[]> {
  const { addon, catalog } = ref;
  // Only send extras the catalog declares; the protocol does not guarantee others are ignored.
  const declared: CatalogExtraArgs = {};
  for (const [k, v] of Object.entries(extra)) {
    if (v !== undefined && supportsExtra(catalog, k)) declared[k] = v;
  }
  if (!declared.genre) {
    const genre = extraOf(catalog, 'genre');
    if (genre?.isRequired && genre.options[0]) declared.genre = genre.options[0];
  }
  const transport = resolveTransport(addon.transportUrl);
  const raw = await transport.resource('catalog', catalog.type, catalog.id, declared, { cacheTtlMs: 5 * 60_000, ...options });
  return normalizeMetaList(raw, addon.manifest.id);
}

export function canServeMeta(addon: AddonDescriptor, type: string, id: string) {
  return supportsResource(addon.manifest, 'meta', type, id);
}
