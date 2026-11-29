import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { isAbort } from '../integrations/stremio/client/errors';

/**
 * Remote-data cache (TanStack-Query-style, intentionally small):
 * keyed entries, request de-duplication, AbortSignal per request, stale time,
 * garbage collection, refetch and paginated ("infinite") loading.
 */

export type ResourceStatus = 'idle' | 'loading' | 'success' | 'error';

export interface ResourceEntry<T> {
  status: ResourceStatus;
  data?: T;
  error?: unknown;
  updatedAt: number;
}

interface InternalEntry {
  state: ResourceEntry<unknown>;
  listeners: Set<() => void>;
  controller?: AbortController;
  promise?: Promise<unknown>;
  gcTimer?: ReturnType<typeof setTimeout>;
}

const IDLE: ResourceEntry<never> = { status: 'idle', updatedAt: 0 };
const GC_MS = 5 * 60_000;

class ResourceCache {
  private entries = new Map<string, InternalEntry>();
  /** Entries nobody is subscribed to that may stay in memory (set by the performance budget). */
  private maxIdle = 80;

  setMaxIdle(n: number) {
    this.maxIdle = Math.max(0, Math.floor(n));
    this.trim();
  }

  /** Drop the oldest unused entries beyond `keep` (memory pressure, app hidden, budget change). */
  trim(keep = this.maxIdle) {
    const idle = [...this.entries].filter(([, e]) => e.listeners.size === 0).sort((a, b) => a[1].state.updatedAt - b[1].state.updatedAt);
    for (const [key, e] of idle.slice(0, Math.max(0, idle.length - keep))) {
      if (e.gcTimer) clearTimeout(e.gcTimer);
      e.controller?.abort();
      this.entries.delete(key);
    }
  }

  private entry(key: string): InternalEntry {
    let e = this.entries.get(key);
    if (!e) {
      e = { state: IDLE, listeners: new Set() };
      this.entries.set(key, e);
    }
    return e;
  }

  get<T>(key: string): ResourceEntry<T> {
    return (this.entries.get(key)?.state ?? IDLE) as ResourceEntry<T>;
  }

  subscribe(key: string, listener: () => void): () => void {
    const e = this.entry(key);
    if (e.gcTimer) clearTimeout(e.gcTimer);
    e.listeners.add(listener);
    return () => {
      e.listeners.delete(listener);
      if (e.listeners.size === 0) {
        this.trim();
        if (this.entries.get(key) !== e) return; // trimmed right away
        e.gcTimer = setTimeout(() => {
          if (e.listeners.size === 0 && this.entries.get(key) === e) {
            e.controller?.abort();
            this.entries.delete(key);
          }
        }, GC_MS);
      }
    };
  }

  private set(key: string, state: ResourceEntry<unknown>) {
    const e = this.entry(key);
    e.state = state;
    e.listeners.forEach((l) => l());
  }

  fetch<T>(key: string, fetcher: (signal: AbortSignal) => Promise<T>, { staleMs = 60_000, force = false } = {}): Promise<T | undefined> {
    const e = this.entry(key);
    const fresh = e.state.status === 'success' && Date.now() - e.state.updatedAt < staleMs;
    if (!force && (fresh || e.promise)) return (e.promise as Promise<T>) ?? Promise.resolve(e.state.data as T);
    e.controller?.abort();
    const controller = new AbortController();
    e.controller = controller;
    // Keep showing existing data while refreshing (stale-while-revalidate).
    if (e.state.data === undefined) this.set(key, { status: 'loading', updatedAt: e.state.updatedAt });
    const promise = fetcher(controller.signal)
      .then((data) => {
        if (e.controller === controller) this.set(key, { status: 'success', data, updatedAt: Date.now() });
        return data;
      })
      .catch((error: unknown) => {
        if (isAbort(error)) return undefined;
        if (e.controller === controller) this.set(key, { status: 'error', error, data: e.state.data, updatedAt: Date.now() });
        return undefined;
      })
      .finally(() => {
        if (e.controller === controller) e.promise = undefined;
      });
    e.promise = promise;
    return promise;
  }

