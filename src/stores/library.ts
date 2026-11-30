import type { MetaPreview, Video } from '../integrations/stremio/types';
import { createStore, is } from './createStore';

/** Local library: My List, per-video progress, watched state. */

export interface LibraryItem {
  id: string;
  type: string;
  name: string;
  poster?: string;
  background?: string;
  year?: number;
  genres: string[];
  sourceAddonId?: string;
  addedAt: number;
}

export interface VideoProgress {
  position: number;
  duration: number;
  updatedAt: number;
}

/** "Continue watching" pointer: the most recent video for a title. */
export interface ContinueEntry {
  metaId: string;
  type: string;
  name: string;
  poster?: string;
  background?: string;
  sourceAddonId?: string;
  videoId: string;
  season?: number;
  episode?: number;
  episodeTitle?: string;
  thumbnail?: string;
  updatedAt: number;
}

export interface LibraryState {
  list: LibraryItem[];
  progress: Record<string, VideoProgress>;
  watched: Record<string, number>;
  continueWatching: ContinueEntry[];
  /** Audio language the viewer picked by hand, per title (ISO 639-1). Respected while available. */
  audioChoice: Record<string, string>;
  /**
   * Subtitles per video and source: the file the viewer kept (by hash, never the address) with
   * its timing correction, and files found out of time — so resuming shows the same, in time.
   */
  subtitleMemory: Record<string, SubtitleMemory>;
  /**
   * When a title left My List / Continue Watching (metaId → ms). Kept so that sync can tell the
   * other devices "removed" instead of the title coming back from them.
   */
  listRemoved: Record<string, number>;
  continueRemoved: Record<string, number>;
}

export interface SubtitleMemory {
  /** Source (candidate id) the memory belongs to: timing depends on the exact release. */
  cand: string;
  good?: { h: string; offset: number };
  bad: string[];
  at: number;
}

const MAX_SUBTITLE_MEMORY = 300;

export const WATCHED_THRESHOLD = 0.92;
const MAX_PROGRESS_ENTRIES = 500;
const MAX_CONTINUE = 40;
const MAX_AUDIO_CHOICES = 200;

export const libraryStore = createStore<LibraryState>(
  { list: [], progress: {}, watched: {}, continueWatching: [], audioChoice: {}, subtitleMemory: {}, listRemoved: {}, continueRemoved: {} },
  {
    persist: {
      key: 'library',
      version: 1,
      pick: (s) => s,
      restore: (raw) => {
        if (!is.record(raw)) return null;
        const list = is.array(raw.list)
          ? raw.list.filter((i): i is LibraryItem => is.record(i) && is.string(i.id) && is.string(i.type) && is.string(i.name)).map((i) => ({ ...i, genres: is.array(i.genres) ? i.genres : [] }))
          : [];
        const progress: Record<string, VideoProgress> = {};
        if (is.record(raw.progress)) {
          for (const [k, v] of Object.entries(raw.progress)) {
            if (is.record(v) && is.number(v.position) && is.number(v.duration)) progress[k] = { position: v.position, duration: v.duration, updatedAt: is.number(v.updatedAt) ? v.updatedAt : 0 };
          }
        }
        const watched: Record<string, number> = {};
        if (is.record(raw.watched)) for (const [k, v] of Object.entries(raw.watched)) if (is.number(v)) watched[k] = v;
        const continueWatching = is.array(raw.continueWatching)
          ? raw.continueWatching.filter((c): c is ContinueEntry => is.record(c) && is.string(c.metaId) && is.string(c.videoId) && is.string(c.name))
          : [];
        const audioChoice: Record<string, string> = {};
        if (is.record(raw.audioChoice)) for (const [k, v] of Object.entries(raw.audioChoice)) if (is.string(v) && /^[a-z]{2,3}(:(commentary|description))?$/.test(v)) audioChoice[k] = v;
        const subtitleMemory: Record<string, SubtitleMemory> = {};
        if (is.record(raw.subtitleMemory)) {
          for (const [k, v] of Object.entries(raw.subtitleMemory)) {
            if (!is.record(v) || !is.string(v.cand) || !is.number(v.at)) continue;
            const good = is.record(v.good) && is.string(v.good.h) && is.number(v.good.offset) && Math.abs(v.good.offset) <= 600 ? { h: v.good.h, offset: v.good.offset } : undefined;
            const bad = is.array(v.bad) ? v.bad.filter(is.string).slice(-20) : [];
            subtitleMemory[k] = { cand: v.cand, good, bad, at: v.at };
          }
        }
        const stamps = (v: unknown) => {
          const out: Record<string, number> = {};
          if (is.record(v)) for (const [k, t] of Object.entries(v)) if (is.number(t)) out[k] = t;
          return out;
        };
        return { list, progress, watched, continueWatching, audioChoice, subtitleMemory, listRemoved: stamps(raw.listRemoved), continueRemoved: stamps(raw.continueRemoved) };
      },
    },
  },
);

