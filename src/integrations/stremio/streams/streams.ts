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

function fetchOne(addon: AddonDescriptor, type: string, videoId: string, options: RequestOptions): Promise<AddonStreams> {
  return resolveTransport(addon.transportUrl)
    .resource('stream', type, videoId, undefined, { timeoutMs: 15_000, cacheTtlMs: 60_000, ...options })
    .then(
      (raw) => ({ addonId: addon.manifest.id, addonName: addon.manifest.name, streams: sanitizeStreams(raw) }),
      (error) => ({ addonId: addon.manifest.id, addonName: addon.manifest.name, streams: [], error: userMessage(error) }),
    );
}

/** Request streams from every capable addon in parallel. Per-addon failures are reported, not thrown. */
export async function fetchStreams(addons: AddonDescriptor[], type: string, videoId: string, options: RequestOptions = {}): Promise<AddonStreams[]> {
  return Promise.all(streamAddons(addons, type, videoId).map((addon) => fetchOne(addon, type, videoId, options)));
}

/**
 * Like fetchStreams, but does not wait for the slowest addon: once one addon has answered with
 * sources, the others get `graceMs` more; whatever arrives later comes in `late` (Smart Play
 * adds it as fallbacks). Every request keeps its own timeout and is cancelled with the signal.
 */
export function fetchStreamsEarly(
  addons: AddonDescriptor[],
  type: string,
  videoId: string,
  options: RequestOptions & { graceMs?: number } = {},
): Promise<{ results: AddonStreams[]; late?: Promise<AddonStreams[]> }> {
  const { graceMs = 2000, ...request } = options;
  const pending = streamAddons(addons, type, videoId).map((addon) => fetchOne(addon, type, videoId, request));
  const all = Promise.all(pending);
  if (pending.length <= 1) return all.then((results) => ({ results }));
  return new Promise((resolve) => {
    const done: (AddonStreams | undefined)[] = pending.map(() => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    const finish = (complete: boolean) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      const results = done.filter((r): r is AddonStreams => !!r);
      resolve(complete ? { results } : { results, late: all });
    };
    pending.forEach((p, i) =>
      p.then((r) => {
        done[i] = r;
        if (done.every(Boolean)) finish(true);
        else if (r.streams.length && !timer) timer = setTimeout(() => finish(false), graceMs);
      }),
    );
    request.signal?.addEventListener('abort', () => finish(false), { once: true });
  });
}
