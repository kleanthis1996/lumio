/**
 * Merging rules shared by every LUMIO device (pure; unit-tested). The cloud applies the same
 * rule on its side (cloud/supabase/migrations: upsert_*): per item, the newest change wins and
 * an older change never replaces a newer one. Removals are changes too (a `removed` row), so a
 * title taken off My List on the TV does not come back from the phone.
 */

export interface Stamped {
  /** Milliseconds since 1970, set by the device that made the change. */
  updatedAt: number;
}

/** Newest per key. Equal times keep the local one, so a sync never flips back and forth. */
export function mergeNewest<T extends Stamped>(local: Map<string, T>, remote: Iterable<[string, T]>): { merged: Map<string, T>; changedLocally: string[] } {
  const merged = new Map(local);
  const changedLocally: string[] = [];
  for (const [key, r] of remote) {
    const l = merged.get(key);
    if (!l || r.updatedAt > l.updatedAt) {
      merged.set(key, r);
      changedLocally.push(key);
    }
  }
  return { merged, changedLocally };
}

/** What this device has to send: everything changed after the last successful sync. */
export function changedSince<T extends Stamped>(items: Map<string, T>, lastSync: number): [string, T][] {
  return [...items].filter(([, v]) => v.updatedAt > lastSync);
}

/** Times from the cloud come as ISO strings; local ones are milliseconds. */
export const fromIso = (iso: string) => Date.parse(iso);
export const toIso = (ms: number) => new Date(ms).toISOString();
