import { useEffect, useRef, useState } from 'react';
import { BRAND_COLORS as C, BRAND_IMAGES, CENTERLINE_PATH, FLARE } from './geometry';
import { playStartupSound } from './startupSound';
import { platform } from '../platform/platform';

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

/** The approved intro film (user-supplied, cropped to the logo area; ≈5.2 s with its own sound). */
export const INTRO_VIDEO_URL = './media/lumio-intro.mp4';
/** Returning users ("Short") see the film from the moment the symbol is complete. */
export const INTRO_VIDEO_SHORT_START_S = 2.9;
const TRANSPARENT_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
/** If the film has not started by then (missing file, no decoder), the drawn intro is used instead. */
/** Android TV / browsers: if the film has not started by then, the drawn intro is used. */
const VIDEO_START_TIMEOUT_MS = 2500;

/**
 * The LUMIO intro. Plays the approved intro film over the loading app; if it cannot play, falls
 * back to the drawn (SVG) intro below, so start-up never depends on video support.
 * - `sound`: the film's own sound (Settings → Startup sound). If the platform refuses sound
 *   without a key press, the film plays muted rather than not at all.
 * - Any remote key skips it. The key does nothing else.
 */
export function StartupIntro(props: { mode: IntroMode; sound: boolean; lite: boolean; onDone: () => void }) {
  const [fallback, setFallback] = useState(false);
  if (fallback) return <SvgIntro {...props} />;
  // LG webOS: the TV's video pipeline is not used at start-up at all (it showed black and never
  // reported the end). The same film plays as an animated image with its sound track.
  if (platform() === 'webos') return <ImageIntro {...props} onFail={() => setFallback(true)} />;
  return <VideoIntro {...props} onFail={() => setFallback(true)} />;
}

/** The intro film as an animated image (no video decoder) plus its sound as a separate track. */
export const INTRO_IMAGE = {
  full: { image: './media/lumio-intro.webp', audio: './media/lumio-intro.m4a', seconds: 5.17 },
  short: { image: './media/lumio-intro-short.webp', audio: './media/lumio-intro-short.m4a', seconds: 2.27 },
} as const;

/** Time after the page has loaded for LG's launch screen to go away. */
const WEBOS_LAUNCH_SETTLE_MS = 700;

function ImageIntro({ mode, sound, onDone, onFail }: { mode: IntroMode; sound: boolean; onDone: () => void; onFail: () => void }) {
  const cover = useRef<HTMLDivElement | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const failRef = useRef(onFail);
  failRef.current = onFail;
  const [shown, setShown] = useState(false);
  const clip = INTRO_IMAGE[mode];

  useEffect(() => {
    let finished = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const stopAudio = () => {
      const a = audio.current;
      if (a) {
        a.pause();
        a.removeAttribute('src');
        a.load();
      }
    };
    const finish = () => {
      if (finished) return;
      finished = true;
      timers.forEach(clearTimeout);
      window.removeEventListener('keydown', skip, true);
      stopAudio();
      doneRef.current();
    };
    const skip = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      finish();
    };
    window.addEventListener('keydown', skip, true);
    // The image has loaded: start the clock, the sound and the fade-out at the end.
    let begun = false;
    const start = () => {
      if (finished || begun) return;
      begun = true;
      setShown(true);
      if (sound && audio.current) void audio.current.play().catch(() => undefined);
      timers.push(setTimeout(() => cover.current && (cover.current.style.opacity = '1'), Math.max(0, clip.seconds - 0.5) * 1000));
      timers.push(setTimeout(finish, clip.seconds * 1000 + 150));
    };
    // LG shows its own launch screen until the app has loaded: start only once the app is
    // really on screen, so the film is not half over when the launch screen goes away.
    let loaded = false;
    let visible = false;
    const maybeStart = () => loaded && visible && start();
    const whenVisible = () => {
      const ready = () => timers.push(setTimeout(() => ((visible = true), maybeStart()), WEBOS_LAUNCH_SETTLE_MS));
      if (document.readyState === 'complete') ready();
      else window.addEventListener('load', ready, { once: true });
    };
    whenVisible();
    const img = document.createElement('img');
    img.onload = () => {
      loaded = true;
      maybeStart();
    };
    img.onerror = () => {
      if (finished) return;
      finished = true;
      timers.forEach(clearTimeout);
      window.removeEventListener('keydown', skip, true);
      stopAudio();
      failRef.current();
    };
    img.src = clip.image;
    // Never longer than this, whatever happens.
    timers.push(setTimeout(finish, (clip.seconds + 8) * 1000));
    return () => {
      timers.forEach(clearTimeout);
      window.removeEventListener('keydown', skip, true);
      stopAudio();
    };
  }, [clip, sound]);

  return (
    <div className="startup-intro startup-intro--video" role="img" aria-label="LUMIO" data-testid="startup-intro" data-mode={mode} data-kind="image">
      {shown ? <img className="startup-intro__video" src={clip.image} alt="" aria-hidden="true" draggable={false} /> : null}
      <audio ref={audio} src={clip.audio} preload="auto" aria-hidden="true" />
      <div ref={cover} className="startup-intro__cover" style={{ opacity: shown ? 0 : 1 }} aria-hidden="true" />
    </div>
  );
}

