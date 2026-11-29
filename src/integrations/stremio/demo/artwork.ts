import { hashString, seededRandom } from '../../../utils/hash';

/**
 * Original, procedurally generated placeholder artwork for demo content.
 * Every image is an SVG data URI produced from the title's id — no third-party artwork.
 */

export type ArtMotif = 'horizon' | 'orbit' | 'city' | 'waves' | 'bloom' | 'grid' | 'forest' | 'shapes';

export interface ArtSpec {
  motif: ArtMotif;
  /** [sky top, sky bottom, accent, shadow] */
  palette: [string, string, string, string];
}

const xml = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!);

function uri(svg: string) {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function scene(spec: ArtSpec, seed: number, w: number, h: number, uid: string): string {
  const rnd = seededRandom(seed);
  const [top, bottom, accent, shadow] = spec.palette;
  const defs = [
    `<linearGradient id="sky${uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>`,
    `<radialGradient id="glow${uid}" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${accent}" stop-opacity="0.9"/><stop offset="0.35" stop-color="${accent}" stop-opacity="0.35"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient>`,
    `<linearGradient id="fade${uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${shadow}" stop-opacity="0"/><stop offset="1" stop-color="${shadow}" stop-opacity="0.95"/></linearGradient>`,
  ];
  const layers: string[] = [`<rect width="${w}" height="${h}" fill="url(#sky${uid})"/>`];
  const cx = w * (0.3 + rnd() * 0.4);

  switch (spec.motif) {
    case 'horizon': {
      const cy = h * (0.42 + rnd() * 0.12);
      const r = Math.min(w, h) * (0.16 + rnd() * 0.08);
      layers.push(`<circle cx="${cx}" cy="${cy}" r="${r * 3}" fill="url(#glow${uid})"/>`, `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${accent}" opacity="0.92"/>`);
      for (let i = 0; i < 4; i++) {
        const base = h * (0.55 + i * 0.1);
        let d = `M0 ${h} L0 ${base}`;
        const steps = 6;
        for (let s = 1; s <= steps; s++) d += ` L${(w / steps) * s} ${base - rnd() * h * 0.14}`;
        d += ` L${w} ${h} Z`;
        layers.push(`<path d="${d}" fill="${shadow}" opacity="${0.45 + i * 0.17}"/>`);
      }
      break;
    }
    case 'orbit': {
      for (let i = 0; i < 90; i++) layers.push(`<circle cx="${rnd() * w}" cy="${rnd() * h * 0.8}" r="${rnd() * 1.6 + 0.4}" fill="#fff" opacity="${rnd() * 0.7 + 0.1}"/>`);
      const r = w * (0.7 + rnd() * 0.3);
      const py = h * 1.02 + r * 0.55;
      layers.push(`<circle cx="${cx}" cy="${py - r * 0.2}" r="${r * 1.25}" fill="url(#glow${uid})" opacity="0.7"/>`);
      layers.push(`<circle cx="${cx}" cy="${py}" r="${r}" fill="${shadow}" stroke="${accent}" stroke-width="${w * 0.006}"/>`);
      layers.push(`<circle cx="${w * (0.15 + rnd() * 0.7)}" cy="${h * (0.18 + rnd() * 0.2)}" r="${w * 0.05}" fill="${accent}" opacity="0.55"/>`);
      break;
    }
    case 'city': {
      layers.push(`<circle cx="${cx}" cy="${h * 0.38}" r="${w * 0.5}" fill="url(#glow${uid})" opacity="0.6"/>`);
      for (let row = 0; row < 3; row++) {
        let x = -20;
        while (x < w) {
          const bw = w * (0.05 + rnd() * 0.09);
          const bh = h * (0.18 + rnd() * 0.32) * (1 - row * 0.18);
          const y = h - bh;
          layers.push(`<rect x="${x}" y="${y}" width="${bw}" height="${bh}" fill="${shadow}" opacity="${0.5 + row * 0.25}"/>`);
          if (row === 2) {
            for (let k = 0; k < 6; k++) {
              if (rnd() > 0.55) layers.push(`<rect x="${x + rnd() * (bw - 6)}" y="${y + rnd() * (bh - 10)}" width="${w * 0.008}" height="${w * 0.012}" fill="${accent}" opacity="0.8"/>`);
            }
          }
          x += bw + w * 0.006;
        }
      }
      break;
    }
    case 'waves': {
      layers.push(`<circle cx="${cx}" cy="${h * 0.3}" r="${w * 0.45}" fill="url(#glow${uid})" opacity="0.55"/>`);
      for (let i = 0; i < 6; i++) {
        const y = h * (0.45 + i * 0.09);
        const a = h * (0.03 + rnd() * 0.04);
        let d = `M0 ${y}`;
        for (let x = 0; x <= w; x += w / 8) d += ` Q${x + w / 16} ${y - a} ${x + w / 8} ${y}`;
        d += ` L${w} ${h} L0 ${h} Z`;
        layers.push(`<path d="${d}" fill="${i % 2 ? shadow : accent}" opacity="${0.12 + i * 0.12}"/>`);
      }
      break;
    }
    case 'bloom': {
      for (let i = 0; i < 7; i++) {
        layers.push(`<circle cx="${rnd() * w}" cy="${rnd() * h * 0.85}" r="${Math.min(w, h) * (0.15 + rnd() * 0.3)}" fill="url(#glow${uid})" opacity="${0.35 + rnd() * 0.45}"/>`);
      }
      layers.push(`<circle cx="${cx}" cy="${h * 0.45}" r="${Math.min(w, h) * 0.12}" fill="${accent}" opacity="0.85"/>`);
      break;
    }
    case 'grid': {
      const hy = h * 0.52;
      layers.push(`<circle cx="${w / 2}" cy="${hy}" r="${w * 0.42}" fill="url(#glow${uid})" opacity="0.7"/>`);
      layers.push(`<rect y="${hy}" width="${w}" height="${h - hy}" fill="${shadow}"/>`);
      for (let i = -10; i <= 10; i++) layers.push(`<line x1="${w / 2}" y1="${hy}" x2="${w / 2 + i * w * 0.14}" y2="${h}" stroke="${accent}" stroke-width="1.5" opacity="0.45"/>`);
      for (let i = 1; i < 9; i++) {
        const y = hy + (h - hy) * (i / 9) ** 1.8;
        layers.push(`<line x1="0" y1="${y}" x2="${w}" y2="${y}" stroke="${accent}" stroke-width="1.5" opacity="${0.15 + i * 0.05}"/>`);
      }
      break;
    }
    case 'forest': {
      layers.push(`<circle cx="${cx}" cy="${h * 0.32}" r="${Math.min(w, h) * 0.12}" fill="${accent}" opacity="0.7"/>`);
      layers.push(`<circle cx="${cx}" cy="${h * 0.32}" r="${w * 0.45}" fill="url(#glow${uid})" opacity="0.5"/>`);
      for (let row = 0; row < 4; row++) {
        const base = h * (0.62 + row * 0.11);
        for (let k = 0; k < 14; k++) {
          const x = rnd() * w;
          const tw = w * (0.04 + rnd() * 0.05);
          const th = h * (0.2 + rnd() * 0.22);
          layers.push(`<path d="M${x} ${base - th} L${x + tw} ${base + 4} L${x - tw} ${base + 4} Z" fill="${shadow}" opacity="${0.35 + row * 0.2}"/>`);
        }
        layers.push(`<rect y="${base}" width="${w}" height="${h - base}" fill="${shadow}" opacity="${0.35 + row * 0.2}"/>`);
      }
      break;
    }
    case 'shapes': {
      const colors = [accent, '#ffffff', shadow, top];
      for (let i = 0; i < 14; i++) {
        const x = rnd() * w;
        const y = rnd() * h * 0.9;
        const s = Math.min(w, h) * (0.04 + rnd() * 0.14);
        const c = colors[Math.floor(rnd() * colors.length)];
        const o = 0.35 + rnd() * 0.55;
        const kind = Math.floor(rnd() * 3);
        if (kind === 0) layers.push(`<circle cx="${x}" cy="${y}" r="${s}" fill="${c}" opacity="${o}"/>`);
        else if (kind === 1) layers.push(`<rect x="${x}" y="${y}" width="${s * 1.6}" height="${s * 1.6}" rx="${s * 0.4}" fill="${c}" opacity="${o}" transform="rotate(${rnd() * 60 - 30} ${x} ${y})"/>`);
        else layers.push(`<path d="M${x} ${y - s} L${x + s} ${y + s} L${x - s} ${y + s} Z" fill="${c}" opacity="${o}"/>`);
      }
      break;
    }
  }
  return `<defs>${defs.join('')}</defs>${layers.join('')}`;
}

function wrapTitle(title: string, maxChars: number): string[] {
  const words = title.toUpperCase().split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > maxChars && line) {
      lines.push(line);
      line = w;
    } else line = `${line} ${w}`.trim();
  }
  if (line) lines.push(line);
  return lines.slice(0, 3);
}

