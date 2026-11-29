import { fetchCatalog, genreOptions, listCatalogs } from '../../integrations/stremio/catalogs/catalogs';
import { searchCatalogs } from '../../integrations/stremio/catalogs/search';
import type { AddonDescriptor, CatalogExtraArgs, CatalogRef, MetaPreview } from '../../integrations/stremio/types';
import { hasStructure, parseIntent, runtimeMinutes, type Intent } from './intent';

export interface AiContext {
  addons: AddonDescriptor[];
  locale: string;
  /** Titles to leave out (e.g. already in My List). */
  exclude?: Set<string>;
}

export interface AiResult {
  query: string;
  mode: 'intent' | 'search' | 'empty';
  intent: Intent;
  items: MetaPreview[];
  /** Filters that had to be relaxed because nothing matched them. */
  relaxed: ('year' | 'runtime' | 'rating')[];
}

/**
 * Pluggable recommendation provider. The built-in one runs on the device; a remote model
 * (LLM) must implement the same interface, receive only the request text and locale, and be
 * optional — LUMIO keeps working when it is unavailable.
 */
export interface AiProvider {
  readonly id: string;
  readonly kind: 'on-device' | 'remote';
  recommend(query: string, ctx: AiContext, signal?: AbortSignal): Promise<AiResult>;
}

const MAX_RESULTS = 18;

function pickCatalogs(addons: AddonDescriptor[], intent: Intent): { ref: CatalogRef; extra: CatalogExtraArgs }[] {
  const types = intent.types.length ? intent.types : ['movie', 'series'];
  const out: { ref: CatalogRef; extra: CatalogExtraArgs }[] = [];
  for (const type of types) {
    const refs = listCatalogs(addons, { type, browsable: true }).filter((r) => r.catalog.extra.every((e) => !e.isRequired || e.name === 'genre'));
    if (refs.length === 0) continue;
    if (intent.genres.length) {
      for (const genre of intent.genres) {
        const ref = refs.find((r) => genreOptions(r.catalog).includes(genre));
        if (ref) out.push({ ref, extra: { genre } });
      }
    } else {
      out.push({ ref: refs[0], extra: {} });
    }
  }
  return out;
}

export function applyFilters(items: MetaPreview[], intent: Intent): { items: MetaPreview[]; relaxed: AiResult['relaxed'] } {
  const relaxed: AiResult['relaxed'] = [];
  const filters: [AiResult['relaxed'][number], (m: MetaPreview) => boolean][] = [];
  if (intent.minYear !== undefined) filters.push(['year', (m) => (m.year ?? 0) >= intent.minYear!]);
  if (intent.maxRuntimeMin !== undefined) filters.push(['runtime', (m) => (runtimeMinutes(m.runtime) ?? Infinity) <= intent.maxRuntimeMin!]);
  if (intent.minRating !== undefined) filters.push(['rating', (m) => (m.imdbRating ?? 0) >= intent.minRating!]);
  let current = items;
  for (const [name, fn] of filters) {
    const next = current.filter(fn);
    // Never show an empty page because of one strict filter: relax it and say so.
    if (next.length === 0 && current.length > 0) relaxed.push(name);
    else current = next;
  }
  return { items: current, relaxed };
}

function rank(items: MetaPreview[], intent: Intent): MetaPreview[] {
  const score = (m: MetaPreview) => {
    let s = 0;
    s += intent.genres.filter((g) => m.genres.includes(g)).length * 10;
    if (intent.minRating !== undefined || intent.genres.length === 0) s += (m.imdbRating ?? 0) * 2;
    if (intent.minYear !== undefined) s += ((m.year ?? 0) - intent.minYear) * 2;
    return s;
  };
  return items.map((m, i) => ({ m, i, s: score(m) })).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.m);
}

export class OnDeviceIntentProvider implements AiProvider {
  readonly id = 'on-device-intent';
  readonly kind = 'on-device' as const;

  async recommend(query: string, ctx: AiContext, signal?: AbortSignal): Promise<AiResult> {
    const intent = parseIntent(query);
    if (!hasStructure(intent)) {
      // Nothing recognised: be honest and run a normal title search with the words given.
      const text = intent.leftover || query.trim();
      if (!text) return { query, mode: 'empty', intent, items: [], relaxed: [] };
      const res = await searchCatalogs(ctx.addons, text, { signal });
      return { query, mode: 'search', intent, items: res.groups.flatMap((g) => g.items).slice(0, MAX_RESULTS), relaxed: [] };
    }
    const sources = pickCatalogs(ctx.addons, intent);
    const pages = await Promise.allSettled(
      sources.flatMap(({ ref, extra }) => [fetchCatalog(ref, extra, { signal }), fetchCatalog(ref, { ...extra, skip: 12 }, { signal }).catch(() => [] as MetaPreview[])]),
    );
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const seen = new Set<string>();
    const merged: MetaPreview[] = [];
    for (const p of pages) {
      if (p.status !== 'fulfilled') continue;
      for (const m of p.value) {
        if (seen.has(m.id) || ctx.exclude?.has(m.id)) continue;
        seen.add(m.id);
        merged.push(m);
      }
    }
    const { items, relaxed } = applyFilters(merged, intent);
    return { query, mode: 'intent', intent, items: rank(items, intent).slice(0, MAX_RESULTS), relaxed };
  }
}

export const aiProvider: AiProvider = new OnDeviceIntentProvider();
