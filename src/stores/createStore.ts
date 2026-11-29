import { useSyncExternalStore } from 'react';

/**
 * A minimal, typed application-state store with a Zustand-compatible shape
 * (`getState`, `setState`, `subscribe`, selector hook).
 *
 * LUMIO keeps this ~60-line primitive instead of a dependency so it can be type-checked,
 * unit-tested and bundled in fully offline environments. Swapping to `zustand/vanilla`
 * later only requires changing this file.
 */
export interface Store<T> {
  getState(): T;
  setState(partial: Partial<T> | ((state: T) => Partial<T>)): void;
  subscribe(listener: (state: T, prev: T) => void): () => void;
  /** React hook: re-renders only when the selected slice changes (Object.is). */
  use<S>(selector: (state: T) => S): S;
}

export interface StoreOptions<T> {
  persist?: {
    key: string;
    version: number;
    /** Which fields are written to storage. */
    pick: (state: T) => Partial<T>;
    /** Validate/migrate stored data. Return null to discard it. */
    restore: (raw: unknown, version: number) => Partial<T> | null;
  };
}

export function createStore<T extends object>(initial: T, options: StoreOptions<T> = {}): Store<T> {
  let state = initial;
  const listeners = new Set<(s: T, p: T) => void>();
  const persist = options.persist;

  if (persist) {
    const restored = storage.read(persist.key, persist.version, persist.restore);
    if (restored) state = { ...state, ...restored };
  }

  const store: Store<T> = {
    getState: () => state,
    setState(partial) {
      const prev = state;
      const next = typeof partial === 'function' ? partial(state) : partial;
      if (!next || Object.keys(next).length === 0) return;
      state = { ...state, ...next };
      if (persist) storage.write(persist.key, persist.version, persist.pick(state));
      listeners.forEach((l) => l(state, prev));
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    use<S>(selector: (s: T) => S): S {
      // eslint-disable-next-line react-hooks/rules-of-hooks
      return useSyncExternalStore(
        (cb) => store.subscribe(cb),
        () => selector(state),
        () => selector(state),
      );
    },
  };
  return store;
}

/* ------------------------------------------------------------------ persistence */

export interface KeyValueBackend {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  keys(): string[];
}

class MemoryBackend implements KeyValueBackend {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  keys() {
    return [...this.map.keys()];
  }
}

function detectBackend(): KeyValueBackend {
  try {
    if (typeof localStorage !== 'undefined') {
      const probe = '__lumio_probe__';
      localStorage.setItem(probe, '1');
      localStorage.removeItem(probe);
      return {
        getItem: (k) => localStorage.getItem(k),
        setItem: (k, v) => localStorage.setItem(k, v),
        removeItem: (k) => localStorage.removeItem(k),
        keys: () => Object.keys(localStorage),
      };
    }
  } catch {
    /* storage disabled (private mode, sandboxed frame) — fall back to memory */
  }
  return new MemoryBackend();
}

const PREFIX = 'lumio:';

export const storage = {
  backend: detectBackend() as KeyValueBackend,
  persistent: true,

  read<T>(key: string, _currentVersion: number, restore: (raw: unknown, version: number) => T | null): T | null {
    try {
      const text = this.backend.getItem(PREFIX + key);
      if (!text) return null;
      const parsed = JSON.parse(text) as { v?: number; data?: unknown };
      return restore(parsed.data, typeof parsed.v === 'number' ? parsed.v : 0);
    } catch {
      return null;
    }
  },

  write(key: string, version: number, data: unknown) {
    try {
      this.backend.setItem(PREFIX + key, JSON.stringify({ v: version, data }));
    } catch {
      /* quota exceeded — state stays in memory for this session */
    }
  },

  remove(key: string) {
    this.backend.removeItem(PREFIX + key);
  },

  /** Approximate bytes used per LUMIO key (for the Storage settings screen). */
  usage(): { key: string; bytes: number }[] {
    return this.backend
      .keys()
      .filter((k) => k.startsWith(PREFIX))
      .map((k) => ({ key: k.slice(PREFIX.length), bytes: (this.backend.getItem(k)?.length ?? 0) * 2 }));
  },

  useMemoryBackend() {
    this.backend = new MemoryBackend();
  },
};

/* ------------------------------------------------------------------ validation helpers */

export const is = {
  record: (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v),
  string: (v: unknown): v is string => typeof v === 'string',
  number: (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v),
  boolean: (v: unknown): v is boolean => typeof v === 'boolean',
  array: (v: unknown): v is unknown[] => Array.isArray(v),
};