export function posterArt(id: string, title: string, spec: ArtSpec): string {
  const w = 600;
  const h = 900;
  const uid = `p${hashString(id).toString(36)}`;
  const lines = wrapTitle(title, 11);
  const size = lines.some((l) => l.length > 9) ? 54 : 66;
  const startY = h - 96 - (lines.length - 1) * size * 1.05;
  const text = lines
    .map((l, i) => `<text x="${w / 2}" y="${startY + i * size * 1.05}" text-anchor="middle" font-family="Manrope, 'Segoe UI', Arial, sans-serif" font-weight="800" font-size="${size}" letter-spacing="4" fill="#F5F7FC">${xml(l)}</text>`)
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice">${scene(spec, hashString(id), w, h, uid)}<rect y="${h * 0.5}" width="${w}" height="${h * 0.5}" fill="url(#fade${uid})"/>${text}<text x="40" y="64" font-family="Manrope, Arial, sans-serif" font-weight="700" font-size="22" letter-spacing="5" fill="#F5F7FC" opacity="0.7">DEMO</text></svg>`;
  return uri(svg);
}

export function backdropArt(id: string, spec: ArtSpec): string {
  const w = 1920;
  const h = 1080;
  const uid = `b${hashString(id).toString(36)}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice">${scene(spec, hashString(`${id}:bg`), w, h, uid)}</svg>`;
  return uri(svg);
}

export function thumbnailArt(id: string, spec: ArtSpec, label: string): string {
  const w = 640;
  const h = 360;
  const uid = `t${hashString(id).toString(36)}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice">${scene(spec, hashString(id), w, h, uid)}<rect y="${h * 0.45}" width="${w}" height="${h * 0.55}" fill="url(#fade${uid})"/><text x="28" y="${h - 28}" font-family="Manrope, Arial, sans-serif" font-weight="800" font-size="34" letter-spacing="3" fill="#F5F7FC" opacity="0.9">${xml(label)}</text></svg>`;
  return uri(svg);
}
