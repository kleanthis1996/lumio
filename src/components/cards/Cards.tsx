import { useEffect, useRef, useState } from 'react';
import { sizedImageUrl, type ArtKind } from '../../performance/images';
import { useArtWidth } from '../../stores/performance';
import type { MetaPreview } from '../../integrations/stremio/types';
import { ProgressBar } from '../feedback/Feedback';
import { Icon } from '../icons';
import { useT } from '../../i18n';

/**
 * Artwork sized for its real on-screen width (within the device's budget). The first cards of a
 * row load eagerly with high priority; the rest load lazily as they approach the screen.
 */
export function Artwork({ src, alt, shape, eager = false }: { src?: string; alt: string; shape: 'poster' | 'landscape'; eager?: boolean }) {
  const [failed, setFailed] = useState(false);
  const width = useArtWidth(shape as ArtKind);
  const url = sizedImageUrl(src, width, shape);
  if (!src || failed) {
    return (
      <span className={`artwork artwork--${shape} artwork--fallback`} aria-hidden="true">
        <span className="artwork__fallback-title">{alt}</span>
      </span>
    );
  }
  return (
    <span className={`artwork artwork--${shape}`}>
      <img
        src={url}
        alt=""
        loading={eager ? 'eager' : 'lazy'}
        fetchPriority={eager ? 'high' : 'low'}
        decoding="async"
        referrerPolicy="no-referrer"
        draggable={false}
        onLoad={(e: { currentTarget: HTMLImageElement }) => e.currentTarget.classList.add('is-loaded')}
        onError={() => setFailed(true)}
      />
    </span>
  );
}

export interface PosterCardProps {
  meta: Pick<MetaPreview, 'id' | 'type' | 'name' | 'poster' | 'year' | 'releaseInfo' | 'imdbRating'>;
  navId: string;
  onSelect: () => void;
  progress?: number;
  saved?: boolean;
  removable?: boolean;
  autoFocus?: boolean;
  eager?: boolean;
  onFocus?: () => void;
}

export function PosterCard({ meta, navId, onSelect, progress, saved, removable, autoFocus, eager, onFocus }: PosterCardProps) {
  const { t } = useT();
  const year = meta.year ?? meta.releaseInfo;
  return (
    <button
      type="button"
      className={`card card--poster ${removable ? 'is-removable' : ''}`}
      onClick={onSelect}
      onFocus={onFocus}
      data-nav=""
      data-nav-id={navId}
      data-nav-autofocus={autoFocus ? '' : undefined}
      data-meta-type={meta.type}
      data-meta-id={meta.id}
      aria-label={`${meta.name}${year ? `, ${year}` : ''}${saved ? `, ${t('card.inList')}` : ''}${removable ? ` — ${t('card.removeHint')}` : ''}`}
    >
      <span className="card__media">
        <Artwork src={meta.poster} alt={meta.name} shape="poster" eager={eager} />
        {saved ? (
          <span className="card__badge" aria-hidden="true">
            <Icon name="check" size="1em" />
          </span>
        ) : null}
        {removable ? (
          <span className="card__remove" aria-hidden="true">
            <Icon name="trash" size="1.75rem" />
            {t('common.remove')}
          </span>
        ) : null}
        {progress !== undefined && progress > 0 ? <ProgressBar value={progress} className="card__progress" /> : null}
      </span>
      <span className="card__caption">
        <span className="card__title">{meta.name}</span>
        <span className="card__meta">
          {year ? <span>{year}</span> : null}
          {meta.imdbRating ? (
            <span className="card__rating">
              <Icon name="star" size="0.9em" /> {meta.imdbRating.toFixed(1)}
            </span>
          ) : null}
        </span>
      </span>
    </button>
  );
}

export interface LandscapeCardProps {
  navId: string;
  title: string;
  subtitle?: string;
  image?: string;
  progress?: number;
  onSelect: () => void;
  season?: number;
  episode?: number;
  removable?: boolean;
  /** Long press of OK opens a context menu (the short press still runs onSelect). */
  onLongPress?: () => void;
}

/** Long press of OK (or right-click / long touch) on a card → `handler`. */
export function useLongPress(handler?: () => void) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const latest = useRef(handler);
  latest.current = handler;
  const enabled = !!handler;
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const fire = (e: Event) => {
      e.preventDefault();
      latest.current?.();
    };
    el.addEventListener('lumio-longpress', fire);
    el.addEventListener('contextmenu', fire);
    return () => {
      el.removeEventListener('lumio-longpress', fire);
      el.removeEventListener('contextmenu', fire);
    };
  }, [enabled]);
  return ref;
}

export function LandscapeCard({ navId, title, subtitle, image, progress, onSelect, season, episode, removable, onLongPress }: LandscapeCardProps) {
  const { t } = useT();
  const ep = season != null && episode != null ? t('episode.short', { season, episode }) : '';
  const ref = useLongPress(onLongPress);
  return (
    <button
      ref={ref}
      type="button"
      className={`card card--landscape ${removable ? 'is-removable' : ''}`}
      onClick={onSelect}
      data-nav=""
      data-nav-id={navId}
      data-long-press={onLongPress ? '' : undefined}
      aria-label={`${title}${ep ? ` ${ep}` : ''}, ${removable ? t('common.remove') : t('card.resume')}`}
    >
      <span className="card__media">
        <Artwork src={image} alt={title} shape="landscape" />
        <span className="card__scrim" />
        <span className="card__play" aria-hidden="true">
          <Icon name={removable ? 'trash' : 'play'} size="1.6rem" />
        </span>
        <span className="card__overlay-text">
          <span className="card__title">{title}</span>
          {ep || subtitle ? <span className="card__meta">{[ep, subtitle].filter(Boolean).join(' · ')}</span> : null}
        </span>
        {progress !== undefined ? <ProgressBar value={progress} className="card__progress" /> : null}
      </span>
    </button>
  );
}
