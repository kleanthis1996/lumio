import { normalizeManifestUrl } from '../../../utils/url';
import { validateManifest } from '../addons/manifest';
import type { Manifest } from '../types';
import { callStremio, defaultTransport, LINK_CODE, StremioApiError, type ApiTransport } from './stremioApi';

/**
 * Stremio account integration: import the user's addon collection.
 *
 * Two ways to sign in: on the TV with e-mail and password, or on the phone by scanning a QR code
 * (Stremio's own device-link flow: the TV never sees the password). Then LUMIO reads the account's installed
 * addons (`addonCollectionGet`), signs out again, and returns the addons after validating every
 * manifest and URL exactly like a manually added addon.
 *
 * What it deliberately does not do: keep a session. The session key is used only inside
 * `importAddonCollection` (and, when the LUMIO cloud is on, once to sign in to it) and is then
 * revoked with `logout`. Nothing secret is stored on the
 * device — a later update asks for the password again. Library and watch-progress sync are not
 * implemented. See docs/STREMIO_INTEGRATION.md and docs/SECURITY.md.
 */

/** `email` is unknown when the account was linked from a phone (QR code). */
export type AccountStatus = { state: 'signed-out' } | { state: 'linked'; email: string };

export interface ImportedAddon {
  transportUrl: string;
  manifest: Manifest;
  /** Needs a peer-to-peer (torrent) engine, which LUMIO does not have yet. */
  p2p: boolean;
}

export interface ImportResult {
  /** Empty when the account was linked from a phone. */
  email: string;
  addons: ImportedAddon[];
  /** Addons in the account that LUMIO cannot use (invalid, local-only or unsupported). */
  skipped: { name: string; reason: 'local' | 'invalid' }[];
  /** True when this sign-in also signed the device in to the LUMIO cloud (profiles and sync). */
  cloudSignedIn?: boolean;
}

/**
 * Called with the Stremio session key while it is still valid, before LUMIO logs it out: the
 * LUMIO cloud uses it once to confirm the account (src/stores/cloud.ts). The key is never stored.
 */
let sessionHook: ((authKey: string) => Promise<boolean>) | null = null;
export function setStremioSessionHook(hook: typeof sessionHook) {
  sessionHook = hook;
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

/** Reads the account's addons with a session key, then revokes that session. */
async function importWithAuthKey(transport: ApiTransport, authKey: string, email: string, signal?: AbortSignal): Promise<ImportResult> {
  try {
    const collection = await callStremio(transport, 'addonCollectionGet', { type: 'AddonCollectionGet', authKey, update: true }, signal);
    // A cloud problem never blocks the addon import: the viewer can sign in again from Settings.
    const cloudSignedIn = sessionHook ? await sessionHook(authKey).catch(() => false) : undefined;
    return { email, ...parseAddonCollection(collection), ...(cloudSignedIn === undefined ? {} : { cloudSignedIn }) };
  } finally {
    // Revoke the session right away; LUMIO keeps no account session on the device.
    void callStremio(transport, 'logout', { type: 'Logout', authKey }).catch(() => undefined);
  }
}

export interface LinkCode {
  code: string;
  /** Page to open on the phone (only https links on stremio.com are accepted). */
  link: string;
}

function isStremioHttps(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (u.hostname === 'stremio.com' || u.hostname.endsWith('.stremio.com') || u.hostname.endsWith('.strem.io'));
  } catch {
    return false;
  }
}

/** Step 1 of "sign in from your phone": get a one-time code and the page that approves it. */
export async function createLinkCode({ signal, transport = defaultTransport() }: { signal?: AbortSignal; transport?: ApiTransport } = {}): Promise<LinkCode> {
  const r = await callStremio(transport, 'linkCreate', { type: 'Create' }, signal);
  const code = isRecord(r) && typeof r.code === 'string' && LINK_CODE.test(r.code) ? r.code : null;
  const link = isRecord(r) && typeof r.link === 'string' && isStremioHttps(r.link) ? r.link : null;
  if (!code || !link) throw new StremioApiError('service', 'Stremio returned an unexpected link code');
  return { code, link };
}

