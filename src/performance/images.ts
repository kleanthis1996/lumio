/**
 * Artwork sizing: request the smallest image that is still sharp at its real on-screen size.
 *
 * Only hosts with documented, stable size variants are rewritten; any other URL is used as-is
 * (LUMIO never guesses URL schemes). Width targets are in device pixels.
 */

const TMDB_SIZES = { poster: [92, 154, 185, 342, 500, 780], backdrop: [300, 780, 1280] } as const;

export type ArtKind = 'poster' | 'landscape' | 'backdrop';

function pick(sizes: readonly number[], target: number): number | null {
  for (const s of sizes) if (s >= target) return s;
  return null; // larger than every variant: use the original
}

export function sizedImageUrl(url: string | undefined, targetPx: number, kind: ArtKind): string | undefined {
  if (!url || !(targetPx > 0)) return url;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return url;

  // TMDB: https://image.tmdb.org/t/p/<size>/<file>
  if (u.hostname === 'image.tmdb.org') {
    const m = u.pathname.match(/^\/t\/p\/([^/]+)\/(.+)$/);
    if (!m) return url;
    const sizes = kind === 'poster' ? TMDB_SIZES.poster : TMDB_SIZES.backdrop;
    const size = pick(sizes, targetPx);
    u.pathname = `/t/p/${size ? `w${size}` : 'original'}/${m[2]}`;
    return u.toString();
  }

  // Metahub (Cinemeta artwork): /<poster|background|logo>/<small|medium|large>/<id>/img
  if (/^(images|live|episodes)\.metahub\.space$/.test(u.hostname)) {
    const m = u.pathname.match(/^\/(poster|background)\/(small|medium|large)\/(.+)$/);
    if (!m) return url;
    const variant = m[1] === 'poster' ? (targetPx <= 200 ? 'small' : targetPx <= 400 ? 'medium' : 'large') : targetPx <= 1000 ? 'medium' : 'large';
    u.pathname = `/${m[1]}/${variant}/${m[3]}`;
    return u.toString();
  }
  return url;
}

/** Device-pixel width for an element `rem` wide, capped by the tier budget. */
export function targetWidthPx(rem: number, rootFontPx: number, dpr: number, stageScale: number, capPx: number): number {
  const px = Math.ceil(rem * rootFontPx * Math.max(1, dpr) * (stageScale > 0 ? stageScale : 1));
  return Math.min(px, capPx);
}