function toItem(meta: MetaPreview): LibraryItem {
  return {
    id: meta.id,
    type: meta.type,
    name: meta.name,
    poster: meta.poster,
    background: meta.background,
    year: meta.year,
    genres: meta.genres,
    sourceAddonId: meta.sourceAddonId,
    addedAt: Date.now(),
  };
}

function prune<T>(record: Record<string, T & { updatedAt: number }>, max: number) {
  const entries = Object.entries(record);
  if (entries.length <= max) return record;
  return Object.fromEntries(entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt).slice(0, max));
}

function without(m: Record<string, number>, key: string): Record<string, number> {
  if (!(key in m)) return m;
  const next = { ...m };
  delete next[key];
  return next;
}

/** Removal marks are only needed until every device has synced: keep the newest 500. */
function trimStamps(m: Record<string, number>): Record<string, number> {
  const entries = Object.entries(m);
  return entries.length <= 500 ? m : Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, 500));
}

function trimMemory(m: Record<string, SubtitleMemory>): Record<string, SubtitleMemory> {
  const entries = Object.entries(m);
  if (entries.length <= MAX_SUBTITLE_MEMORY) return m;
  return Object.fromEntries(entries.sort((a, b) => b[1].at - a[1].at).slice(0, MAX_SUBTITLE_MEMORY));
}

