import { isAbort, userMessage } from '../client/errors';
import type { RequestOptions } from '../client/http';
import type { AddonDescriptor, CatalogRef, ContentType, MetaPreview } from '../types';
import { fetchCatalog, listCatalogs } from './catalogs';

export interface SearchGroup {
  type: ContentType;
  items: MetaPreview[];
}

export interface SearchResult {
  query: string;
  groups: SearchGroup[];
  /** Catalogs that failed, for an honest partial-results notice. */
  failures: { catalog: string; addon: string; message: string }[];
  searchedCatalogs: number;
}

export function searchableCatalogs(addons: AddonDescriptor[]): CatalogRef[] {
  return listCatalogs(addons, { extra: 'search' });
}

const TYPE_ORDER = ['movie', 'series', 'channel', 'tv'];

/** Run a search across every catalog that declares the `search` extra; merge and group by type. */
export async function searchCatalogs(addons: AddonDescriptor[], query: string, options: RequestOptions = {}): Promise<SearchResult> {
  const q = query.trim();
  const refs = searchableCatalogs(addons);
  if (!q || refs.length === 0) return { query: q, groups: [], failures: [], searchedCatalogs: refs.length };

  const settled = await Promise.allSettled(refs.map((ref) => fetchCatalog(ref, { search: q }, { cacheTtlMs: 60_000, ...options })));
  if (options.signal?.aborted || settled.some((s) => s.status === 'rejected' && isAbort(s.reason))) {
    throw new DOMException('Search cancelled', 'AbortError');
  }

  const byType = new Map<string, MetaPreview[]>();
  const seen = new Set<string>();
  const failures: SearchResult['failures'] = [];
  settled.forEach((r, i) => {
    if (r.status === 'rejected') {
      failures.push({ catalog: refs[i].catalog.name, addon: refs[i].addon.manifest.name, message: userMessage(r.reason) });
      return;
    }
    for (const item of r.value) {
      const key = `${item.type}:${item.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const bucket = byType.get(item.type) ?? [];
      bucket.push(item);
      byType.set(item.type, bucket);
    }
  });
  const groups = [...byType.entries()]
    .sort(([a], [b]) => (TYPE_ORDER.indexOf(a) + 1 || 99) - (TYPE_ORDER.indexOf(b) + 1 || 99))
    .map(([type, items]) => ({ type, items: rankByQuery(items, q) }));
  return { query: q, groups, failures, searchedCatalogs: refs.length };
}

/** Stable re-rank: exact > prefix > word-prefix > contains; otherwise keep addon order. */
export function rankByQuery(items: MetaPreview[], query: string): MetaPreview[] {
  const q = query.toLowerCase();
  const score = (name: string) => {
    const n = name.toLowerCase();
    if (n === q) return 0;
    if (n.startsWith(q)) return 1;
    if (n.split(/\s+/).some((w) => w.startsWith(q))) return 2;
    if (n.includes(q)) return 3;
    return 4;
  };
  return items
    .map((item, index) => ({ item, index, s: score(item.name) }))
    .sort((a, b) => a.s - b.s || a.index - b.index)
    .map((x) => x.item);
}
