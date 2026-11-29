import { t } from '../../../i18n';
import { addonBaseUrl, normalizeManifestUrl } from '../../../utils/url';
import { AddonError, userMessage } from '../client/errors';
import type { RequestOptions } from '../client/http';
import { DEMO_SCHEME, resolveTransport } from '../client/transport';
import type { Manifest } from '../types';
import { validateManifest } from './manifest';

export type InspectResult =
  | { ok: true; transportUrl: string; manifest: Manifest; warnings: string[] }
  | { ok: false; transportUrl?: string; errors: string[]; warnings: string[] };

/**
 * Fetch and validate a manifest WITHOUT installing it. The user reviews the result
 * (name, resources, types, flags) and confirms installation explicitly.
 */
export async function inspectAddon(input: string, options: RequestOptions = {}): Promise<InspectResult> {
  let transportUrl: string;
  const warnings: string[] = [];
  if (input.startsWith(DEMO_SCHEME)) {
    transportUrl = input;
  } else {
    const check = normalizeManifestUrl(input);
    if (!check.ok) return { ok: false, errors: [check.reason], warnings };
    transportUrl = check.url;
    if (check.warning) warnings.push(check.warning);
  }

  let raw: unknown;
  try {
    raw = await resolveTransport(transportUrl).manifest({ retries: 1, ...options });
  } catch (error) {
    return { ok: false, transportUrl, errors: [userMessage(error)], warnings };
  }
  const result = validateManifest(raw);
  warnings.push(...result.warnings);
  if (!result.ok || !result.manifest) return { ok: false, transportUrl, errors: result.errors, warnings };
  if (result.manifest.behaviorHints.adult) warnings.push(t('install.warn.adult'));
  if (result.manifest.behaviorHints.p2p) warnings.push(t('install.warn.p2p'));
  if (result.manifest.behaviorHints.configurationRequired) warnings.push(t('install.warn.configRequired'));
  return { ok: true, transportUrl, manifest: result.manifest, warnings };
}

/** The configuration page for configurable addons is served at `<base>/configure`. */
export function configureUrl(transportUrl: string, manifest: Manifest): string | null {
  if (!manifest.behaviorHints.configurable && !manifest.behaviorHints.configurationRequired) return null;
  if (!/^https?:\/\//.test(transportUrl)) return null;
  return `${addonBaseUrl(transportUrl)}/configure`;
}

export function assertInstallable(manifest: Manifest) {
  if (manifest.behaviorHints.configurationRequired) {
    throw new AddonError('unsupported', t('install.error.configure'));
  }
}
