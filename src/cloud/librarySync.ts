import type { ContinueEntry, LibraryItem, LibraryState, VideoProgress } from '../stores/library';

/**
 * My List, Continue Watching and progress ⇄ the LUMIO cloud rows of one profile (pure; tested).
 * Rule everywhere: per row, the newest change wins (the cloud's upsert functions apply the same
 * rule). Removals travel as rows marked `removed`, so a title taken off on one device does not
 * come back from another.
 */

export interface LibraryRow {
  profile_id: string;
  kind: 'list' | 'continue';
  meta_id: string;
  type: string;
  name: string;
  poster?: string | null;
  extra: Record<string, unknown>;
  removed: boolean;
  updated_at: string;
}

export interface ProgressRow {
  profile_id: string;
  video_id: string;
  meta_id: string;
  position: number;
  duration: number;
  watched: boolean;
  updated_at: string;
}

type Library = Pick<LibraryState, 'list' | 'progress' | 'watched' | 'continueWatching' | 'listRemoved' | 'continueRemoved'>;

const iso = (ms: number) => new Date(ms).toISOString();
const ms = (s: string) => Date.parse(s) || 0;
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** The title a video belongs to: from Continue Watching when known, else the id's first part ("tt123:1:2" → "tt123"). */
function metaOf(videoId: string, lib: Library): string {
  return lib.continueWatching.find((c) => c.videoId === videoId)?.metaId ?? videoId.split(':')[0];
}

/** Local changes after `since` (ms) as cloud rows. */
export function localRows(lib: Library, profileId: string, since: number): { library: LibraryRow[]; progress: ProgressRow[] } {
  const library: LibraryRow[] = [];
  for (const i of lib.list) {
    if (i.addedAt <= since) continue;
    library.push({ profile_id: profileId, kind: 'list', meta_id: i.id, type: i.type, name: i.name, poster: i.poster ?? null, extra: { background: i.background, year: i.year, genres: i.genres.slice(0, 6), sourceAddonId: i.sourceAddonId }, removed: false, updated_at: iso(i.addedAt) });
  }
  for (const [id, t] of Object.entries(lib.listRemoved)) if (t > since) library.push({ profile_id: profileId, kind: 'list', meta_id: id, type: '', name: '', extra: {}, removed: true, updated_at: iso(t) });
  for (const c of lib.continueWatching) {
    if (c.updatedAt <= since) continue;
    library.push({
      profile_id: profileId,
      kind: 'continue',
      meta_id: c.metaId,
      type: c.type,
      name: c.name,
      poster: c.poster ?? null,
      extra: { videoId: c.videoId, season: c.season, episode: c.episode, episodeTitle: c.episodeTitle, thumbnail: c.thumbnail, background: c.background, sourceAddonId: c.sourceAddonId },
      removed: false,
      updated_at: iso(c.updatedAt),
    });
  }
  for (const [id, t] of Object.entries(lib.continueRemoved)) if (t > since) library.push({ profile_id: profileId, kind: 'continue', meta_id: id, type: '', name: '', extra: {}, removed: true, updated_at: iso(t) });

  const progress: ProgressRow[] = [];
  for (const videoId of new Set([...Object.keys(lib.progress), ...Object.keys(lib.watched)])) {
    const p = lib.progress[videoId];
    const w = lib.watched[videoId];
    const t = Math.max(p?.updatedAt ?? 0, w ?? 0);
    if (t <= since) continue;
    progress.push({ profile_id: profileId, video_id: videoId, meta_id: metaOf(videoId, lib), position: Math.max(0, p?.position ?? 0), duration: p && p.duration > 0 ? p.duration : 1, watched: w !== undefined, updated_at: iso(t) });
  }
  return { library, progress };
}

/** Applies cloud rows that are newer than what this device has. Returns the changed parts. */
export function applyRows(lib: Library, library: LibraryRow[], progressRows: ProgressRow[]): Partial<Library> {
  let list = lib.list;
  let continueWatching = lib.continueWatching;
  let listRemoved = lib.listRemoved;
  let continueRemoved = lib.continueRemoved;
  let progress = lib.progress;
  let watched = lib.watched;

  for (const r of library) {
    const t = ms(r.updated_at);
    if (r.kind === 'list') {
      const local = list.find((i) => i.id === r.meta_id);
      if (t <= (local?.addedAt ?? listRemoved[r.meta_id] ?? 0)) continue;
      list = list.filter((i) => i.id !== r.meta_id);
      if (r.removed) listRemoved = { ...listRemoved, [r.meta_id]: t };
      else {
        const e = r.extra ?? {};
        const item: LibraryItem = { id: r.meta_id, type: r.type, name: r.name, poster: r.poster ?? undefined, background: str(e.background), year: num(e.year), genres: Array.isArray(e.genres) ? e.genres.filter((g): g is string => typeof g === 'string') : [], sourceAddonId: str(e.sourceAddonId), addedAt: t };
        list = [...list, item];
        if (r.meta_id in listRemoved) {
          listRemoved = { ...listRemoved };
          delete listRemoved[r.meta_id];
        }
      }
    } else {
      const local = continueWatching.find((c) => c.metaId === r.meta_id);
      if (t <= (local?.updatedAt ?? continueRemoved[r.meta_id] ?? 0)) continue;
      continueWatching = continueWatching.filter((c) => c.metaId !== r.meta_id);
      const e = r.extra ?? {};
      if (r.removed || !str(e.videoId)) continueRemoved = { ...continueRemoved, [r.meta_id]: t };
      else {
        const entry: ContinueEntry = { metaId: r.meta_id, type: r.type, name: r.name, poster: r.poster ?? undefined, background: str(e.background), sourceAddonId: str(e.sourceAddonId), videoId: str(e.videoId)!, season: num(e.season), episode: num(e.episode), episodeTitle: str(e.episodeTitle), thumbnail: str(e.thumbnail), updatedAt: t };
        continueWatching = [...continueWatching, entry];
        if (r.meta_id in continueRemoved) {
          continueRemoved = { ...continueRemoved };
          delete continueRemoved[r.meta_id];
        }
      }
    }
  }

  for (const r of progressRows) {
    const t = ms(r.updated_at);
    const localT = Math.max(progress[r.video_id]?.updatedAt ?? 0, watched[r.video_id] ?? 0);
    if (t <= localT) continue;
    const p: VideoProgress = { position: r.watched ? 0 : r.position, duration: r.duration, updatedAt: t };
    progress = { ...progress, [r.video_id]: p };
    if (r.watched) watched = { ...watched, [r.video_id]: t };
    else if (r.video_id in watched) {
      watched = { ...watched };
      delete watched[r.video_id];
    }
  }

  return {
    list: [...list].sort((a, b) => b.addedAt - a.addedAt),
    continueWatching: [...continueWatching].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 40),
    listRemoved,
    continueRemoved,
    progress,
    watched,
  };
}
