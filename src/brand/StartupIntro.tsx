import { useEffect, useRef } from 'react';
import { BRAND_COLORS as C, CENTERLINE_PATH, FLARE, SHEEN_PATH, SYMBOL_PATH } from './geometry';
import { playStartupSound } from './startupSound';

export type IntroMode = 'full' | 'short';

/** First launch: full intro; later: the user's setting; reduced motion: none. */
export function chooseIntro(o: { reduceMotion: boolean; firstLaunch: boolean; setting: 'full' | 'short' | 'off' }): IntroMode | null {
  if (o.reduceMotion) return null;
  if (o.firstLaunch) return 'full';
  return o.setting === 'off' ? null : o.setting;
}

/** Timeline in seconds. */
export const INTRO_TIMELINE = {
  full: { emerge: 0.6, complete: 2.3, out: 2.9, end: 3.6, wordmark: true },
  short: { emerge: 0.05, complete: 0.7, out: 0.8, end: 1.2, wordmark: false },
} as const;

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

/**
 * The LUMIO intro: a point of light travels the symbol's centre line and reveals the real
 * symbol geometry as it goes (SVG mask, no bitmap), a warm flare marks the tail tip, the
 * wordmark appears, and everything fades into the app.
 *
 * - Any remote key skips it.
 * - `lite` (low-tier devices) drops the atmosphere and sheen layers; the timing is the same.
 * - The caller decides when to show the app; `onDone` fires at the end or on skip.
 */
