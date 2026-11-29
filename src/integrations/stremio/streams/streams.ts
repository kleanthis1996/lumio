import { supportsResource } from '../addons/manifest';
import { userMessage } from '../client/errors';
import type { RequestOptions } from '../client/http';
import { resolveTransport } from '../client/transport';
import type { AddonDescriptor, AddonStreams, RawStream } from '../types';

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Keep only structurally valid stream objects with at least one source field. */
export function sanitizeStreams(raw: unknown): RawStream[] {
  const list = isRecord(raw) && Array.isArray(raw.streams) ? raw.streams : [];
  const out: RawStream[] = [];
  for (const s of list.slice(0, 300)) {
    if (!isRecord(s)) continue;
    const str = (v: unknown, max = 4000) => (typeof v === 'string' && v.length <= max ? v : undefined);
    const stream: RawStream = {
      url: str(s.url),
      ytId: str(s.ytId, 40),
      infoHash: typeof s.infoHash === 'string' && /^[a-fA-F0-9]{40}$/.test(s.infoHash) ? s.infoHash.toLowerCase() : undefined,
      fileIdx: typeof s.fileIdx === 'number' && s.fileIdx >= 0 ? Math.floor(s.fileIdx) : undefined,
      externalUrl: str(s.externalUrl),
      nzbUrl: str(s.nzbUrl),
      name: str(s.name, 300),
      title: str(s.title, 1000),
      description: str(s.description, 1000),
      sources: Array.isArray(s.sources) ? s.sources.filter((x): x is string => typeof x === 'string').slice(0, 50) : undefined,
      subtitles: Array.isArray(s.subtitles) ? s.subtitles.filter(isRecord).slice(0, 50) : undefined,
      behaviorHints: isRecord(s.behaviorHints)
        ? {
            notWebReady: s.behaviorHints.notWebReady === true,
            bingeGroup: str(s.behaviorHints.bingeGroup, 200),
            videoHash: str(s.behaviorHints.videoHash, 64),
            videoSize: typeof s.behaviorHints.videoSize === 'number' ? s.behaviorHints.videoSize : undefined,
            filename: str(s.behaviorHints.filename, 400),
            countryWhitelist: Array.isArray(s.behaviorHints.countryWhitelist)
              ? s.behaviorHints.countryWhitelist.filter((x): x is string => typeof x === 'string')
              : undefined,
            // Kept for native engines; browsers cannot set arbitrary request headers on <video>.
            proxyHeaders: isRecord(s.behaviorHints.proxyHeaders)
              ? (s.behaviorHints.proxyHeaders as { request?: Record<string, string>; response?: Record<string, string> })
              : undefined,
          }
        : undefined,
    };
    if (stream.url || stream.ytId || stream.infoHash || stream.externalUrl || stream.nzbUrl) out.push(stream);
  }
  return out;
}

export function streamAddons(addons: AddonDescriptor[], type: string, videoId: string): AddonDescriptor[] {
  return addons.filter((a) => supportsResource(a.manifest, 'stream', type, videoId));
}

/** Request streams from every capable addon in parallel. Per-addon failures are reported, not thrown. */
export async function fetchStreams(addons: AddonDescriptor[], type: string, videoId: string, options: RequestOptions = {}): Promise<AddonStreams[]> {
  const capable = streamAddons(addons, type, videoId);
  const settled = await Promise.allSettled(
    capable.map(async (addon) => {
      const raw = await resolveTransport(addon.transportUrl).resource('stream', type, videoId, undefined, {
        timeoutMs: 15_000,
        cacheTtlMs: 60_000,
        ...options,
      });
      return sanitizeStreams(raw);
    }),
  );
  return settled.map((r, i) => ({
    addonId: capable[i].manifest.id,
    addonName: capable[i].manifest.name,
    streams: r.status === 'fulfilled' ? r.value : [],
    error: r.status === 'rejected' ? userMessage(r.reason) : undefined,
  }));
}
