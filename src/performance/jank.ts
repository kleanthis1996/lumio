/**
 * Runtime smoothness check without a permanent animation loop.
 *
 * Frames are sampled only for ~1 s after remote-control input (that is when smoothness matters
 * and when LUMIO animates). A burst is "janky" when more than a quarter of its frames took
 * longer than two frame budgets. Three janky bursts out of the last five → lighter effects for
 * the rest of the session (and as a hint for the next start). This never changes features.
 */
export interface BurstStats {
  frames: number;
  slowFrames: number;
  worstMs: number;
}

export function summarizeFrames(deltas: number[], budgetMs: number): BurstStats {
  const slow = deltas.filter((d) => d > budgetMs * 2).length;
  return { frames: deltas.length, slowFrames: slow, worstMs: deltas.length ? Math.max(...deltas) : 0 };
}

export class JankTracker {
  private recent: boolean[] = [];
  bursts = 0;
  jankyBursts = 0;
  worstMs = 0;

  constructor(
    private window = 5,
    private threshold = 3,
  ) {}

  /** Returns true when this burst tips the device into "struggling". */
  add(b: BurstStats): boolean {
    if (b.frames < 10) return false; // too short to judge (tab hidden, navigation)
    const janky = b.slowFrames / b.frames > 0.25;
    this.bursts++;
    if (janky) this.jankyBursts++;
    this.worstMs = Math.max(this.worstMs, b.worstMs);
    this.recent.push(janky);
    if (this.recent.length > this.window) this.recent.shift();
    const struggling = this.recent.filter(Boolean).length >= this.threshold;
    if (struggling) this.recent = []; // start over after acting
    return struggling;
  }
}

/** Sample animation-frame deltas for `durationMs`. Ends early if the page is hidden. */
export function sampleFrames(durationMs = 1000): Promise<number[]> {
  return new Promise((resolve) => {
    const deltas: number[] = [];
    let last = 0;
    const start = performance.now();
    const step = (t: number) => {
      if (last) deltas.push(t - last);
      last = t;
      if (t - start < durationMs && document.visibilityState === 'visible') requestAnimationFrame(step);
      else resolve(deltas);
    };
    requestAnimationFrame(step);
  });
}
