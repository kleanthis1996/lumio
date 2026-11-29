import { BRAND_IMAGES, SYMBOL_PATH } from './geometry';

export type MarkVariant = 'color' | 'white' | 'mono';

/**
 * LUMIO symbol.
 *  - `color`: the original artwork (glass L, violet → electric blue, warm flare), a transparent
 *    PNG that sits on any dark surface.
 *  - `white` / `mono`: the same symbol traced as a vector, in white or currentColor.
 * `animated` reveals the colour symbol with a sweep of light (CSS mask; static with reduced motion).
 */
export function LumioMark({ size = '3rem', animated = false, variant = 'color' }: { size?: string; animated?: boolean; variant?: MarkVariant }) {
  if (variant === 'color') {
    return <img className={`lumio-mark lumio-mark--color ${animated ? 'is-animated' : ''}`} src={BRAND_IMAGES.symbol} width={256} height={256} style={{ width: size, height: size }} alt="" aria-hidden="true" decoding="async" draggable={false} />;
  }
  return (
    <svg className={`lumio-mark lumio-mark--${variant}`} width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <path d={SYMBOL_PATH} fill={variant === 'white' ? '#fff' : 'currentColor'} />
    </svg>
  );
}

/** Symbol + the original "LUMIO" wordmark. */
export function LumioLogo({ size = '2.25rem', animated = false, showWordmark = true, variant = 'color' }: { size?: string; animated?: boolean; showWordmark?: boolean; variant?: MarkVariant }) {
  return (
    <span className="lumio-logo" style={{ fontSize: size }} role="img" aria-label="LUMIO">
      <LumioMark size="1.9em" animated={animated} variant={variant} />
      {showWordmark ? <LumioWordmark height="0.62em" /> : null}
    </span>
  );
}

/** The original wordmark (white, transparent PNG). */
export function LumioWordmark({ height = '1em' }: { height?: string }) {
  return <img className="lumio-wordmark" src={BRAND_IMAGES.wordmark} alt="" aria-hidden="true" style={{ height, width: 'auto' }} decoding="async" draggable={false} />;
}