const DIAG_KEY = 'lumio:intro-diagnostic';
const errorName = (e: unknown) => (e && typeof e === 'object' && 'name' in e ? String((e as { name: unknown }).name) : 'unknown');

/** Why the intro film did not play on this device (shown in Settings → About), cleared when it plays. */
function recordIntroProblem(reason: string, v: HTMLVideoElement) {
  const info = { reason, platform: platform(), mp4: v.canPlayType('video/mp4; codecs="avc1.640028, mp4a.40.2"') || 'no', at: Date.now() };
  console.warn('[LUMIO intro] film did not play:', info);
  try {
    localStorage.setItem(DIAG_KEY, JSON.stringify(info));
  } catch {
    /* storage unavailable */
  }
}
function clearIntroProblem() {
  try {
    localStorage.removeItem(DIAG_KEY);
  } catch {
    /* ignore */
  }
}
export function introProblem(): { reason: string; platform: string; mp4: string } | null {
  try {
    const raw = JSON.parse(localStorage.getItem(DIAG_KEY) ?? 'null') as unknown;
    if (raw && typeof raw === 'object' && typeof (raw as { reason?: unknown }).reason === 'string') return raw as { reason: string; platform: string; mp4: string };
  } catch {
    /* ignore */
  }
  return null;
}