export function StartupIntro({ mode, sound, lite, onDone }: { mode: IntroMode; sound: boolean; lite: boolean; onDone: () => void }) {
  const refs = {
    root: useRef<HTMLDivElement | null>(null),
    atmos: useRef<SVGRectElement | null>(null),
    reveal: useRef<SVGPathElement | null>(null),
    trail: useRef<SVGPathElement | null>(null),
    head: useRef<SVGCircleElement | null>(null),
    flare: useRef<SVGCircleElement | null>(null),
    mark: useRef<SVGGElement | null>(null),
    word: useRef<SVGTextElement | null>(null),
  };
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    const T = INTRO_TIMELINE[mode];
    const reveal = refs.reveal.current!;
    const len = reveal.getTotalLength?.() || 140;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', skip, true);
      doneRef.current();
    };
    const skip = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      finish();
    };
    window.addEventListener('keydown', skip, true);
    if (sound) void playStartupSound({ emerge: T.emerge, complete: T.complete, out: T.out });

    for (const p of [reveal, refs.trail.current!]) {
      p.style.strokeDasharray = `${len} ${len}`;
      p.style.strokeDashoffset = String(len);
    }
    const frame = (t: number) => {
      const atmos = refs.atmos.current;
      if (atmos) atmos.style.opacity = String(0.9 * clamp(t / Math.max(0.15, T.emerge)) * (1 - clamp((t - T.out) / 0.6)));
      const p = ease(clamp((t - T.emerge) / (T.complete - T.emerge)));
      const at = reveal.getPointAtLength ? reveal.getPointAtLength(p * len) : { x: 0, y: 0 };
      const head = refs.head.current!;
      head.setAttribute('transform', `translate(${at.x} ${at.y})`);
      head.style.opacity = String(t < T.emerge ? clamp(t / 0.5) * 0.8 : 1 - clamp((t - T.complete) / 0.25));
      reveal.style.strokeDashoffset = String(len * (1 - p));
      const trail = refs.trail.current!;
      trail.style.strokeDashoffset = String(len * (1 - p));
      trail.style.opacity = String(0.45 * clamp((t - T.emerge) / 0.3) * (1 - clamp((t - T.complete) / 0.3)));
      const f = clamp((t - T.complete) / 0.25);
      const flare = refs.flare.current!;
      flare.style.opacity = String(f * (1 - clamp((t - T.complete - 0.35) / 0.5)) + 0.0);
      flare.setAttribute('r', String(FLARE.r + 10 * f));
      const o = clamp((t - T.out) / (T.end - T.out));
      refs.mark.current!.style.opacity = String(1 - o);
      const word = refs.word.current;
      if (word) word.style.opacity = String(T.wordmark ? clamp((t - T.complete - 0.1) / 0.5) * (1 - o) : 0);
      refs.root.current!.style.opacity = String(1 - clamp((t - T.out - 0.15) / (T.end - T.out)));
    };
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = (now - t0) / 1000;
      frame(t);
      if (t >= T.end) finish();
      else raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', skip, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, sound]);

  return (
    <div className="startup-intro" ref={refs.root} role="img" aria-label="LUMIO" data-testid="startup-intro" data-mode={mode}>
      <svg viewBox="0 0 640 360" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <defs>
          <radialGradient id="intro-atmos" cx="320" cy="170" r="260" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#3a2a8f" stopOpacity="0.55" />
            <stop offset="0.45" stopColor="#1a1650" stopOpacity="0.25" />
            <stop offset="1" stopColor="#020206" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="intro-head" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="scale(14)">
            <stop offset="0" stopColor="#fff" />
            <stop offset="0.25" stopColor="#ffd9a8" stopOpacity="0.9" />
            <stop offset="0.6" stopColor="#a77bff" stopOpacity="0.35" />
            <stop offset="1" stopColor={C.electric} stopOpacity="0" />
          </radialGradient>
          <linearGradient id="intro-body" x1="20" y1="8" x2="94" y2="92" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor={C.violetLight} />
            <stop offset="0.5" stopColor={C.electric} />
            <stop offset="1" stopColor={C.violetDeep} />
          </linearGradient>
          <linearGradient id="intro-sheen" x1="47" y1="6" x2="94" y2="85" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#fff" stopOpacity="0.55" />
            <stop offset="0.6" stopColor="#d9c8ff" stopOpacity="0.25" />
            <stop offset="1" stopColor="#fff" stopOpacity="0.7" />
          </linearGradient>
          <radialGradient id="intro-flare" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform={`translate(${FLARE.x} ${FLARE.y}) scale(${FLARE.r})`}>
            <stop offset="0" stopColor={C.warmCore} />
            <stop offset="0.25" stopColor="#ffc98a" stopOpacity="0.9" />
            <stop offset="1" stopColor="#ff8a3d" stopOpacity="0" />
          </radialGradient>
          <mask id="intro-reveal" maskUnits="userSpaceOnUse">
            <path ref={refs.reveal} d={CENTERLINE_PATH} fill="none" stroke="#fff" strokeWidth="32" strokeLinecap="round" />
          </mask>
        </defs>
        <rect width="640" height="360" fill="#020206" />
        {lite ? null : <rect ref={refs.atmos} width="640" height="360" fill="url(#intro-atmos)" style={{ opacity: 0 }} />}
        <g ref={refs.mark} transform="translate(268 74) scale(1.04)">
          <g mask="url(#intro-reveal)">
            <path d={SYMBOL_PATH} fill="url(#intro-body)" />
            {lite ? null : <path d={SHEEN_PATH} fill="url(#intro-sheen)" />}
          </g>
          <path ref={refs.trail} d={CENTERLINE_PATH} fill="none" stroke="#e9dcff" strokeWidth="1.6" strokeLinecap="round" style={{ opacity: 0 }} />
          <circle ref={refs.flare} cx={FLARE.x} cy={FLARE.y} r={FLARE.r} fill="url(#intro-flare)" style={{ opacity: 0 }} />
          <circle ref={refs.head} r="14" fill="url(#intro-head)" style={{ opacity: 0 }} />
        </g>
        <text ref={refs.word} x="320" y="262" textAnchor="middle" fill="#f4f5fb" fontSize="26" fontWeight="300" letterSpacing="11" style={{ opacity: 0, fontFamily: 'var(--font-family)' }}>
          LUMIO
        </text>
      </svg>
    </div>
  );
}
