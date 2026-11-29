/**
 * Trailer autoplay rules (pure; unit-tested).
 *
 * Sources: only the YouTube ids that the catalog's own metadata lists (`trailers`,
 * `trailerStreams`). No searching, no guessed URLs, never a full title.
 * Player: YouTube's official embedded player (privacy-enhanced domain), the permitted way
 * to play those ids. It is a separate, sandboxed frame: it cannot touch the app.
 */

import { lunaCall, platform } from '../../platform/platform';

export const TRAILER_DELAY_MS = 5000;
/** The trailer is shown only after it has played steadily this long (the player's own start-up icons are gone by then). */
export const TRAILER_REVEAL_MS = 1200;
/**
 * The player is laid out at this small size and scaled up: YouTube then picks a light stream
 * (≈360p) that TV boxes decode smoothly, behind a dimmed, blurred-by-scale backdrop.
 */
export const TRAILER_LAYOUT = { width: 640, height: 360 } as const;

/** Scale that makes the small player cover a box, with extra over-scan to push the player's own edge chrome out of view. */
export function coverScale(box: { width: number; height: number }, overscan = 1.18): number {
  if (!(box.width > 0) || !(box.height > 0)) return 1;
  return Math.max(box.width / TRAILER_LAYOUT.width, box.height / TRAILER_LAYOUT.height) * overscan;
}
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

export type PlayerSignal = 'playing' | 'paused' | 'buffering' | 'ended' | 'error' | null;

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
  if (state === 2) return 'paused';
  if (state === 3 || state === -1 || state === 5) return 'buffering';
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

/**
 * Android TV: hand the trailer to the TV's own YouTube app (smooth, full quality; Back returns to
 * LUMIO). Returns false when not on the Android host or no YouTube app is installed — the page
 * then plays it itself.
 */
export function openInYouTubeApp(ytId: string): boolean {
  if (!isYouTubeId(ytId)) return false;
  const host = (globalThis as { LumioNative?: { openYouTube?: (id: string) => boolean } }).LumioNative;
  if (typeof host?.openYouTube !== 'function') return false;
  try {
    return host.openYouTube(ytId) === true;
  } catch {
    return false;
  }
}

/** LG webOS: the YouTube app's id and its documented launch parameter. */
export const WEBOS_YOUTUBE_APP = 'youtube.leanback.v4';

/**
 * Opens the trailer in the TV's own YouTube app: Android TV through the LUMIO host, LG webOS
 * through the system application manager. Resolves false when that is not possible, so the
 * page can play it itself.
 */
export async function openTrailerExternally(ytId: string): Promise<boolean> {
  if (!isYouTubeId(ytId)) return false;
  if (openInYouTubeApp(ytId)) return true;
  if (platform() !== 'webos') return false;
  const reply = await lunaCall('luna://com.webos.applicationManager/launch', { id: WEBOS_YOUTUBE_APP, params: { contentTarget: `v=${ytId}` } });
  return reply?.returnValue === true;
}