export const libraryActions = {
  isSaved: (id: string) => libraryStore.getState().list.some((i) => i.id === id),

  add(meta: MetaPreview) {
    if (libraryActions.isSaved(meta.id)) return;
    libraryStore.setState((s) => ({ list: [toItem(meta), ...s.list], listRemoved: without(s.listRemoved, meta.id) }));
  },

  remove(id: string) {
    libraryStore.setState((s) => ({ list: s.list.filter((i) => i.id !== id), listRemoved: trimStamps({ ...s.listRemoved, [id]: Date.now() }) }));
  },

  toggle(meta: MetaPreview): boolean {
    if (libraryActions.isSaved(meta.id)) {
      libraryActions.remove(meta.id);
      return false;
    }
    libraryActions.add(meta);
    return true;
  },

  /**
   * "Start from beginning": the saved position of this video goes back to 0 and the language
   * picked by hand for this title is forgotten. Watched marks, My List and Continue Watching stay.
   */
  startFresh(metaId: string, videoId: string) {
    libraryStore.setState((s) => {
      const progress = { ...s.progress };
      if (progress[videoId]) progress[videoId] = { ...progress[videoId], position: 0, updatedAt: Date.now() };
      const audioChoice = { ...s.audioChoice };
      delete audioChoice[metaId];
      return { progress, audioChoice };
    });
  },

  /**
   * Record playback progress. When a video passes the watched threshold it is marked as
   * watched and, for series, Continue Watching advances to `nextVideo` (if any).
   */
  recordProgress(meta: MetaPreview, video: Video | null, position: number, duration: number, nextVideo?: Video | null) {
    if (!(duration > 0) || position < 0) return;
    const videoId = video?.id ?? meta.id;
    const now = Date.now();
    const finished = position / duration >= WATCHED_THRESHOLD;
    libraryStore.setState((s) => {
      const progress = prune({ ...s.progress, [videoId]: { position: finished ? 0 : position, duration, updatedAt: now } }, MAX_PROGRESS_ENTRIES);
      const watched = finished ? { ...s.watched, [videoId]: now } : s.watched;
      const wasInContinue = s.continueWatching.some((c) => c.metaId === meta.id);
      let continueWatching = s.continueWatching.filter((c) => c.metaId !== meta.id);
      const target = finished ? nextVideo ?? null : video;
      const keep = !finished || (finished && nextVideo);
      let continueRemoved = s.continueRemoved;
      if (keep && (position > 5 || finished)) {
        continueWatching = [
          {
            metaId: meta.id,
            type: meta.type,
            name: meta.name,
            poster: meta.poster,
            background: meta.background,
            sourceAddonId: meta.sourceAddonId,
            videoId: target?.id ?? meta.id,
            season: target?.season,
            episode: target?.episode,
            episodeTitle: target ? target.title : undefined,
            thumbnail: target?.thumbnail,
            updatedAt: now,
          },
          ...continueWatching,
        ].slice(0, MAX_CONTINUE);
        continueRemoved = without(continueRemoved, meta.id);
      } else if (wasInContinue) continueRemoved = trimStamps({ ...continueRemoved, [meta.id]: now });
      return { progress, watched, continueWatching, continueRemoved };
    });
  },

  /** Remember (or forget, with null) the audio language chosen by hand for a title. */
  setAudioChoice(metaId: string, language: string | null) {
    libraryStore.setState((s) => {
      const next = { ...s.audioChoice };
      delete next[metaId];
      if (language && /^[a-z]{2,3}(:(commentary|description))?$/.test(language)) next[metaId] = language;
      const keys = Object.keys(next);
      for (const k of keys.slice(0, Math.max(0, keys.length - MAX_AUDIO_CHOICES))) delete next[k];
      return { audioChoice: next };
    });
  },

  /** The subtitle file being shown for this video and source, with its timing correction. */
  rememberSubtitle(videoId: string, cand: string, h: string, offset: number) {
    libraryStore.setState((s) => {
      const prev = s.subtitleMemory[videoId];
      const entry: SubtitleMemory = { cand, good: { h, offset }, bad: prev?.cand === cand ? prev.bad.filter((b) => b !== h) : [], at: Date.now() };
      return { subtitleMemory: trimMemory({ ...s.subtitleMemory, [videoId]: entry }) };
    });
  },

  /** A subtitle file the viewer found out of time ("Try others"): not chosen again for this source. */
  rejectSubtitle(videoId: string, cand: string, h: string) {
    libraryStore.setState((s) => {
      const prev = s.subtitleMemory[videoId];
      const same = prev?.cand === cand;
      const entry: SubtitleMemory = { cand, good: same && prev.good?.h !== h ? prev.good : undefined, bad: [...(same ? prev.bad : []), h].slice(-20), at: Date.now() };
      return { subtitleMemory: trimMemory({ ...s.subtitleMemory, [videoId]: entry }) };
    });
  },

  removeFromContinue(metaId: string) {
    libraryStore.setState((s) => ({ continueWatching: s.continueWatching.filter((c) => c.metaId !== metaId), continueRemoved: trimStamps({ ...s.continueRemoved, [metaId]: Date.now() }) }));
  },

  setWatched(videoId: string, watched: boolean) {
    libraryStore.setState((s) => {
      const next = { ...s.watched };
      if (watched) next[videoId] = Date.now();
      else delete next[videoId];
      const progress = { ...s.progress };
      if (watched) delete progress[videoId];
      return { watched: next, progress };
    });
  },

  clear() {
    libraryStore.setState({ list: [], progress: {}, watched: {}, continueWatching: [], subtitleMemory: {}, listRemoved: {}, continueRemoved: {} });
  },
};

export function progressFraction(p: VideoProgress | undefined): number {
  if (!p || !(p.duration > 0)) return 0;
  return Math.min(1, Math.max(0, p.position / p.duration));
}
