import { useId } from 'react';
import { BRAND_COLORS as C, CENTERLINE_PATH, FLARE, SHEEN_PATH, SYMBOL_PATH } from './geometry';

export type MarkVariant = 'color' | 'white' | 'mono';

/**
 * LUMIO symbol. `color` = violet→electric gradient with sheen and warm flare;
 * `white` / `mono` = the flat shape in one colour (white, or currentColor).
 * `animated` reveals the symbol along its centre line (CSS, one mask stroke).
 */
export function LumioMark({ size = '3rem', animated = false, variant = 'color' }: { size?: string; animated?: boolean; variant?: MarkVariant }) {
  const id = useId().replace(/:/g, '');
  const fill = variant === 'white' ? '#fff' : variant === 'mono' ? 'currentColor' : `url(#body-${id})`;
  return (
    <svg className={`lumio-mark lumio-mark--${variant} ${animated ? 'is-animated' : ''}`} width={size} height={size} viewBox="0 0 106 106" aria-hidden="true">
      <defs>
        {variant === 'color' ? (
          <>
            <linearGradient id={`body-${id}`} x1="20" y1="8" x2="94" y2="92" gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor={C.violetLight} />
              <stop offset="0.5" stopColor={C.electric} />
              <stop offset="1" stopColor={C.violetDeep} />
            </linearGradient>
            <linearGradient id={`sheen-${id}`} x1="47" y1="6" x2="94" y2="85" gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="#fff" stopOpacity="0.55" />
              <stop offset="0.6" stopColor="#d9c8ff" stopOpacity="0.25" />
              <stop offset="1" stopColor="#fff" stopOpacity="0.7" />
            </linearGradient>
            <radialGradient id={`flare-${id}`} cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform={`translate(${FLARE.x} ${FLARE.y}) scale(${FLARE.r})`}>
              <stop offset="0" stopColor={C.warmCore} />
              <stop offset="0.25" stopColor="#ffc98a" stopOpacity="0.9" />
              <stop offset="1" stopColor="#ff8a3d" stopOpacity="0" />
            </radialGradient>
          </>
        ) : null}
        {animated ? (
          <mask id={`reveal-${id}`} maskUnits="userSpaceOnUse">
            <path className="lumio-mark__reveal" d={CENTERLINE_PATH} pathLength={100} fill="none" stroke="#fff" strokeWidth="32" strokeLinecap="round" />
          </mask>
        ) : null}
      </defs>
      <g mask={animated ? `url(#reveal-${id})` : undefined}>
        <path d={SYMBOL_PATH} fill={fill} />
        {variant === 'color' ? <path d={SHEEN_PATH} fill={`url(#sheen-${id})`} /> : null}
      </g>
      {variant === 'color' ? <circle className="lumio-mark__flare" cx={FLARE.x} cy={FLARE.y} r={FLARE.r} fill={`url(#flare-${id})`} /> : null}
    </svg>
  );
}

export function LumioLogo({ size = '2.25rem', animated = false, showWordmark = true, variant = 'color' }: { size?: string; animated?: boolean; showWordmark?: boolean; variant?: MarkVariant }) {
  return (
    <span className="lumio-logo" style={{ fontSize: size }} role="img" aria-label="LUMIO">
      <LumioMark size="1.6em" animated={animated} variant={variant} />
      {showWordmark ? <span className="lumio-logo__word" aria-hidden="true">LUMIO</span> : null}
    </span>
  );
}
