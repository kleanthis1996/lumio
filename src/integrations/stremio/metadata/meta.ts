import { t } from '../../../i18n';
import { createLogger } from '../../../utils/logger';
import { supportsResource } from '../addons/manifest';
import { AddonError, isAbort } from '../client/errors';
import type { RequestOptions } from '../client/http';
import { resolveTransport } from '../client/transport';
import type { AddonDescriptor, MetaDetail } from '../types';
import { normalizeMetaDetail } from './normalize';

const log = createLogger('meta');

/**
 * Fetch full metadata from the first addon (in priority order) that declares the `meta`
 * resource for this type and id. Falls through to the next addon on failure.
 * The addon that produced the item is tried first when known.
 */
export async function fetchMeta(
  addons: AddonDescriptor[],
  type: string,
  id: string,
  options: RequestOptions & { preferAddonId?: string } = {},
): Promise<MetaDetail> {
  const candidates = addons
    .filter((a) => supportsResource(a.manifest, 'meta', type, id))
    .sort((a, b) => Number(b.manifest.id === options.preferAddonId) - Number(a.manifest.id === options.preferAddonId));

  if (candidates.length === 0) {
    throw new AddonError('unsupported', t('error.meta.noAddon'));
  }
  let lastError: unknown;
  for (const addon of candidates) {
    try {
      const raw = await resolveTransport(addon.transportUrl).resource('meta', type, id, undefined, { cacheTtlMs: 10 * 60_000, ...options });
      const meta = normalizeMetaDetail(raw, addon.manifest.id);
      if (meta) return meta;
      lastError = new AddonError('invalid-response', 'Invalid meta response');
    } catch (error) {
      if (isAbort(error)) throw error;
      lastError = error;
      log.warn(`meta from ${addon.manifest.id} failed`);
    }
  }
  throw lastError instanceof Error ? lastError : new AddonError('invalid-response', 'No metadata');
}
