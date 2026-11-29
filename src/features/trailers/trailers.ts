/**
 * Trailer autoplay rules (pure; unit-tested).
 *
 * Sources: only the YouTube ids that the catalog's own metadata lists (`trailers`,
 * `trailerStreams`). No searching, no guessed URLs, never a full title.
 * Player: YouTube's official embedded player (privacy-enhanced domain), the permitted way
 * to play those ids. It is a separate, sandboxed frame: it cannot touch the app.
 */

export const TRAILER_DELAY_MS = 5000;
export const YT_EMBED_ORIGIN = 'https://www.youtube-nocookie.com';
const YT_ORIGINS = new Set(['https://www.youtube-nocookie.com', 'https://www.youtube.com']);

export const isYouTubeId = (id: string) => /^[\w-]{6,20}$/.test(id);

export function embedUrl(ytId: string, opts: { muted: boolean; origin?: string }): string | null {
  if (!isYouTubeId(ytId)) return null;
  const q = new URLSearchParams({
    autoplay: '1',
    mute: opts.muted ? '1' : '0',
    controls: '0',
    disablekb: '1',
    fs: '0',
    rel: '0',
    playsinline: '1',
    iv_load_policy: '3',
    modestbranding: '1',
    enablejsapi: '1',
  });
  if (opts.origin && /^https?:\/\//.test(opts.origin)) q.set('origin', opts.origin);
  return `${YT_EMBED_ORIGIN}/embed/${encodeURIComponent(ytId)}?${q.toString()}`;
}

export type PlayerSignal = 'playing' | 'ended' | 'error' | null;

/**
 * Reads a message from the embedded player. Anything not from a YouTube origin, not JSON or
 * not one of the few fields we use is ignored — the frame's content is never trusted.
 */
export function readPlayerMessage(origin: string, data: unknown): PlayerSignal {
  if (!YT_ORIGINS.has(origin) || typeof data !== 'string' || data.length > 20_000) return null;
  let msg: unknown;
  try {
    msg = JSON.parse(data);
  } catch {
    return null;
  }
  if (!msg || typeof msg !== 'object') return null;
  const m = msg as { event?: unknown; info?: unknown };
  if (m.event === 'onError') return 'error';
  const state =
    m.event === 'onStateChange' ? m.info : m.event === 'infoDelivery' && m.info && typeof m.info === 'object' ? (m.info as { playerState?: unknown }).playerState : undefined;
  if (state === 1) return 'playing';
  if (state === 0) return 'ended';
  return null;
}

/** Which title a focused element stands for (Home hero and poster cards carry data-meta-*). */
export function metaOf(el: Element | null): { type: string; id: string; placement: 'hero' | 'ambient' } | null {
  const host = el?.closest?.('[data-meta-id][data-meta-type]');
  if (!host) return null;
  const type = host.getAttribute('data-meta-type') ?? '';
  const id = host.getAttribute('data-meta-id') ?? '';
  if (!type || !id) return null;
  return { type, id, placement: host.hasAttribute('data-trailer-hero') ? 'hero' : 'ambient' };
}
