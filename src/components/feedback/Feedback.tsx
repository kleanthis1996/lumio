import type { ReactNode } from 'react';
import { Button } from '../buttons/Button';
import { Icon, type IconName } from '../icons';
import { uiStore } from '../../stores/ui';
import { useT } from '../../i18n';

export function Spinner({ label }: { label?: string }) {
  const { t } = useT();
  return (
    <span className="spinner" role="status" aria-label={label ?? t('common.loading')}>
      <span className="spinner__arc" />
    </span>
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