/**
 * Step 2: one check of the code. Returns the imported addons once the user approved the code on
 * the phone, or null while it is still waiting (any reply without a session key counts as
 * waiting; the caller stops after its own time limit).
 */
export async function pollLinkCode(code: string, { signal, transport = defaultTransport() }: { signal?: AbortSignal; transport?: ApiTransport } = {}): Promise<ImportResult | null> {
  let authKey: string | null = null;
  try {
    const r = await callStremio(transport, 'linkRead', { type: 'Read', code }, signal);
    authKey = isRecord(r) && typeof r.authKey === 'string' && r.authKey ? r.authKey : null;
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    return null;
  }
  return authKey ? importWithAuthKey(transport, authKey, '', signal) : null;
}

/* ------------------------------------------------------------------ creating an account */

export const PASSWORD_MIN = 8;
const EMAIL = /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/;

export type RegistrationProblem = 'email' | 'password-short' | 'password-weak' | 'mismatch' | 'terms';

export interface Registration {
  email: string;
  password: string;
  confirm: string;
  /** The user accepted the account provider's Terms of Service and Privacy Policy (and LUMIO's). */
  accepted: boolean;
}

export const isEmail = (v: string) => v.length <= 254 && EMAIL.test(v.trim());

/**
 * Problems with a sign-up form, in display order; empty when it can be sent. Stremio's own app
 * only requires a non-empty password; LUMIO asks for at least 8 characters with a letter and a digit.
 */
export function validateRegistration(r: Registration): RegistrationProblem[] {
  const out: RegistrationProblem[] = [];
  if (!isEmail(r.email)) out.push('email');
  if (r.password.length < PASSWORD_MIN) out.push('password-short');
  else if (!/[A-Za-zΑ-Ωα-ωά-ώ]/.test(r.password) || !/\d/.test(r.password)) out.push('password-weak');
  if (r.password !== r.confirm) out.push('mismatch');
  if (!r.accepted) out.push('terms');
  return out;
}

/**
 * Creates the account (Stremio identity, LUMIO-branded screen), then does what signing in does:
 * reads its add-ons, signs in to the LUMIO cloud and revokes the session. The password exists only
 * inside this call. Consent is recorded by the provider with `from: "lumio"`; marketing is never
 * opted in by LUMIO.
 */
export async function createAccount(r: Registration, { signal, transport = defaultTransport() }: { signal?: AbortSignal; transport?: ApiTransport } = {}): Promise<ImportResult> {
  if (validateRegistration(r).length) throw new StremioApiError('rejected', 'Invalid registration form');
  const email = r.email.trim();
  const res = await callStremio(transport, 'register', { type: 'Register', email, password: r.password, gdpr_consent: { tos: true, privacy: true, marketing: false, from: 'lumio' } }, signal);
  const authKey = isRecord(res) && typeof res.authKey === 'string' && res.authKey ? res.authKey : null;
  if (!authKey) throw new StremioApiError('service', 'No session after sign-up');
  return importWithAuthKey(transport, authKey, email, signal);
}

/** The account provider's password-reset page (the one Stremio's own web app opens). */
export function passwordResetUrl(email: string): string {
  const e = email.trim();
  return `https://www.strem.io/reset-password/${isEmail(e) ? encodeURIComponent(e).replace(/%40/g, '@') : ''}`;
}

/** Terms the user accepts when creating an account (the provider's own pages). */
export const PROVIDER_TERMS_URL = 'https://www.stremio.com/tos';
export const PROVIDER_PRIVACY_URL = 'https://www.stremio.com/privacy';

export async function importAddonCollection(
  credentials: { email: string; password: string },
  { signal, transport = defaultTransport() }: { signal?: AbortSignal; transport?: ApiTransport } = {},
): Promise<ImportResult> {
  const email = credentials.email.trim();
  if (!email || !credentials.password) throw new StremioApiError('credentials', 'Missing e-mail or password');
  const login = await callStremio(transport, 'login', { type: 'Login', email, password: credentials.password, facebook: false }, signal);
  const authKey = isRecord(login) && typeof login.authKey === 'string' ? login.authKey : null;
  if (!authKey) throw new StremioApiError('service', 'Stremio did not return a session');
  return importWithAuthKey(transport, authKey, email, signal);
}
