import type { AddonStreams, RawStream } from '../integrations/stremio/types';
import { shortHash } from '../utils/hash';
import type { AudioFormat, Container, DeclaredQuality, HdrFormat, PlaybackSource, StreamCandidate, VideoCodec } from './types';

/**
 * Turns raw addon streams into StreamCandidates. Quality is parsed only from text the addon
 * provided (name / description / title / filename) and from declared behaviorHints —
 * LUMIO never invents quality data it was not given.
 */

export function parseResolution(text: string): number | null {
  const t = text.toLowerCase();
  if (/\b(2160p|4k|uhd)\b/.test(t)) return 2160;
  if (/\b1440p\b/.test(t)) return 1440;
  if (/\b(1080p|fhd|1080i)\b/.test(t)) return 1080;
  if (/\b720p\b/.test(t)) return 720;
  if (/\b(576p|540p)\b/.test(t)) return 576;
  if (/\b480p\b/.test(t)) return 480;
  if (/\b(360p|240p)\b/.test(t)) return 360;
  return null;
}

export function parseHdr(text: string): HdrFormat {
  const t = text.toLowerCase();
  if (/\b(dolby[ .-]?vision|dovi|dv)\b/.test(t)) return 'dv';
  if (/\bhdr10(\+|plus)/.test(t)) return 'hdr10plus';
  if (/\bhdr10\b/.test(t)) return 'hdr10';
  if (/\bhlg\b/.test(t)) return 'hlg';
  if (/\bhdr\b/.test(t)) return 'hdr';
  return null;
}

export function parseCodec(text: string): VideoCodec {
  const t = text.toLowerCase();
  if (/\b(x265|h\.?265|hevc)\b/.test(t)) return 'hevc';
  if (/\b(x264|h\.?264|avc)\b/.test(t)) return 'h264';
  if (/\bav1\b/.test(t)) return 'av1';
  if (/\bvp9\b/.test(t)) return 'vp9';
  if (/\b(xvid|divx)\b/.test(t)) return 'xvid';
  return null;
}

export function parseAudio(text: string): AudioFormat {
  const t = text.toLowerCase();
  if (/\batmos\b/.test(t)) return 'atmos';
  if (/\btruehd\b/.test(t)) return 'truehd';
  if (/\bdts[ .-]?(hd|x|ma)\b/.test(t)) return 'dts-hd';
  if (/\bdts\b/.test(t)) return 'dts';
  if (/\b(e-?ac-?3|ddp|dd\+|dolby digital plus)/.test(t)) return 'eac3';
  if (/\b(ac-?3|dd5\.1|dd)\b/.test(t)) return 'ac3';
  if (/\baac\b/.test(t)) return 'aac';
  if (/\bopus\b/.test(t)) return 'opus';
  if (/\bmp3\b/.test(t)) return 'mp3';
  return null;
}

/**
 * Audio languages declared in stream text. Only explicit markers count (words, ISO codes,
 * flag emoji); nothing is inferred from the addon's name or the title's origin.
 */
export function parseLanguages(text: string): string[] {
  const t = text.toLowerCase();
  const out: string[] = [];
  if (/\b(multi|multi[- ]?audio|dual[- ]?audio)\b/.test(t)) out.push('multi');
  if (/\b(greek|gre|ell)\b|ελληνικ|\bgr\b|🇬🇷/.test(t)) out.push('el');
  if (/\b(english|eng)\b|🇬🇧|🇺🇸/.test(t)) out.push('en');
  const others: [RegExp, string][] = [
    [/\b(spanish|spa|castellano|latino)\b|🇪🇸/, 'es'],
    [/\b(french|fre|fra|vff|vostfr)\b|🇫🇷/, 'fr'],
    [/\b(german|ger|deu)\b|🇩🇪/, 'de'],
    [/\b(italian|ita)\b|🇮🇹/, 'it'],
    [/\b(russian|rus)\b|🇷🇺/, 'ru'],
    [/\b(turkish|tur)\b|🇹🇷/, 'tr'],
  ];
  for (const [re, code] of others) if (re.test(t)) out.push(code);
  return out;
}

