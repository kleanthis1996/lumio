/**
 * Library synchronisation boundary.
 *
 * LUMIO's library (My List, progress, watched state) is stored locally. Syncing it with a
 * Stremio account requires stremio-core's library model (see account/account.ts). This
 * interface is what a future stremio-core-backed implementation must satisfy.
 */
export interface LibrarySyncItem {
  id: string;
  type: string;
  name: string;
  poster?: string;
  removed: boolean;
  modifiedAt: number;
  progress?: { videoId: string; position: number; duration: number };
}

export interface LibrarySyncAdapter {
  readonly available: boolean;
  pull(since?: number): Promise<LibrarySyncItem[]>;
  push(changes: LibrarySyncItem[]): Promise<void>;
}

export const localOnlyLibrarySync: LibrarySyncAdapter = {
  available: false,
  async pull() {
    return [];
  },
  async push() {
    /* local-only: nothing to push */
  },
};