  /** Synchronously replace data (used by paginated loading). */
  write<T>(key: string, data: T) {
    this.set(key, { status: 'success', data, updatedAt: Date.now() });
  }

  invalidate(prefix = '') {
    for (const [key, e] of this.entries) {
      if (key.startsWith(prefix)) {
        e.controller?.abort();
        e.promise = undefined;
        e.state = { ...e.state, updatedAt: 0 };
        e.listeners.forEach((l) => l());
      }
    }
  }

  clear() {
    for (const e of this.entries.values()) {
      e.controller?.abort();
      if (e.gcTimer) clearTimeout(e.gcTimer);
    }
    this.entries.clear();
  }

  get size() {
    return this.entries.size;
  }
}

export const resourceCache = new ResourceCache();

export interface UseResourceResult<T> extends ResourceEntry<T> {
  isLoading: boolean;
  refetch: () => void;
}

/**
 * Subscribe to a remote resource. `key` must uniquely describe the request; pass `null`
 * to disable. The fetcher receives an AbortSignal that fires on unmount/key change.
 */
export function useResource<T>(key: string | null, fetcher: (signal: AbortSignal) => Promise<T>, options: { staleMs?: number } = {}): UseResourceResult<T> {
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const k = key ?? '__disabled__';

  const state = useSyncExternalStore(
    useCallback((cb: () => void) => resourceCache.subscribe(k, cb), [k]),
    () => resourceCache.get<T>(k),
    () => resourceCache.get<T>(k),
  );

  const staleMs = options.staleMs;
  useEffect(() => {
    if (!key) return;
    // Errors are not retried automatically (the HTTP client already retried); the UI offers "Try again".
    const current = resourceCache.get(key);
    if (current.status === 'error' && current.updatedAt > 0) return;
    void resourceCache.fetch(key, (signal) => fetcherRef.current(signal), { staleMs });
  }, [key, staleMs, state.updatedAt]);

  const refetch = useCallback(() => {
    if (key) void resourceCache.fetch(key, (signal) => fetcherRef.current(signal), { force: true });
  }, [key]);

  return { ...state, isLoading: state.status === 'loading' || (state.status === 'idle' && !!key), refetch };
}

export interface PagedData<T> {
  items: T[];
  pages: number;
  done: boolean;
  loadingMore: boolean;
  error?: unknown;
}

/**
 * Paginated loading over a `skip`-style API (Stremio catalogs). The page fetcher receives
 * the current item count as `skip`; an empty or duplicate-only page ends pagination.
 */
export function usePagedResource<T extends { id: string }>(key: string | null, fetchPage: (skip: number, signal: AbortSignal) => Promise<T[]>) {
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;

  const first = useResource<PagedData<T>>(
    key,
    async (signal) => {
      const items = await fetchRef.current(0, signal);
      return { items, pages: 1, done: items.length === 0, loadingMore: false };
    },
    { staleMs: 5 * 60_000 },
  );

  const loadMore = useCallback(async () => {
    if (!key) return;
    const current = resourceCache.get<PagedData<T>>(key).data;
    if (!current || current.done || current.loadingMore) return;
    resourceCache.write(key, { ...current, loadingMore: true });
    try {
      const page = await fetchRef.current(current.items.length, new AbortController().signal);
      const seen = new Set(current.items.map((i) => i.id));
      const fresh = page.filter((i) => !seen.has(i.id));
      resourceCache.write(key, { items: [...current.items, ...fresh], pages: current.pages + 1, done: fresh.length === 0, loadingMore: false });
    } catch (error) {
      resourceCache.write(key, { ...current, loadingMore: false, error });
    }
  }, [key]);

  return { ...first, loadMore };
}
