import { normalizeManifestUrl } from '../../../utils/url';
import { validateManifest } from '../addons/manifest';
import type { Manifest } from '../types';
import { callStremio, defaultTransport, StremioApiError, type ApiTransport } from './stremioApi';

/**
 * Stremio account integration: import the user's addon collection.
 *
 * What it does: signs in with the user's e-mail and password, reads the account's installed
 * addons (`addonCollectionGet`), signs out again, and returns the addons after validating every
 * manifest and URL exactly like a manually added addon.
 *
 * What it deliberately does not do (yet): keep a session. The session key is used only inside
 * `importAddonCollection` and is then revoked with `logout`. Nothing secret is stored on the
 * device — a later update asks for the password again. Library and watch-progress sync are not
 * implemented. See docs/STREMIO_INTEGRATION.md and docs/SECURITY.md.
 */

export type AccountStatus = { state: 'signed-out' } | { state: 'linked'; email: string };

export interface ImportedAddon {
  transportUrl: string;
  manifest: Manifest;
  /** Needs a peer-to-peer (torrent) engine, which LUMIO does not have yet. */
  p2p: boolean;
}

export interface ImportResult {
  email: string;
  addons: ImportedAddon[];
  /** Addons in the account that LUMIO cannot use (invalid, local-only or unsupported). */
  skipped: { name: string; reason: 'local' | 'invalid' }[];
}

/** Stremio's built-in local addon talks to the desktop streaming server; it cannot work on a TV. */
const LOCAL_ADDON_IDS = new Set(['org.stremio.local']);

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function parseAddonCollection(result: unknown): Omit<ImportResult, 'email'> {
  const list = isRecord(result) && Array.isArray(result.addons) ? result.addons : null;
  if (!list) throw new StremioApiError('service', 'Stremio returned no addon list');
  const addons: ImportedAddon[] = [];
  const skipped: ImportResult['skipped'] = [];
  const seen = new Set<string>();
  for (const item of list.slice(0, 200)) {
    if (!isRecord(item)) continue;
    const rawManifest = item.manifest;
    const name = isRecord(rawManifest) && typeof rawManifest.name === 'string' ? rawManifest.name.slice(0, 80) : 'Addon';
    if (isRecord(rawManifest) && LOCAL_ADDON_IDS.has(String(rawManifest.id))) {
      skipped.push({ name, reason: 'local' });
      continue;
    }
    const url = typeof item.transportUrl === 'string' ? normalizeManifestUrl(item.transportUrl) : null;
    const manifest = validateManifest(rawManifest);
    if (!url?.ok || !url.url || !manifest.ok || !manifest.manifest) {
      skipped.push({ name, reason: 'invalid' });
      continue;
    }
    if (seen.has(url.url)) continue;
    seen.add(url.url);
    addons.push({ transportUrl: url.url, manifest: manifest.manifest, p2p: manifest.manifest.behaviorHints.p2p === true });
  }
  return { addons, skipped };
}

export async function importAddonCollection(
  credentials: { email: string; password: string },
  { signal, transport = defaultTransport() }: { signal?: AbortSignal; transport?: ApiTransport } = {},
): Promise<ImportResult> {
  const email = credentials.email.trim();
  if (!email || !credentials.password) throw new StremioApiError('credentials', 'Missing e-mail or password');
  const login = await callStremio(transport, 'login', { type: 'Login', email, password: credentials.password, facebook: false }, signal);
  const authKey = isRecord(login) && typeof login.authKey === 'string' ? login.authKey : null;
  if (!authKey) throw new StremioApiError('service', 'Stremio did not return a session');
  try {
    const collection = await callStremio(transport, 'addonCollectionGet', { type: 'AddonCollectionGet', authKey, update: true }, signal);
    return { email, ...parseAddonCollection(collection) };
  } finally {
    // Revoke the session right away; LUMIO keeps no account session on the device.
    void callStremio(transport, 'logout', { type: 'Logout', authKey }).catch(() => undefined);
  }
}
