import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Spinner } from '../../components/feedback/Feedback';
import { Icon } from '../../components/icons';
import { useBackHandler } from '../../hooks/useNav';
import { useT } from '../../i18n';
import { focusManager } from '../../navigation/focusManager';
import { toast } from '../../stores/ui';
import { platform } from '../../platform/platform';
import { perfStore } from '../../stores/performance';
import { embedUrl, needsTrailerPage, nextTrailerSize, openTrailerExternally, readPlayerMessage, TRAILER_PAGE_ORIGIN, TRAILER_SIZES, trailerPageUrl, trailerStartSize, YT_EMBED_ORIGIN } from './trailers';
/** Short buffering blips are not covered (no flicker); longer ones show LUMIO's loader. */
const BUFFER_COVER_MS = 900;

/**
 * Full-screen trailer inside LUMIO, from the title's own metadata (YouTube's embedded player,
 * with sound), on every platform. For smooth playback:
 *  - the player is laid out at a size the device decodes easily (YouTube picks its stream by
 *    size: 720p on LG TVs, 480p on lighter Android boxes) and scaled to fill the screen;
 *  - if it stops to load twice within 30 s, it steps down a size, without restarting;
 *  - everything behind it is hidden and its animations paused, so the TV only draws the video.
 * Only if it can't play here at all does the TV's YouTube app take over (where there is one).
 * Only the picture is shown: while the player loads, buffers or is paused, LUMIO's own cover,
 * loader or "Paused" sign hides YouTube's icons. OK pauses / resumes, Back closes, and it
 * closes by itself at the end. The frame is removed on close, which releases the player.
 */
