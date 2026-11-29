import type { MetaDetail, Video } from '../../integrations/stremio/types';
import { WATCHED_THRESHOLD, type ContinueEntry, type VideoProgress } from '../../stores/library';

export interface PlayTarget {
  video: Video | null;
  videoId: string;
  resumeAt: number;
  verb: 'play' | 'resume' | 'continue';
  /** English label kept for logs/tests; the UI uses playLabel() for the localised text. */
  label: string;
}

/** Playable episodes in order, with specials (season 0) excluded from auto-play order. */
export function playableEpisodes(meta: MetaDetail): Video[] {
  return meta.videos.filter((v) => v.available !== false && (v.season ?? 1) > 0);
}

export function nextEpisode(meta: MetaDetail, current: Video | null): Video | null {
  if (!current) return null;
  const list = playableEpisodes(meta);
  const i = list.findIndex((v) => v.id === current.id);
  return i >= 0 && i < list.length - 1 ? list[i + 1] : null;
}

/** What "Play" means for this title right now: resume, continue to the next episode, or start. */
export function resolvePlayTarget(meta: MetaDetail, cont: ContinueEntry | undefined, progress: Record<string, VideoProgress>, watched: Record<string, number>): PlayTarget {
  const isSeries = meta.videos.length > 0 && meta.type !== 'movie';
  if (!isSeries) {
    const p = progress[meta.id];
    const resumeAt = p && p.position > 30 && p.position / p.duration < WATCHED_THRESHOLD ? p.position : 0;
    return { video: null, videoId: meta.id, resumeAt, verb: resumeAt ? 'resume' : 'play', label: resumeAt ? 'Resume' : 'Play' };
  }
  const episodes = playableEpisodes(meta);
  let video = cont ? meta.videos.find((v) => v.id === cont.videoId) ?? null : null;
  if (!video) video = episodes.find((v) => !watched[v.id]) ?? episodes[0] ?? meta.videos[0] ?? null;
  if (!video) return { video: null, videoId: meta.id, resumeAt: 0, verb: 'play', label: 'Play' };
  const p = progress[video.id];
  const resumeAt = p && p.position > 30 && p.position / p.duration < WATCHED_THRESHOLD ? p.position : 0;
  const ep = video.season != null && video.episode != null ? `S${video.season} E${video.episode}` : '';
  const verb = resumeAt ? 'resume' : cont || episodes.some((e) => watched[e.id]) ? 'continue' : 'play';
  const word = verb === 'resume' ? 'Resume' : verb === 'continue' ? 'Continue' : 'Play';
  return { video, videoId: video.id, resumeAt, verb, label: ep ? `${word} ${ep}` : word };
}
