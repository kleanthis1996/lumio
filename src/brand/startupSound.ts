/**
 * LUMIO startup sound — original, synthesised at run time with the Web Audio API
 * (no recorded samples, nothing borrowed). Four phases, timed to the intro:
 *   1 atmosphere: a low, filtered pad that slowly opens;
 *   2 shimmer: a rising pentatonic figure while the symbol is drawn;
 *   3 resonance: a warm major chord when the symbol completes;
 *   4 sparkle: three high, short notes as the intro settles.
 *
 * It plays through the normal media volume, so a muted TV stays silent. It is never
 * required: if the platform refuses audio (no Web Audio, autoplay blocked), the intro
 * simply plays without sound.
 */

export interface SoundTimeline {
  /** When the light starts to move (s). */
  emerge: number;
  /** When the symbol is complete (s). */
  complete: number;
  /** When the intro starts to fade out (s). */
  out: number;
}

type Ctx = AudioContext;

let shared: Ctx | null = null;

function context(): Ctx | null {
  if (shared) return shared;
  const AC = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  try {
    shared = new AC();
  } catch {
    return null;
  }
  return shared;
}

/** Plays the sound. Resolves to false when audio is unavailable (no error is thrown). */
export async function playStartupSound(tl: SoundTimeline, volume = 0.5): Promise<boolean> {
  const ctx = context();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended') await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 150))]);
  } catch {
    /* fall through */
  }
  if (ctx.state !== 'running') return false;

  const now = ctx.currentTime + 0.03;
  const master = ctx.createGain();
  master.gain.value = volume;
  master.connect(ctx.destination);

  // A short feedback echo gives the notes a sense of space without a reverb impulse file.
  const delay = ctx.createDelay();
  delay.delayTime.value = 0.23;
  const feedback = ctx.createGain();
  feedback.gain.value = 0.3;
  const wet = ctx.createGain();
  wet.gain.value = 0.35;
  delay.connect(feedback);
  feedback.connect(delay);
  delay.connect(wet);
  wet.connect(master);

  const tone = (freq: number, start: number, dur: number, o: { type?: OscillatorType; vol?: number; attack?: number; send?: number; detune?: number } = {}) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = o.type ?? 'sine';
    osc.frequency.value = freq;
    osc.detune.value = o.detune ?? 0;
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(o.vol ?? 0.1, start + (o.attack ?? 0.02));
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(g);
    g.connect(master);
    const send = ctx.createGain();
    send.gain.value = o.send ?? 0.6;
    g.connect(send);
    send.connect(delay);
    osc.start(start);
    osc.stop(start + dur + 0.05);
  };

  const end = tl.out + 0.8;
  // 1 Atmosphere
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(180, now);
  lp.frequency.linearRampToValueAtTime(900, now + tl.complete);
  lp.connect(master);
  for (const [f, d] of [
    [110, 0],
    [164.81, 4],
    [220, -5],
  ] as const) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.value = f;
    osc.detune.value = d;
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(0.035, now + Math.max(0.15, tl.emerge + 0.1));
    g.gain.linearRampToValueAtTime(0.025, now + tl.complete);
    g.gain.exponentialRampToValueAtTime(0.0001, now + end);
    osc.connect(g);
    g.connect(lp);
    osc.start(now);
    osc.stop(now + end + 0.1);
  }
  // 2 Shimmer while drawing
  const notes = [659.25, 739.99, 880, 987.77, 1108.73, 1318.51, 1479.98];
  const span = Math.max(0.2, tl.complete - tl.emerge);
  notes.forEach((f, i) => tone(f, now + tl.emerge + (i * span) / notes.length, 0.9, { vol: 0.045, attack: 0.01, send: 0.8, detune: i % 2 ? 6 : -6 }));
  // 3 Warm resonance at completion
  [220, 277.18, 329.63, 440, 554.37].forEach((f, i) => tone(f, now + tl.complete, Math.max(0.8, end - tl.complete + 0.6), { type: i < 2 ? 'triangle' : 'sine', vol: 0.06 - i * 0.006, attack: 0.04, send: 0.4 }));
  // 4 Sparkle tail
  const sparkleAt = tl.complete + (tl.out - tl.complete) * 0.75;
  [1760, 2217.46, 2637.02].forEach((f, i) => tone(f, now + sparkleAt + i * 0.09, 0.5, { vol: 0.025, attack: 0.005, send: 0.9 }));
  return true;
}
