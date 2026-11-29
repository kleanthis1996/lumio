/**
 * LUMIO symbol geometry — the single source for every brand surface (logo, app icon,
 * startup intro, loaders). All paths live in a 100×100 box.
 *
 * SYMBOL: a solid curved L — a tall stem that leans into a sweeping tail.
 *   The flat shape alone carries the identity (works in one colour at 16 px).
 * SHEEN: an optional highlight along the inner curve (colour versions only).
 * CENTERLINE: the path a point of light travels to "draw" the symbol; it runs down the
 *   stem and out along the tail, inside the solid shape.
 * FLARE: the warm point of light at the tip of the tail.
 */
export const SYMBOL_PATH = 'M47 6C31 13 21 25 21 43L21 79C21 89.5 28 96 38 96L60 96C74 96 84.5 92.5 94 85C80 87.5 66 85.5 56 78.5C50 74 47.5 67 47.5 59Z';
export const SHEEN_PATH = 'M47 6C47.2 30 47.5 45 47.5 59C47.5 67 50 74 56 78.5C66 85.5 80 87.5 94 85C82 86 70 84 60 77C53 72 50.5 64 50.5 55C50.5 40 49 22 47 6Z';
export const CENTERLINE_PATH = 'M40 4C34 12 34 20 34 30L34 78C34 88 42 92 54 92C70 92 84 89 97 84';
export const FLARE = { x: 93, y: 85.2, r: 11 } as const;

export const BRAND_COLORS = {
  violet: '#9b5cff',
  electric: '#4c5bff',
  violetDeep: '#7d4dff',
  violetLight: '#a46bff',
  warm: '#ffb46b',
  warmCore: '#fff8ea',
  night: '#05050c',
} as const;
