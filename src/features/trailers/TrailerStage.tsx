import { useEffect, useRef, useState, type RefObject } from 'react';
import { useActiveAddons } from '../../hooks/useCatalog';
import { fetchMeta } from '../../integrations/stremio/metadata/meta';
import { preferencesStore } from '../../stores/preferences';
import { perfStore } from '../../stores/performance';
import { createLogger } from '../../utils/logger';
import { platform } from '../../platform/platform';
import { coverScale, embedUrl, metaOf, readPlayerMessage, TRAILER_DELAY_MS, TRAILER_LAYOUT, TRAILER_REVEAL_MS } from './trailers';

const log = createLogger('trailers');

interface Playing {
  key: string;
  ytId: string;
  placement: 'hero' | 'ambient';
  muted: boolean;
}

/**
 * Trailer autoplay for one screen (Home). Exactly one trailer can exist at a time: this stage
 * owns a single frame slot.
 *
 *  - Focus rests on the hero or a poster for TRAILER_DELAY_MS → only then is that title's
 *    metadata fetched and, if it lists a trailer, the embedded player is created.
 *  - The trailer fades in once it is actually playing; until then the artwork stays.
 *  - Any focus change, leaving the screen, the app going to the background, an error or the
 *    end of the trailer removes the frame (which releases the player completely).
 *  - Hero trailers replace the hero artwork; card trailers play dimmed behind the page.
 *  - Only the picture is ever shown: the trailer appears after it has played steadily for a
 *    moment and hides again (artwork back) whenever the player pauses or buffers, so the
 *    player's own play / pause / loading icons never show.
 *  - Light on the device: the player is laid out at 640×360 and scaled up (YouTube then sends a
 *    light stream); trailers behind focused posters only on high-tier devices.
 *  - Setting "Off": nothing at all.
 */
export function TrailerStage({ scope }: { scope: RefObject<HTMLElement | null> }) {
  const addons = useActiveAddons();
  const mode = preferencesStore.use((s) => s.appearance.trailers);
  const reduceMotion = preferencesStore.use((s) => s.appearance.reduceMotion);
  const ambientAllowed = perfStore.use((s) => s.tier === 'high');
  const [playing, setPlaying] = useState<Playing | null>(null);
  const [visible, setVisible] = useState(false);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const addonsRef = useRef(addons);
  addonsRef.current = addons;

  // LG webOS apps run from the TV's file system, which YouTube's embedded player refuses
  // (no web address to identify the app): no automatic trailers there; the title page's
  // Trailer button opens the TV's YouTube app instead.
  const enabled = mode !== 'off' && !reduceMotion && platform() !== 'webos';

  useEffect(() => {
    const root = scope.current;
    if (!root || !enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let abort: AbortController | null = null;

    const stop = () => {
      clearTimeout(timer);
      abort?.abort();
      abort = null;
      setVisible(false);
      setPlaying(null);
    };
    const schedule = (target: Element | null) => {
      stop();
      const meta = metaOf(target);
      if (!meta || (!ambientAllowed && meta.placement !== 'hero')) return;
      timer = setTimeout(async () => {
        abort = new AbortController();
        const signal = abort.signal;
        try {
          const detail = await fetchMeta(addonsRef.current, meta.type, meta.id, { signal });
          const ytId = detail.trailerYtIds[0];
          if (!ytId || signal.aborted || document.activeElement !== target) return;
          setPlaying({ key: `${meta.id}:${Date.now()}`, ytId, placement: meta.placement, muted: preferencesStore.getState().appearance.trailers === 'muted' });
        } catch {
          /* no trailer: the artwork simply stays */
        }
      }, TRAILER_DELAY_MS);
    };
    const onFocus = (e: FocusEvent) => schedule(e.target as Element);
    const onHide = () => document.hidden && stop();
    root.addEventListener('focusin', onFocus);
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', stop);
    if (root.contains(document.activeElement)) schedule(document.activeElement);
    return () => {
      root.removeEventListener('focusin', onFocus);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', stop);
      stop();
    };
  }, [scope, enabled, ambientAllowed]);

  // Messages from the embedded player: show the picture only while it really plays.
  useEffect(() => {
    if (!playing) return;
    let reveal: ReturnType<typeof setTimeout> | undefined;
    const onMessage = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const signal = readPlayerMessage(e.origin, e.data);
      if (signal === 'playing') {
        clearTimeout(reveal);
        reveal = setTimeout(() => setVisible(true), TRAILER_REVEAL_MS);
      } else if (signal === 'paused' || signal === 'buffering') {
        clearTimeout(reveal);
        setVisible(false);
      } else if (signal === 'ended' || signal === 'error') {
        if (signal === 'error') log.info('trailer could not play');
        clearTimeout(reveal);
        setVisible(false);
        setPlaying(null);
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      clearTimeout(reveal);
    };
  }, [playing]);

  // Size the small player so it covers its area (hero or screen).
  const stage = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    if (!playing || !stage.current) return;
    const el = stage.current;
    const update = () => setScale(coverScale(el.getBoundingClientRect()));
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [playing]);

  useEffect(() => {
    document.documentElement.dataset.trailer = visible && playing ? playing.placement : '';
    return () => {
      document.documentElement.dataset.trailer = '';
    };
  }, [visible, playing]);

  if (!enabled || !playing) return null;
  const src = embedUrl(playing.ytId, { muted: playing.muted, origin: location.origin });
  if (!src) return null;
  const listen = () => {
    // Ask the player to report its state (the documented embed message protocol). The player
    // may not be ready on the first message, so ask a few times; it answers once it is.
    let n = 0;
    const ask = () => frame.current?.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 'lumio' }), 'https://www.youtube-nocookie.com');
    ask();
    const timer = setInterval(() => (++n > 10 || !frame.current ? clearInterval(timer) : ask()), 500);
  };
  return (
    <div ref={stage} className={`trailer-stage trailer-stage--${playing.placement} ${visible ? 'is-visible' : ''}`} aria-hidden="true" data-testid="trailer-stage">
      <iframe
        width={TRAILER_LAYOUT.width}
        height={TRAILER_LAYOUT.height}
        style={{ transform: `translate(-50%, -50%) scale(${scale.toFixed(3)})` }}
        key={playing.key}
        ref={frame}
        className="trailer-stage__frame"
        src={src}
        title="Trailer"
        tabIndex={-1}
        inert
        sandbox="allow-scripts allow-same-origin allow-presentation"
        allow="autoplay; encrypted-media"
        referrerPolicy="strict-origin-when-cross-origin"
        onLoad={listen}
      />
      <div className="trailer-stage__shade" />
    </div>
  );
}
