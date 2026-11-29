/**
 * Subtitle files (SRT / WebVTT) → timed lines, for LUMIO's own subtitle renderer.
 * Text only: markup ({\an8}, <i>, <font>, …) is removed, never rendered.
 */
export interface Cue {
  start: number;
  end: number;
  text: string;
}

const MAX_BYTES = 2_000_000;
const MAX_CUES = 12_000;
const TIME = /(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;

function seconds(stamp: string): number | null {
  const m = TIME.exec(stamp);
  if (!m) return null;
  const [, h, mm, ss, ms] = m;
  return (Number(h ?? 0) * 3600 + Number(mm) * 60 + Number(ss) + Number(ms.padEnd(3, '0')) / 1000) || 0;
}

function clean(text: string): string {
  return text
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<[^>]{0,200}>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, 500);
}

/** Parses SRT or WebVTT. Lines without valid times are skipped; the result is sorted by start. */
export function parseSubtitles(raw: string): Cue[] {
  const text = raw.slice(0, MAX_BYTES).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const blocks = text.split(/\n{2,}/);
  const cues: Cue[] = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->');
    const start = seconds(a);
    const end = seconds(b ?? '');
    if (start === null || end === null || end <= start || end - start > 60) continue;
    const body = clean(lines.slice(i + 1).join('\n'));
    if (!body) continue;
    cues.push({ start, end, text: body });
    if (cues.length >= MAX_CUES) break;
  }
  return cues.sort((x, y) => x.start - y.start);
}

/** The line to show at time `t` (seconds), or null. Binary search; overlapping lines are joined. */
export function cueAt(cues: Cue[], t: number): string | null {
  let lo = 0;
  let hi = cues.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (found < 0) return null;
  const lines: string[] = [];
  for (let i = found; i >= 0 && i > found - 4; i--) if (cues[i].start <= t && t < cues[i].end) lines.unshift(cues[i].text);
  return lines.length ? lines.join('\n') : null;
}
