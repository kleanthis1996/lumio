import type { ReactNode, Ref } from 'react';
import { userMessage } from '../../integrations/stremio/client/errors';
import { ErrorState, SkeletonRow } from '../feedback/Feedback';
import { useT } from '../../i18n';
import { experienceStore, selectIsAdvanced } from '../../stores/experience';
import { friendlyMessage } from '../../integrations/stremio/client/errors';

export interface RowProps {
  rowId: string;
  title: string;
  subtitle?: ReactNode;
  shape?: 'poster' | 'landscape';
  status: 'loading' | 'success' | 'error' | 'empty';
  error?: unknown;
  onRetry?: () => void;
  children?: ReactNode;
  trailing?: ReactNode;
  /** Lets callers observe the section (deferred loading). */
  sectionRef?: Ref<HTMLElement>;
}

/**
 * Horizontal carousel section. The track is the D-pad row (data-nav-row) and the x-scroll
 * container; the section is the vertical scroll anchor.
 */
export function Row({ rowId, title, subtitle, shape = 'poster', status, error, onRetry, children, trailing, sectionRef }: RowProps) {
  const { t } = useT();
  const advanced = experienceStore.use(selectIsAdvanced);
  if (status === 'empty') return null;
  return (
    <section ref={sectionRef} className={`row row--${shape}`} data-nav-row-section="" aria-label={title}>
      <header className="row__header">
        <h2 className="row__title">{title}</h2>
        {subtitle ? <span className="row__subtitle">{subtitle}</span> : null}
        {trailing}
      </header>
      {status === 'loading' ? <SkeletonRow shape={shape} count={shape === 'landscape' ? 4 : 7} /> : null}
      {status === 'error' ? <ErrorState compact title={t('row.loadFailed', { title })} message={advanced ? userMessage(error) : friendlyMessage(error)} onRetry={onRetry} /> : null}
      {status === 'success' ? (
        <div className="row__track" data-nav-row={rowId} data-nav-scroll="x">
          {children}
        </div>
      ) : null}
    </section>
  );
}
