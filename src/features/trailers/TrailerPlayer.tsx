import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Spinner } from '../../components/feedback/Feedback';
import { Icon } from '../../components/icons';
import { useBackHandler } from '../../hooks/useNav';
import { useT } from '../../i18n';
import { focusManager } from '../../navigation/focusManager';
import { toast } from '../../stores/ui';
import { embedUrl, readPlayerMessage, YT_EMBED_ORIGIN } from './trailers';

/**
 * Layout size of the in-page player, scaled to cover the screen. 854×480 makes YouTube send a
 * 480p stream, which TV boxes decode without stutter (720p in a web view did not keep up).
 */
const LAYOUT = { width: 854, height: 480 };
/** Short buffering blips are not covered (no flicker); longer ones show LUMIO's loader. */
const BUFFER_COVER_MS = 900;

/**
 * Full-screen trailer from the title's own metadata (YouTube's embedded player, with sound).
 * Used where the TV's YouTube app is not available (browsers, webOS for now, Android TV without
 * YouTube); on Android TV with YouTube the trailer opens there instead.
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
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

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
    const update = () => setScale(Math.max(window.innerWidth / LAYOUT.width, window.innerHeight / LAYOUT.height) * 1.12);
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  useEffect(() => {
    let reveal: ReturnType<typeof setTimeout> | undefined;
    let stall: ReturnType<typeof setTimeout> | undefined;
    const onMessage = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const signal = readPlayerMessage(e.origin, e.data);
      if (signal === 'playing') {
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
        stall = setTimeout(() => setState((s) => (s === 'playing' ? 'buffering' : s)), BUFFER_COVER_MS);
      } else if (signal === 'ended') closeRef.current();
      else if (signal === 'error') {
        toast(t('trailer.failed'));
        closeRef.current();
      }
    };
    window.addEventListener('message', onMessage);
    const giveUp = setTimeout(() => {
      setState((s) => {
        if (s === 'loading') {
          toast(t('trailer.failed'));
          closeRef.current();
        }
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

  const post = (message: object) => frame.current?.contentWindow?.postMessage(JSON.stringify(message), YT_EMBED_ORIGIN);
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

  const src = embedUrl(ytId, { muted: false, origin: location.origin });
  if (!src) return null;
  const host = (document.querySelector('.stage') as HTMLElement | null) ?? document.body;
  return createPortal(
    <div className={`trailer-player is-${state}`} data-nav-scope="" data-testid="trailer-player" role="dialog" aria-label={`${t('details.trailer')}: ${title}`}>
      <iframe
        ref={frame}
        className="trailer-player__frame"
        src={src}
        title={`${t('details.trailer')}: ${title}`}
        width={LAYOUT.width}
        height={LAYOUT.height}
        style={{ transform: `translate(-50%, -50%) scale(${scale.toFixed(3)})` }}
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