export function TrailerPlayer({ ytId, title, onClose }: { ytId: string; title: string; onClose: () => void }) {
  const { t } = useT();
  const frame = useRef<HTMLIFrameElement | null>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [state, setState] = useState<'loading' | 'playing' | 'paused' | 'buffering'>('loading');
  const [hint, setHint] = useState(true);
  const [scale, setScale] = useState(1);
  const [size, setSize] = useState(() => trailerStartSize(perfStore.getState().tier, platform()));
  const layout = TRAILER_SIZES[size];
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // Nothing else is drawn or animated while the trailer plays.
  useEffect(() => {
    document.documentElement.classList.add('is-trailer-open');
    return () => document.documentElement.classList.remove('is-trailer-open');
  }, []);

  // Can't play here (blocked, removed, no connection to YouTube): the TV's YouTube app, if any.
  const fallBack = useRef(false);
  const failed = () => {
    if (fallBack.current) return;
    fallBack.current = true;
    void openTrailerExternally(ytId).then((opened) => {
      if (!opened) toast(t('trailer.failed'));
      closeRef.current();
    });
  };
  const failedRef = useRef(failed);
  failedRef.current = failed;

  useBackHandler(() => {
    onClose();
    return true;
  });

  // Focus stays on one invisible control inside the overlay; it returns to the opener on close.
  useEffect(() => {
    opener.current = document.activeElement as HTMLElement | null;
    const raf = requestAnimationFrame(() => button.current?.focus());
    return () => {
      cancelAnimationFrame(raf);
      const el = opener.current;
      requestAnimationFrame(() => (el?.isConnected ? focusManager.focus(el) : focusManager.ensureFocus()));
    };
  }, []);

  useEffect(() => {
    const update = () => setScale(Math.max(window.innerWidth / layout.width, window.innerHeight / layout.height) * 1.12);
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [layout]);

  useEffect(() => {
    let reveal: ReturnType<typeof setTimeout> | undefined;
    let stall: ReturnType<typeof setTimeout> | undefined;
    let started = false;
    const stalls: number[] = [];
    const onMessage = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const signal = readPlayerMessage(e.origin, e.data);
      if (signal === 'playing') {
        started = true;
        clearTimeout(reveal);
        clearTimeout(stall);
        // Let the player's own start-up icon pass before showing the picture.
        reveal = setTimeout(() => setState('playing'), 700);
      } else if (signal === 'paused') {
        clearTimeout(reveal);
        clearTimeout(stall);
        setState('paused');
      } else if (signal === 'buffering') {
        clearTimeout(reveal);
        clearTimeout(stall);
        if (started) {
          // Stopping to load again and again: a lighter stream (the frame is resized, not reloaded).
          const now = Date.now();
          stalls.push(now);
          const next = nextTrailerSize(sizeRef.current, stalls, now);
          if (next !== sizeRef.current) {
            stalls.length = 0;
            setSize(next);
          }
        }
        stall = setTimeout(() => setState((s) => (s === 'playing' ? 'buffering' : s)), BUFFER_COVER_MS);
      } else if (signal === 'ended') closeRef.current();
      else if (signal === 'error') failedRef.current();
    };
    window.addEventListener('message', onMessage);
    const giveUp = setTimeout(() => {
      setState((s) => {
        if (s === 'loading') setTimeout(() => failedRef.current(), 0);
        return s;
      });
    }, 15000);
    return () => {
      window.removeEventListener('message', onMessage);
      clearTimeout(reveal);
      clearTimeout(stall);
      clearTimeout(giveUp);
    };
  }, [t]);

  useEffect(() => {
    const id = setTimeout(() => setHint(false), 4000);
    return () => clearTimeout(id);
  }, [state]);

  // From local files (LG webOS) the trailer goes through LUMIO's trailer page, which YouTube accepts.
  const viaPage = needsTrailerPage();
  const post = (message: object) => frame.current?.contentWindow?.postMessage(JSON.stringify(message), viaPage ? TRAILER_PAGE_ORIGIN : YT_EMBED_ORIGIN);
  const listen = () => {
    let n = 0;
    const ask = () => post({ event: 'listening', id: 'lumio-trailer' });
    ask();
    const timer = setInterval(() => (++n > 10 || !frame.current ? clearInterval(timer) : ask()), 500);
  };
  const toggle = () => {
    setHint(true);
    if (state === 'paused') post({ event: 'command', func: 'playVideo', args: [] });
    else if (state === 'playing') post({ event: 'command', func: 'pauseVideo', args: [] });
  };

  const src = viaPage ? trailerPageUrl(ytId, { muted: false }) : embedUrl(ytId, { muted: false, origin: location.origin });
  if (!src) return null;
  const host = (document.querySelector('.stage') as HTMLElement | null) ?? document.body;
  return createPortal(
    <div className={`trailer-player is-${state}`} data-nav-scope="" data-testid="trailer-player" role="dialog" aria-label={`${t('details.trailer')}: ${title}`}>
      <iframe
        ref={frame}
        className="trailer-player__frame"
        src={src}
        title={`${t('details.trailer')}: ${title}`}
        width={layout.width}
        height={layout.height}
        style={{ width: layout.width, height: layout.height, transform: `translate(-50%, -50%) scale(${scale.toFixed(3)})` }}
        tabIndex={-1}
        inert
        sandbox="allow-scripts allow-same-origin allow-presentation"
        allow="autoplay; encrypted-media"
        referrerPolicy="strict-origin-when-cross-origin"
        onLoad={listen}
      />
      <div className="trailer-player__cover" aria-hidden="true">
        {state === 'loading' || state === 'buffering' ? <Spinner kind="ring" size="5rem" label={t('common.loading')} /> : null}
        {state === 'paused' ? (
          <span className="trailer-player__paused">
            <Icon name="pause" size="2.5rem" /> {t('trailer.paused')}
          </span>
        ) : null}
      </div>
      <div className={`trailer-player__bar ${hint || state !== 'playing' ? 'is-shown' : ''}`}>
        <span className="trailer-player__title">
          {t('details.trailer')} · {title}
        </span>
        <span className="trailer-player__hint">{t('trailer.hint')}</span>
      </div>
      <button ref={button} type="button" className="trailer-player__control" data-nav="" data-nav-id="trailer:toggle" aria-label={state === 'paused' ? t('action.play') : t('player.pause')} onClick={toggle} />
    </div>,
    host,
  );
}
