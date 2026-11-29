import { useId } from 'react';

/**
 * LUMIO logo system — the luminous arc.
 * A single rising arc (light over the horizon) with a point of light at its centre.
 * Variants: `mark` (symbol only), `full` (symbol + wordmark). `animated` draws the arc in.
 */
export function LumioMark({ size = '3rem', animated = false }: { size?: string; animated?: boolean }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg className={`lumio-mark ${animated ? 'is-animated' : ''}`} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id={`arc-${id}`} x1="8" y1="0" x2="56" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="var(--lumio-blue)" />
          <stop offset="1" stopColor="var(--lumio-ice)" />
        </linearGradient>
        <radialGradient id={`halo-${id}`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="var(--lumio-ice)" stopOpacity="0.55" />
          <stop offset="1" stopColor="var(--lumio-blue)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle className="lumio-mark__halo" cx="32" cy="42" r="14" fill={`url(#halo-${id})`} />
      <path className="lumio-mark__arc" d="M10 42a22 22 0 0 1 44 0" fill="none" stroke={`url(#arc-${id})`} strokeWidth="5.5" strokeLinecap="round" pathLength={100} />
      <circle className="lumio-mark__dot" cx="32" cy="42" r="4.2" fill="var(--lumio-ice)" />
    </svg>
  );
}

export function LumioLogo({ size = '2.25rem', animated = false, showWordmark = true }: { size?: string; animated?: boolean; showWordmark?: boolean }) {
  return (
    <span className="lumio-logo" style={{ fontSize: size }} role="img" aria-label="LUMIO">
      <LumioMark size="1.6em" animated={animated} />
      {showWordmark ? <span className="lumio-logo__word" aria-hidden="true">LUMIO</span> : null}
    </span>
  );
}
