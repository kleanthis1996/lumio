/**
 * LUMIO symbol geometry, traced from the owner's original artwork (the white symbol), for the
 * one-colour versions and the drawn fallback intro. The colour logo, app icon, TV banner and
 * ring loader are the original artwork itself (public/brand/*.png). Paths live in a 100×100 box.
 *
 * SYMBOL: a solid curved L — a tall stem that leans into a sweeping tail.
 *   The flat shape alone carries the identity (works in one colour at 16 px).
 * SHEEN: an optional highlight along the inner curve (colour versions only).
 * CENTERLINE: the path a point of light travels to "draw" the symbol; it runs down the
 *   stem and out along the tail, inside the solid shape.
 * FLARE: the warm point of light at the tip of the tail.
 */
export const SYMBOL_PATH =
  'M37.1 4.0 L36.5 4.5 L33.2 6.3 L32.8 6.7 L31.5 7.5 L30.9 7.7 L27.9 9.8 L24.8 12.2 L21.6 15.3 L18.6 18.9 L16.8 21.6 L14.5 26.0 L14.4 26.5 L13.9 27.5 L13.1 29.8 L13.0 30.6 L12.4 32.5 L12.3 34.2 L12.0 35.7 L12.0 77.5 L12.4 80.4 L12.8 81.4 L13.1 82.7 L13.7 84.5 L14.6 86.3 L16.0 88.3 L17.7 90.3 L18.9 91.5 L20.8 92.8 L23.8 94.2 L25.6 94.6 L26.6 95.2 L27.9 95.3 L29.1 95.7 L31.3 95.9 L62.3 95.8 L68.7 94.9 L69.7 94.6 L71.1 94.4 L72.1 93.9 L73.1 93.7 L74.2 93.2 L75.3 92.9 L79.6 90.8 L82.8 88.6 L85.9 85.8 L87.9 83.6 L87.8 83.1 L72.5 83.0 L69.5 82.9 L67.9 82.5 L64.9 82.1 L63.5 81.7 L61.9 81.4 L60.8 81.0 L59.7 80.8 L58.6 80.3 L56.8 79.9 L56.3 79.5 L55.5 79.3 L52.4 77.8 L52.1 77.5 L51.4 77.1 L48.2 74.9 L46.7 73.7 L44.2 71.2 L42.0 68.3 L41.7 67.6 L41.4 67.3 L41.0 66.4 L40.7 66.1 L40.3 64.9 L39.8 64.2 L39.6 63.2 L39.1 62.3 L38.9 61.3 L38.5 60.1 L37.8 55.0 L37.7 36.5 L37.8 4.3 L37.6 4.0Z';
/** Not used by the original-artwork logo; kept for the drawn fallback intro. */
export const SHEEN_PATH = 'M47 6C47.2 30 47.5 45 47.5 59C47.5 67 50 74 56 78.5C66 85.5 80 87.5 94 85C82 86 70 84 60 77C53 72 50.5 64 50.5 55C50.5 40 49 22 47 6Z';
export const CENTERLINE_PATH = 'M33 6C27 14 25 22 25 32L25 70C25 82 34 88 48 88C62 88 76 87 88 84';
export const FLARE = { x: 87.9, y: 83.6, r: 11 } as const;

export const BRAND_COLORS = {
  violet: '#9b5cff',
  electric: '#4c5bff',
  violetDeep: '#7d4dff',
  violetLight: '#a46bff',
  warm: '#ffb46b',
  warmCore: '#fff8ea',
  night: '#05050c',
} as const;

/** The original artwork (transparent PNGs, served from the app itself). */
export const BRAND_IMAGES = {
  symbol: './brand/lumio-symbol.png',
  wordmark: './brand/lumio-wordmark.png',
  ring: './brand/lumio-ring.png',
  icon: './brand/lumio-icon.png',
} as const;
