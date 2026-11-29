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

/**
 * LUMIO's trailer page (docs/player/trailer.html, published with GitHub Pages). Used when LUMIO
 * runs from local files (LG webOS): such pages send YouTube no Referer and its player refuses
 * (error 153). The page is a normal https page that shows YouTube's player and relays only its
 * state and play/pause.
 */
export const TRAILER_PAGE_ORIGIN = 'https://kleanthis1996.github.io';
export const TRAILER_PAGE_URL = `${TRAILER_PAGE_ORIGIN}/lumio/player/trailer.html`;

const YT_ORIGINS = new Set(['https://www.youtube-nocookie.com', 'https://www.youtube.com', TRAILER_PAGE_ORIGIN]);

/** True when this copy of LUMIO can't embed YouTube directly (no http(s) origin to identify it). */
export function needsTrailerPage(protocol = typeof location !== 'undefined' ? location.protocol : 'https:'): boolean {
  return protocol !== 'http:' && protocol !== 'https:';
}

/** The trailer page for a video id (only a valid id is ever put in the address). */
export function trailerPageUrl(ytId: string, opts: { muted: boolean }): string | null {
  if (!isYouTubeId(ytId)) return null;
  return `${TRAILER_PAGE_URL}?${new URLSearchParams({ v: ytId, mute: opts.muted ? '1' : '0' }).toString()}`;
}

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

/**
 * Full-screen trailer sizes, largest first. YouTube's player picks its stream by the size it is
 * laid out at, so the size decides how heavy the video is for the TV to decode.
 */
export const TRAILER_SIZES = [
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
  { width: 854, height: 480 },
] as const;

/**
 * Where to start: 720p on LG TVs (the TV's own browser decodes it in hardware) and capable
 * boxes; 480p on lighter Android boxes, where 720p in a web view stuttered; 1080p only on
 * high-end computers.
 */
export function trailerStartSize(tier: 'low' | 'mid' | 'high', where: string): number {
  if (where === 'webos') return 1;
  if (where === 'android') return tier === 'high' ? 1 : 2;
  return tier === 'high' ? 0 : tier === 'mid' ? 1 : 2;
}

/**
 * Smoothness guard: if the trailer stops to load twice within 30 s once it has started, step
 * down one size (never up again in that trailer). Pure, so it can be tested.
 */
export function nextTrailerSize(current: number, stalls: number[], now: number): number {
  const recent = stalls.filter((t) => now - t <= 30_000);
  return recent.length >= 2 && current < TRAILER_SIZES.length - 1 ? current + 1 : current;
}

/** Opens connections to YouTube ahead of time (on title pages), so a trailer starts sooner. */
export function preconnectYouTube() {
  if (typeof document === 'undefined' || document.querySelector('link[data-lumio-preconnect]')) return;
  for (const href of [YT_EMBED_ORIGIN, 'https://www.youtube.com', 'https://i.ytimg.com', 'https://s.ytimg.com']) {
    const link = document.createElement('link');
    link.rel = 'preconnect';
    link.href = href;
    link.crossOrigin = 'anonymous';
    link.setAttribute('data-lumio-preconnect', '');
    document.head.appendChild(link);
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
