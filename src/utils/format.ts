export function formatDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '0:00';
  const s = Math.floor(totalSeconds % 60);
  const m = Math.floor((totalSeconds / 60) % 60);
  const h = Math.floor(totalSeconds / 3600);
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`;
}

export function formatRemaining(position: number, duration: number): string {
  const left = Math.max(0, duration - position);
  const minutes = Math.round(left / 60);
  if (minutes >= 60) return `${Math.floor(minutes / 60)} h ${minutes % 60} min left`;
  return `${Math.max(1, minutes)} min left`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export function episodeLabel(season?: number, episode?: number): string {
  if (season == null || episode == null) return '';
  return `S${season} · E${episode}`;
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function pluralize(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export const LANGUAGES: Record<string, string> = {
  eng: 'English',
  ell: 'Greek',
  spa: 'Spanish',
  fre: 'French',
  fra: 'French',
  ger: 'German',
  deu: 'German',
  ita: 'Italian',
  por: 'Portuguese',
  rus: 'Russian',
  tur: 'Turkish',
  ara: 'Arabic',
  heb: 'Hebrew',
  jpn: 'Japanese',
  kor: 'Korean',
  chi: 'Chinese',
  zho: 'Chinese',
  dut: 'Dutch',
  nld: 'Dutch',
  pol: 'Polish',
  swe: 'Swedish',
};

export function languageName(code: string | undefined): string {
  if (!code) return 'Unknown';
  return LANGUAGES[code.toLowerCase()] ?? code.toUpperCase();
}
