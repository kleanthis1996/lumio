import { t } from '../i18n';
/**
 * URL safety rules for remote addon content.
 *
 * - Addon manifests: https anywhere; plain http only for loopback / private LAN hosts
 *   (self-hosted addons). `stremio://` install links are rewritten to https.
 * - Credentials in the userinfo part (user:pass@host) are rejected.
 * - Images from addons: http(s) or data:image only; anything else is dropped.
 * - External links open with noopener/noreferrer only for http(s).
 */

export type UrlCheck = { ok: true; url: string; warning?: string } | { ok: false; reason: string };

const PRIVATE_V4 = [/^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^169\.254\./];

export function isLocalOrPrivateHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h === '::1') return true;
  return PRIVATE_V4.some((re) => re.test(h));
}

/** Normalise user input into a manifest URL, or explain why it is not acceptable. */
export function normalizeManifestUrl(input: string): UrlCheck {
  let raw = input.trim();
  if (!raw) return { ok: false, reason: t('url.empty') };
  if (raw.length > 2048) return { ok: false, reason: t('url.tooLong') };
  if (/^stremio:\/\//i.test(raw)) raw = raw.replace(/^stremio:\/\//i, 'https://');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: t('url.invalid') };
  }
  if (url.username || url.password) {
    return { ok: false, reason: t('url.credentials') };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, reason: t('url.scheme', { scheme: url.protocol }) };
  }
  let warning: string | undefined;
  if (url.protocol === 'http:') {
    if (!isLocalOrPrivateHost(url.hostname)) {
      return { ok: false, reason: t('url.httpRemote') };
    }
    warning = t('url.httpLocal');
  }
  url.hash = '';
  if (!url.pathname.endsWith('/manifest.json')) {
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/manifest.json`;
  }
  return { ok: true, url: url.toString(), warning };
}

/** The addon's base URL (transport URL without the trailing manifest.json). */
export function addonBaseUrl(transportUrl: string): string {
  return transportUrl.replace(/\/manifest\.json$/, '');
}

export function safeImageUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 200_000) return undefined;
  if (/^data:image\/(png|jpe?g|webp|gif|svg\+xml)[;,]/i.test(value)) return value;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function safeExternalUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function openExternal(url: string): boolean {
  const safe = safeExternalUrl(url);
  if (!safe) return false;
  // With noopener, window.open returns null even on success, so the result is not inspected.
  window.open(safe, '_blank', 'noopener,noreferrer');
  return true;
}

/** Short, display-safe identity for an addon URL (host only — paths may hold secrets). */
export function displayHost(transportUrl: string): string {
  try {
    return new URL(transportUrl).host;
  } catch {
    return 'unknown host';
  }
}
