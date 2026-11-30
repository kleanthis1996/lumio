import { supportsResource } from '../addons/manifest';
import { userMessage } from '../client/errors';
import type { RequestOptions } from '../client/http';
import { resolveTransport } from '../client/transport';
import type { AddonDescriptor, AddonStreams } from '../types';
import { sanitizeStreams } from './sanitize';

export { sanitizeStreams };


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
