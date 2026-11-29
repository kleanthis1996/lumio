import { safeExternalUrl } from '../../../utils/url';
import { supportsResource } from '../addons/manifest';
import type { RequestOptions } from '../client/http';
import { resolveTransport } from '../client/transport';
import type { AddonDescriptor, RawSubtitle, Subtitle } from '../types';

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function normalizeSubtitles(raw: unknown, addonId: string, addonName: string): Subtitle[] {
  const list: unknown[] = isRecord(raw) && Array.isArray(raw.subtitles) ? raw.subtitles : Array.isArray(raw) ? raw : [];
  const out: Subtitle[] = [];
  const seen = new Set<string>();
  for (const item of list.slice(0, 200)) {
    if (!isRecord(item)) continue;
    const s = item as RawSubtitle;
    const url = safeExternalUrl(s.url);
    const lang = typeof s.lang === 'string' && s.lang.length <= 20 ? s.lang : undefined;
    if (!url || !lang || seen.has(url)) continue;
    seen.add(url);
    out.push({ id: typeof s.id === 'string' ? s.id.slice(0, 120) : url, url, lang, addonId, addonName });
  }
  return out;
}

export interface SubtitleQuery {
  videoHash?: string;
  videoSize?: number;
  filename?: string;
}

/**
 * Query every subtitles-capable addon. Per the protocol, the id is the video id and the
 * extra args carry `videoHash` / `videoSize` / `filename` when known.
 */
export async function fetchSubtitles(
  addons: AddonDescriptor[],
  type: string,
  videoId: string,
  query: SubtitleQuery = {},
  options: RequestOptions = {},
): Promise<Subtitle[]> {
  const capable = addons.filter((a) => supportsResource(a.manifest, 'subtitles', type, videoId));
  const settled = await Promise.allSettled(
    capable.map((addon) =>
      resolveTransport(addon.transportUrl)
        .resource('subtitles', type, videoId, { videoHash: query.videoHash, videoSize: query.videoSize, filename: query.filename }, { cacheTtlMs: 10 * 60_000, ...options })
        .then((raw) => normalizeSubtitles(raw, addon.manifest.id, addon.manifest.name)),
    ),
  );
  return settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
}
