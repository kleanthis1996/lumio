import { useMemo } from 'react';
import { encodeQr } from '../utils/qr';

/** A QR code as crisp SVG: dark modules on a white card with the standard 4-module quiet zone. */
export function QrCode({ value, label, size = '18rem' }: { value: string; label: string; size?: string }) {
  const { n, d } = useMemo(() => {
    const m = encodeQr(value);
    let path = '';
    m.forEach((row, y) =>
      row.forEach((dark, x) => {
        if (dark) path += `M${x + 4} ${y + 4}h1v1h-1z`;
      }),
    );
    return { n: m.length + 8, d: path };
  }, [value]);
  return (
    <svg className="qr" role="img" aria-label={label} viewBox={`0 0 ${n} ${n}`} width={size} height={size} shapeRendering="crispEdges">
      <rect width={n} height={n} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}
