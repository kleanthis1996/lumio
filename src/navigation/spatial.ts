/**
 * Pure spatial-navigation logic (no DOM): given the focused node, all candidate nodes and
 * a direction, choose the next node. Rules, in order:
 *
 * 1. Left/Right inside a row (carousel) stays in that row.
 * 2. Up/Down picks the nearest row/element in that direction. Entering a row restores the
 *    item last focused in it (or the item horizontally closest).
 * 3. Moving into another zone (e.g. nav rail → content) restores that zone's last focus.
 *    Up/Down leaves the current zone only when nothing in it lies in that direction.
 * 4. Otherwise: geometric nearest neighbour in the direction's half-plane, preferring
 *    elements that overlap on the orthogonal axis.
 */

export type Direction = 'up' | 'down' | 'left' | 'right';

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface NavNode {
  id: string;
  rect: Rect;
  row?: string;
  zone?: string;
}

export interface NavMemory {
  rowLast: Record<string, string>;
  zoneLast: Record<string, string>;
}

const cx = (r: Rect) => (r.left + r.right) / 2;
const cy = (r: Rect) => (r.top + r.bottom) / 2;

function isInDirection(from: Rect, to: Rect, dir: Direction): boolean {
  // A candidate must lie mostly beyond the current element's edge in that direction.
  const halfW = (from.right - from.left) / 2;
  const halfH = (from.bottom - from.top) / 2;
  switch (dir) {
    case 'right':
      return cx(to) > cx(from) + 1 && to.left >= from.right - halfW;
    case 'left':
      return cx(to) < cx(from) - 1 && to.right <= from.left + halfW;
    case 'down':
      return cy(to) > cy(from) + 1 && to.top >= from.bottom - halfH;
    case 'up':
      return cy(to) < cy(from) - 1 && to.bottom <= from.top + halfH;
  }
}

function overlap(a1: number, a2: number, b1: number, b2: number) {
  return Math.min(a2, b2) - Math.max(a1, b1);
}

export function distance(from: Rect, to: Rect, dir: Direction): number {
  const horizontal = dir === 'left' || dir === 'right';
  let primary: number;
  if (dir === 'right') primary = to.left - from.right;
  else if (dir === 'left') primary = from.left - to.right;
  else if (dir === 'down') primary = to.top - from.bottom;
  else primary = from.top - to.bottom;
  primary = Math.max(0, primary);

  const ov = horizontal ? overlap(from.top, from.bottom, to.top, to.bottom) : overlap(from.left, from.right, to.left, to.right);
  const secondary = ov > 0 ? 0 : horizontal ? Math.abs(cy(to) - cy(from)) : Math.abs(cx(to) - cx(from));
  return primary + secondary * 2;
}

function nearest(from: Rect, nodes: NavNode[], dir: Direction): NavNode | null {
  let best: NavNode | null = null;
  let bestScore = Infinity;
  for (const n of nodes) {
    if (!isInDirection(from, n.rect, dir)) continue;
    const d = distance(from, n.rect, dir);
    if (d < bestScore) {
      best = n;
      bestScore = d;
    }
  }
  return best;
}

function closestInRow(from: Rect, rowNodes: NavNode[]): NavNode | null {
  let best: NavNode | null = null;
  let bestScore = Infinity;
  for (const n of rowNodes) {
    const ov = overlap(from.left, from.right, n.rect.left, n.rect.right);
    const score = ov > 0 ? Math.abs(cx(n.rect) - cx(from)) * 0.25 : Math.abs(cx(n.rect) - cx(from));
    if (score < bestScore) {
      best = n;
      bestScore = score;
    }
  }
  return best;
}

export function findNext(from: NavNode, nodes: NavNode[], dir: Direction, memory: NavMemory = { rowLast: {}, zoneLast: {} }): NavNode | null {
  const others = nodes.filter((n) => n.id !== from.id);
  const byId = new Map(others.map((n) => [n.id, n]));

  // 1. Horizontal movement within a row.
  if ((dir === 'left' || dir === 'right') && from.row) {
    const rowNodes = others.filter((n) => n.row === from.row);
    const inRow = nearest(from.rect, rowNodes, dir);
    if (inRow) return inRow;
  }

  // Candidate pool: when moving vertically out of a row, ignore the rest of that row.
  const vertical = dir === 'up' || dir === 'down';
  let pool = vertical && from.row ? others.filter((n) => n.row !== from.row) : others;
  // Up/Down prefers the current zone; another zone (e.g. the top navigation bar) is entered
  // only when nothing in this zone lies in that direction.
  if (vertical && from.zone) {
    const same = pool.filter((n) => n.zone === from.zone);
    if (nearest(from.rect, same, dir)) pool = same;
  }
  const target = nearest(from.rect, pool, dir);
  if (!target) return null;

  // 3. Zone change → restore last focus in that zone.
  if (target.zone && target.zone !== from.zone) {
    const remembered = memory.zoneLast[target.zone];
    const node = remembered ? byId.get(remembered) : undefined;
    if (node) return node;
  }

  // 2. Entering a row vertically → restore that row's last item, else closest column.
  if (vertical && target.row && target.row !== from.row) {
    const remembered = memory.rowLast[target.row];
    const node = remembered ? byId.get(remembered) : undefined;
    if (node) return node;
    return closestInRow(from.rect, others.filter((n) => n.row === target.row)) ?? target;
  }
  return target;
}
