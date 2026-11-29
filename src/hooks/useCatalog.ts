import { fetchCatalog } from '../integrations/stremio/catalogs/catalogs';
import { fetchMeta } from '../integrations/stremio/metadata/meta';
import type { CatalogExtraArgs, CatalogRef, MetaDetail, MetaPreview } from '../integrations/stremio/types';
import { usePagedResource, useResource } from '../services/resource';
import { addonStore } from '../stores/addons';
import { catalogLimiter } from '../stores/performance';

/** All catalog traffic shares one limiter sized by the device's budget; lower `priority` waits longer. */
const limited = (ref: CatalogRef, extra: CatalogExtraArgs, signal: AbortSignal, priority = 0) =>
  catalogLimiter.run(() => fetchCatalog(ref, extra, { signal }), { signal, priority });

export function useActiveAddons() {
  return addonStore.use((s) => s.active);
}

function extraKey(extra: CatalogExtraArgs) {
  return Object.entries(extra)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
}

/** First page of a catalog (home rows). */
export function useCatalogRow(ref: CatalogRef | null, extra: CatalogExtraArgs = {}, { enabled = true, priority = 0 } = {}) {
  const key = ref && enabled ? `catalog:${ref.addon.transportUrl}|${ref.catalog.type}|${ref.catalog.id}|${extraKey(extra)}` : null;
  return useResource<MetaPreview[]>(key, (signal) => limited(ref!, extra, signal, priority), { staleMs: 5 * 60_000 });
}

/** Several catalogs merged into one row (e.g. genre rows across movies + series). */
export function useMergedCatalogs(refs: { ref: CatalogRef; extra: CatalogExtraArgs }[], limit = 24, { enabled = true, priority = 0 } = {}) {
  const key = refs.length && enabled ? `merged:${refs.map((r) => `${r.ref.key}|${extraKey(r.extra)}`).join('+')}` : null;
  return useResource<MetaPreview[]>(
    key,
    async (signal) => {
      const settled = await Promise.allSettled(refs.map((r) => limited(r.ref, r.extra, signal, priority)));
      const lists = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
      if (lists.length === 0 && settled[0]?.status === 'rejected') throw settled[0].reason;
      // Interleave so one catalog does not dominate the row.
      const out: MetaPreview[] = [];
      const seen = new Set<string>();
      for (let i = 0; out.length < limit && lists.some((l) => i < l.length); i++) {
        for (const list of lists) {
          const item = list[i];
          if (item && !seen.has(item.id)) {
            seen.add(item.id);
            out.push(item);
          }
        }
      }
      return out.slice(0, limit);
    },
    { staleMs: 5 * 60_000 },
  );
}

/** Paginated catalog (Discover, Movies, Series grids). */
export function usePagedCatalog(ref: CatalogRef | null, extra: CatalogExtraArgs = {}) {
  const key = ref ? `paged:${ref.addon.transportUrl}|${ref.catalog.type}|${ref.catalog.id}|${extraKey(extra)}` : null;
  const supportsSkip = !!ref?.catalog.extra.some((e) => e.name === 'skip');
  return usePagedResource<MetaPreview>(key, async (skip, signal) => {
    if (skip > 0 && !supportsSkip) return [];
    return limited(ref!, { ...extra, skip: skip || undefined }, signal, 10);
  });
}

export function useMeta(type: string, id: string, preferAddonId?: string) {
  const addons = useActiveAddons();
  const key = addons.length ? `meta:${type}|${id}|${addons.map((a) => a.manifest.id).join(',')}` : null;
  return useResource<MetaDetail>(key, (signal) => fetchMeta(addons, type, id, { signal, preferAddonId }), { staleMs: 10 * 60_000 });
}
