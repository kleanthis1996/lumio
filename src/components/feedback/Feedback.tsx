import type { ReactNode } from 'react';
import { Button } from '../buttons/Button';
import { Icon, type IconName } from '../icons';
import { uiStore } from '../../stores/ui';
import { useT } from '../../i18n';
import { CENTERLINE_PATH } from '../../brand/geometry';

/**
 * LUMIO loading indicators — one family, different weights (see docs/BRAND.md):
 *  - `draw` (default): the symbol's centre line drawing itself in a loop — pages, lists, requests.
 *  - `ring`: the light ring — playback preparing and buffering.
 * Both are a single animated stroke (cheap on every tier); with reduced motion they hold still.
 */
export function Spinner({ label, kind = 'draw', size }: { label?: string; kind?: 'draw' | 'ring'; size?: string }) {
  const { t } = useT();
  const style = size ? { width: size, height: size } : undefined;
  return (
    <span className={`spinner spinner--${kind}`} role="status" aria-label={label ?? t('common.loading')} style={style}>
      {kind === 'ring' ? (
        <svg viewBox="0 0 56 56" aria-hidden="true">
          <defs>
            <linearGradient id="lumio-ring-grad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#4c5bff" />
              <stop offset="0.6" stopColor="#9b5cff" />
              <stop offset="1" stopColor="#ffb46b" />
            </linearGradient>
          </defs>
          <circle className="spinner__track" cx="28" cy="28" r="22" />
          <circle className="spinner__ring" cx="28" cy="28" r="22" pathLength={100} />
        </svg>
      ) : (
        <svg viewBox="0 0 106 106" aria-hidden="true">
          <defs>
            <linearGradient id="lumio-draw-grad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#9b5cff" />
              <stop offset="0.7" stopColor="#4c5bff" />
              <stop offset="1" stopColor="#ffb46b" />
            </linearGradient>
          </defs>
          <path className="spinner__draw" d={CENTERLINE_PATH} pathLength={100} />
        </svg>
      )}
    </span>
  );
}

/** Centred page-level loader (lazy screens, first data of a page). */
export function PageLoader({ label }: { label?: string }) {
  return (
    <div className="page-loader" aria-busy="true">
      <Spinner label={label} size="4.5rem" />
    </div>
  );
}

export function SkeletonRow({ count = 6, shape = 'poster' }: { count?: number; shape?: 'poster' | 'landscape' }) {
  return (
    <div className="row__track row__track--static" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className={`skeleton skeleton--${shape}`} style={{ animationDelay: `${i * 80}ms` }} />
      ))}
    </div>
  );
}

export function SkeletonGrid({ count = 12 }: { count?: number }) {
  return (
    <div className="poster-grid" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="skeleton skeleton--poster" style={{ animationDelay: `${(i % 6) * 80}ms` }} />
      ))}
    </div>
  );
}

export function EmptyState({ icon = 'sparkle', title, message, action }: { icon?: IconName; title: string; message?: ReactNode; action?: ReactNode }) {
  return (
    <div className="state">
      <span className="state__icon">
        <Icon name={icon} size="2.5rem" />
      </span>
      <h3 className="state__title">{title}</h3>
      {message ? <p className="state__message">{message}</p> : null}
      {action ? <div className="state__action">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ title, message, onRetry, compact }: { title?: string; message?: string; onRetry?: () => void; compact?: boolean }) {
  const { t } = useT();
  return (
    <div className={`state state--error ${compact ? 'state--compact' : ''}`} role="alert">
      <span className="state__icon">
        <Icon name="alert" size={compact ? '1.75rem' : '2.5rem'} />
      </span>
      <div>
        <h3 className="state__title">{title ?? t('error.generic')}</h3>
        {message ? <p className="state__message">{message}</p> : null}
      </div>
      {onRetry ? (
        <div className="state__action">
          <Button icon="refresh" onClick={onRetry}>
            {t('common.tryAgain')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function DemoBadge({ label }: { label?: string }) {
  const { t } = useT();
  return (
    <span className="demo-badge" aria-label={t('demo.badgeHint')}>
      <span className="demo-badge__dot" />
      {label ?? t('demo.badge')}
    </span>
  );
}

export function Toasts() {
  const toasts = uiStore.use((s) => s.toasts);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast--${t.tone}`}>
          <Icon name={t.tone === 'error' ? 'alert' : t.tone === 'success' ? 'check' : 'info'} />
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  );
}

export function ProgressBar({ value, className }: { value: number; className?: string }) {
  return (
    <span className={`progress ${className ?? ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}>
      <span className="progress__fill" style={{ width: `${Math.max(2, Math.min(100, value * 100))}%` }} />
    </span>
  );
}