export function parseContainer(text: string, url?: string): Container {
  const fromUrl = url?.split(/[?#]/)[0].toLowerCase().match(/\.(mp4|m4v|webm|mkv|avi|ts|m3u8|mov)$/)?.[1];
  const fromText = text.toLowerCase().match(/\.(mp4|m4v|webm|mkv|avi|ts|m3u8|mov)\b/)?.[1];
  const ext = fromUrl ?? fromText;
  if (!ext) return null;
  return (ext === 'm4v' ? 'mp4' : ext) as Container;
}

const UNITS: Record<string, number> = { kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4 };

export function parseSize(text: string): number | null {
  const m = text.match(/(\d+(?:[.,]\d+)?)\s*(tb|gb|mb|kb)\b/i);
  if (!m) return null;
  return Math.round(Number.parseFloat(m[1].replace(',', '.')) * UNITS[m[2].toLowerCase()]);
}

export function sourceOf(s: RawStream): PlaybackSource | null {
  if (s.url) {
    if (s.url.startsWith('mock://')) return { kind: 'mock', url: s.url };
    if (/^magnet:/i.test(s.url)) {
      const hash = s.url.match(/xt=urn:btih:([a-f0-9]{40})/i)?.[1];
      return hash ? { kind: 'torrent', infoHash: hash.toLowerCase(), fileIdx: s.fileIdx } : null;
    }
    if (/^https?:\/\//i.test(s.url)) return { kind: /\.m3u8(\?|$)/i.test(s.url) ? 'hls' : 'http', url: s.url };
    return null;
  }
  if (s.infoHash) return { kind: 'torrent', infoHash: s.infoHash, fileIdx: s.fileIdx };
  if (s.ytId) return { kind: 'youtube', ytId: s.ytId };
  if (s.externalUrl) return { kind: 'external', url: s.externalUrl };
  if (s.nzbUrl) return { kind: 'usenet', url: s.nzbUrl };
  return null;
}

export function candidateIdentity(source: PlaybackSource): string {
  switch (source.kind) {
    case 'torrent':
      return `bt:${source.infoHash}:${source.fileIdx ?? 'auto'}`;
    case 'youtube':
      return `yt:${source.ytId}`;
    default:
      return `${source.kind}:${shortHash(source.url ?? '')}`;
  }
}

export function normalizeStream(raw: RawStream, addonId: string, addonName: string, addonOrder: number, originalIndex: number): StreamCandidate | null {
  const source = sourceOf(raw);
  if (!source) return null;
  const filename = raw.behaviorHints?.filename;
  const text = [raw.name, raw.title, raw.description, filename].filter(Boolean).join(' \n ');
  const quality: DeclaredQuality = {
    resolution: parseResolution(text),
    hdr: parseHdr(text),
    codec: parseCodec(text),
    audio: parseAudio(text),
    container: parseContainer(filename ?? text, source.url),
    sizeBytes: raw.behaviorHints?.videoSize ?? parseSize(text),
    is3d: /\b3d\b/i.test(text),
    isCam: /\b(cam|camrip|hdcam|telesync|hdts)\b/i.test(text),
    languages: parseLanguages(text),
  };
  const nameLines = (raw.name ?? addonName).split('\n').map((l) => l.trim()).filter(Boolean);
  const detail = (raw.description ?? raw.title ?? '').split('\n').map((l) => l.trim()).filter(Boolean).join(' · ');
  return {
    id: candidateIdentity(source),
    addonId,
    addonName,
    addonOrder,
    originalIndex,
    source,
    label: nameLines.join(' ').slice(0, 120) || addonName,
    detail: detail.slice(0, 240),
    quality,
    notWebReady: raw.behaviorHints?.notWebReady === true,
    bingeGroup: raw.behaviorHints?.bingeGroup,
    filename,
    videoHash: raw.behaviorHints?.videoHash,
    videoSize: typeof raw.behaviorHints?.videoSize === 'number' && raw.behaviorHints.videoSize > 0 ? raw.behaviorHints.videoSize : undefined,
    embeddedSubtitles: (raw.subtitles ?? [])
      .filter((x) => typeof x.url === 'string' && /^https?:\/\//.test(x.url) && typeof x.lang === 'string')
      .slice(0, 30)
      .map((x, i) => ({ id: x.id ?? `embedded-${i}`, url: x.url!, lang: x.lang! })),
  };
}

/** Normalise all addon responses; drop invalid entries and exact duplicates (first wins). */
export function normalizeCandidates(results: AddonStreams[]): StreamCandidate[] {
  const out: StreamCandidate[] = [];
  const seen = new Set<string>();
  let index = 0;
  results.forEach((r, addonOrder) => {
    r.streams.forEach((s) => {
      const c = normalizeStream(s, r.addonId, r.addonName, addonOrder, index++);
      if (!c || seen.has(c.id)) return;
      seen.add(c.id);
      out.push(c);
    });
  });
  return out;
}
