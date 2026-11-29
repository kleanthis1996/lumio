import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findNext, type NavNode } from '../../src/navigation/spatial';
import { parsePath, paths } from '../../src/app/router';

/** Builds a TV-like layout: rail on the left, a hero button, two carousel rows. */
function layout(): NavNode[] {
  const nodes: NavNode[] = [];
  for (let i = 0; i < 4; i++) nodes.push({ id: `rail${i}`, zone: 'rail', rect: { left: 16, right: 96, top: 300 + i * 70, bottom: 360 + i * 70 } });
  nodes.push({ id: 'play', zone: 'content', rect: { left: 150, right: 330, top: 540, bottom: 600 } });
  nodes.push({ id: 'info', zone: 'content', rect: { left: 350, right: 600, top: 540, bottom: 600 } });
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < 8; i++) {
      const left = 150 + i * 240;
      nodes.push({ id: `r${row}c${i}`, zone: 'content', row: `row${row}`, rect: { left, right: left + 216, top: 700 + row * 540, bottom: 1024 + row * 540 } });
    }
  }
  return nodes;
}

const byId = (nodes: NavNode[], id: string) => nodes.find((n) => n.id === id)!;

describe('spatial navigation', () => {
  const nodes = layout();
  const mem = () => ({ rowLast: {} as Record<string, string>, zoneLast: {} as Record<string, string> });

  it('moves left/right within a row', () => {
    assert.equal(findNext(byId(nodes, 'r0c2'), nodes, 'right', mem())?.id, 'r0c3');
    assert.equal(findNext(byId(nodes, 'r0c2'), nodes, 'left', mem())?.id, 'r0c1');
  });

  it('leaves the row to the rail from the first item', () => {
    assert.equal(findNext(byId(nodes, 'r0c0'), nodes, 'left', mem())?.zone, 'rail');
  });

  it('stays put at the end of a row (no wrap into other rows)', () => {
    assert.equal(findNext(byId(nodes, 'r0c7'), nodes, 'right', mem()), null);
  });

  it('moves down to the next row, aligned to the closest column', () => {
    assert.equal(findNext(byId(nodes, 'r0c3'), nodes, 'down', mem())?.id, 'r1c3');
    assert.equal(findNext(byId(nodes, 'play'), nodes, 'down', mem())?.id, 'r0c0');
  });

  it('restores the last focused item when re-entering a row', () => {
    const m = mem();
    m.rowLast.row0 = 'r0c5';
    assert.equal(findNext(byId(nodes, 'r1c1'), nodes, 'up', m)?.id, 'r0c5');
  });

  it('moves up from the first row to the hero', () => {
    assert.equal(findNext(byId(nodes, 'r0c0'), nodes, 'up', mem())?.id, 'play');
  });

  it('restores zone memory when returning from the rail', () => {
    const m = mem();
    m.zoneLast.content = 'r1c4';
    assert.equal(findNext(byId(nodes, 'rail1'), nodes, 'right', m)?.id, 'r1c4');
  });

  it('never leaves a zone vertically (bottom row + Down stays put)', () => {
    assert.equal(findNext(byId(nodes, 'r1c0'), nodes, 'down', mem()), null);
  });

  it('moves vertically within the rail', () => {
    assert.equal(findNext(byId(nodes, 'rail1'), nodes, 'down', mem())?.id, 'rail2');
    assert.equal(findNext(byId(nodes, 'rail0'), nodes, 'up', mem()), null);
  });

  it('moves between buttons on the same line', () => {
    assert.equal(findNext(byId(nodes, 'play'), nodes, 'right', mem())?.id, 'info');
  });
});

describe('router', () => {
  it('round-trips paths with encoded ids', () => {
    const p = paths.player('series', 'lumiodemo:harbor-lights', 'lumiodemo:harbor-lights:1:2', 'http:abc');
    assert.deepEqual(parsePath(p), { name: 'player', type: 'series', id: 'lumiodemo:harbor-lights', videoId: 'lumiodemo:harbor-lights:1:2', source: 'http:abc' });
    assert.deepEqual(parsePath(paths.details('movie', 'tt 1/2')), { name: 'details', type: 'movie', id: 'tt 1/2' });
    assert.deepEqual(parsePath(paths.search('a&b')), { name: 'search', q: 'a&b' });
  });
  it('falls back to home for unknown or incomplete paths', () => {
    assert.deepEqual(parsePath('/nope'), { name: 'home' });
    assert.deepEqual(parsePath('/details/movie'), { name: 'home' });
  });
});