function VideoIntro({ mode, sound, onDone, onFail }: { mode: IntroMode; sound: boolean; onDone: () => void; onFail: () => void }) {
  const root = useRef<HTMLDivElement | null>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  const coverRef = useRef<HTMLDivElement | null>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const failRef = useRef(onFail);
  failRef.current = onFail;

  useEffect(() => {
    const v = video.current!;
    let finished = false;
    let started = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      cleanup();
      v.pause();
      v.removeAttribute('src');
      v.load(); // releases the decoder
      doneRef.current();
    };
    const fail = (reason: string) => {
      if (finished || started) return;
      finished = true;
      cleanup();
      v.pause();
      v.removeAttribute('src');
      v.load();
      try {
        recordIntroProblem(reason, v);
      } catch {
        /* diagnostics must never block the fallback */
      }
      failRef.current();
    };
    const onError = () => fail(`error ${v.error?.code ?? '?'}${v.error?.message ? ` (${v.error.message})` : ''}`);
    const skip = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      finish();
    };
    // TV video is drawn on its own plane behind the page: the <video> element itself is never
    // faded, moved or scaled (that turns it black on LG webOS). A black cover above it fades
    // in and out instead.
    const cover = coverRef.current;
    const onTime = () => {
      const left = (v.duration || 0) - v.currentTime;
      if (cover && Number.isFinite(left) && left < 0.6) cover.style.opacity = String(Math.min(1, Math.max(0, 1 - left / 0.5)));
    };
    let safety: ReturnType<typeof setTimeout> | undefined;
    const onPlaying = () => {
      started = true;
      clearTimeout(timer);
      if (cover) cover.style.opacity = '0';
      clearIntroProblem();
      // Never wait on the "ended" event alone: some TVs do not send it.
      clearTimeout(safety);
      const remaining = Number.isFinite(v.duration) && v.duration > 0 ? v.duration - v.currentTime : 6;
      safety = setTimeout(finish, (remaining + 1.5) * 1000);
    };
    // Some TVs refuse play() until the media pipeline has data: try again (muted) once it can play.
    let retried = false;
    const onCanPlay = () => {
      if (started || finished || retried || !v.paused) return;
      retried = true;
      v.muted = true;
      v.play().catch((e: unknown) => fail(`play refused after loading: ${errorName(e)}`));
    };
    // Whatever the TV reports (or doesn't), the app appears after this long.
    const cap = setTimeout(() => (started ? finish() : fail('no end after 12 s')), 12_000);
    const timer = setTimeout(() => fail(`timeout (readyState ${v.readyState}, networkState ${v.networkState})`), VIDEO_START_TIMEOUT_MS);
    const cleanup = () => {
      clearTimeout(timer);
      clearTimeout(safety);
      clearTimeout(cap);
      window.removeEventListener('keydown', skip, true);
      v.removeEventListener('playing', onPlaying);
      v.removeEventListener('timeupdate', onTime);
      v.removeEventListener('ended', finish);
      v.removeEventListener('error', onError);
      v.removeEventListener('canplay', onCanPlay);
    };
    window.addEventListener('keydown', skip, true);
    v.addEventListener('playing', onPlaying);
    v.addEventListener('timeupdate', onTime);
    v.addEventListener('ended', finish);
    v.addEventListener('error', onError);
    v.addEventListener('canplay', onCanPlay);
    if (mode === 'short') v.currentTime = INTRO_VIDEO_SHORT_START_S;
    v.muted = !sound;
    v.play().catch(() => {
      if (finished || started) return;
      // Sound not allowed before a key press: play silently instead (or wait for canplay above).
      v.muted = true;
      v.play().catch(() => undefined);
    });
    return cleanup;
  }, [mode, sound]);

  return (
    <div className="startup-intro startup-intro--video" ref={root} role="img" aria-label="LUMIO" data-testid="startup-intro" data-mode={mode} data-kind="video">
      <video
        ref={video}
        className="startup-intro__video"
        src={INTRO_VIDEO_URL}
        // A transparent poster: Android WebView otherwise shows its own large play icon before the first frame.
        poster={TRANSPARENT_PIXEL}
        playsInline
        preload="auto"
        disablePictureInPicture
        controls={false}
        aria-hidden="true"
      />
      <div ref={coverRef} className="startup-intro__cover" aria-hidden="true" />
    </div>
  );
}

/**
 * Drawn fallback intro: a point of light travels the symbol's centre line and reveals the real
 * symbol geometry as it goes (SVG mask, no bitmap), a warm flare marks the tail tip, the
 * wordmark appears, and everything fades into the app.
 *
 * - Any remote key skips it.
 * - `lite` (low-tier devices) drops the atmosphere and sheen layers; the timing is the same.
 * - The caller decides when to show the app; `onDone` fires at the end or on skip.
 */
function SvgIntro({ mode, sound, lite, onDone }: { mode: IntroMode; sound: boolean; lite: boolean; onDone: () => void }) {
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
    <div className="startup-intro" ref={refs.root} role="img" aria-label="LUMIO" data-testid="startup-intro" data-mode={mode} data-kind="drawn">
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
            {/* The original symbol artwork, aligned to the traced geometry the light follows. */}
            <image href={BRAND_IMAGES.symbol} x="-0.5" y="-12" width="118" height="118" />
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
