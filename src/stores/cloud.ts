import { CloudClient, CloudError, type CloudSession } from '../cloud/client';
import { applyRows, localRows, type LibraryRow, type ProgressRow } from '../cloud/librarySync';
import { validAvatar, type AvatarId } from '../cloud/avatars';
import { CLOUD_CONFIG, cloudConfigured } from '../config/cloud';
import { platform } from '../platform/platform';
import { createStore, is } from './createStore';
import { libraryStore } from './library';
import { preferencesStore, restorePreferences } from './preferences';

/**
 * LUMIO account on this device: the cloud session, the profile watching here, and when each
 * profile last synced. Off (and invisible) until the cloud is configured and the viewer signs in
 * with Stremio. Tokens stay in this store only; they are never logged.
 */

export interface CloudProfile {
  id: string;
  name: string;
  /** Chosen picture (src/cloud/avatars.ts); absent = the first letter. */
  avatar?: AvatarId | null;
}

interface CloudState {
  session: CloudSession | null;
  profile: CloudProfile | null;
  deviceId: string | null;
  /** profile id → last successful sync (ms). */
  lastSync: Record<string, number>;
  /** When this device last changed the synced preferences (audio, subtitles). */
  prefsAt: number;
  syncing: boolean;
  lastError: string | null;
}

/**
 * Where the session lives: on Android TV in Keystore-backed storage (LumioNative.secureGet/Set);
 * elsewhere (webOS, browsers) in the app's own storage — webOS offers apps no secure store.
 */
type SecureHost = { secureGet: (name: string) => string | null; secureSet: (name: string, value: string | null) => boolean };
function secureHost(): SecureHost | null {
  const h = (globalThis as { LumioNative?: Partial<SecureHost> }).LumioNative;
  return h && typeof h.secureGet === 'function' && typeof h.secureSet === 'function' ? (h as SecureHost) : null;
}
export const sessionStorageKind = (): 'keystore' | 'app-storage' => (secureHost() ? 'keystore' : 'app-storage');

const validSession = (v: unknown): CloudSession | null =>
  is.record(v) && is.string(v.access_token) && is.string(v.refresh_token) && is.number(v.expires_at) && is.string(v.user_id) ? { access_token: v.access_token, refresh_token: v.refresh_token, expires_at: v.expires_at, user_id: v.user_id } : null;

export const cloudStore = createStore<CloudState>(
  { session: null, profile: null, deviceId: null, lastSync: {}, prefsAt: 0, syncing: false, lastError: null },
  {
    persist: {
      key: 'cloud',
      version: 1,
      // With a secure store the session is never written to WebView storage.
      pick: ({ session, profile, deviceId, lastSync, prefsAt }) => ({ session: secureHost() ? null : session, profile, deviceId, lastSync, prefsAt }) as CloudState,
      restore: (raw) => {
        if (!is.record(raw)) return null;
        const profile = is.record(raw.profile) && is.string(raw.profile.id) && is.string(raw.profile.name) ? { id: raw.profile.id, name: raw.profile.name, avatar: validAvatar(raw.profile.avatar) } : null;
        const lastSync: Record<string, number> = {};
        if (is.record(raw.lastSync)) for (const [k, v] of Object.entries(raw.lastSync)) if (is.number(v)) lastSync[k] = v;
        return { session: validSession(raw.session), profile, deviceId: is.string(raw.deviceId) ? raw.deviceId : null, lastSync, prefsAt: is.number(raw.prefsAt) ? raw.prefsAt : 0 };
      },
    },
  },
);

// Secure store: move a session saved before this version out of WebView storage, load it, and keep
// it in step with every change from now on.
(() => {
  const host = secureHost();
  if (!host) return;
  const legacy = cloudStore.getState().session;
  let stored: CloudSession | null = null;
  try {
    const raw = host.secureGet('session');
    stored = raw ? validSession(JSON.parse(raw)) : null;
  } catch {
    stored = null;
  }
  if (legacy && !stored) host.secureSet('session', JSON.stringify(legacy));
  cloudStore.setState({ session: stored ?? legacy });
  cloudStore.subscribe((s, prev) => {
    if (s.session !== prev.session) host.secureSet('session', s.session ? JSON.stringify(s.session) : null);
  });
})();

export const cloudClient = new CloudClient({
  url: CLOUD_CONFIG.url,
  anonKey: CLOUD_CONFIG.anonKey,
  storage: { load: () => cloudStore.getState().session, save: (session) => cloudStore.setState({ session }) },
});

export const cloudEnabled = () => cloudConfigured();
export const selectSignedIn = (s: CloudState) => !!s.session;

/* ------------------------------------------------------------------ profiles */

export async function listProfiles(): Promise<CloudProfile[]> {
  const rows = await cloudClient.select<{ id: string; name: string; avatar?: unknown }>('profiles', 'select=id,name,avatar&order=position.asc,created_at.asc');
  const list = rows.filter((r) => is.string(r.id) && is.string(r.name)).map((r) => ({ id: r.id, name: r.name, avatar: validAvatar(r.avatar) }));
  // Keep this device's copy of the current profile up to date (name, picture changed elsewhere).
  const current = cloudStore.getState().profile;
  const fresh = current && list.find((p) => p.id === current.id);
  if (fresh && (fresh.name !== current.name || fresh.avatar !== (current.avatar ?? null))) cloudStore.setState({ profile: fresh });
  return list;
}

export async function createProfile(name: string, avatar?: AvatarId | null): Promise<CloudProfile> {
  const clean = name.trim().slice(0, 40);
  if (!clean) throw new CloudError('refused', 'empty name');
  const row = await cloudClient.insert<{ id: string; name: string; avatar?: unknown }>('profiles', { name: clean, ...(validAvatar(avatar) ? { avatar } : {}) });
  return { id: row.id, name: row.name, avatar: validAvatar(row.avatar) };
}

/** Changes a profile's picture; every device sees it. */
export async function setProfileAvatar(p: CloudProfile, avatar: AvatarId | null): Promise<CloudProfile> {
  await cloudClient.update('profiles', p.id, { avatar: validAvatar(avatar) });
  const next = { ...p, avatar: validAvatar(avatar) };
  if (cloudStore.getState().profile?.id === p.id) cloudStore.setState({ profile: next });
  return next;
}

/**
 * Choose who is watching on this device. The current profile's changes are sent first; then this
 * device shows the chosen profile's My List, Continue Watching, progress and preferences only.
 */
export async function selectProfile(p: CloudProfile) {
  const current = cloudStore.getState().profile;
  if (current?.id === p.id) return syncNow();
  if (current) await syncNow().catch(() => undefined);
  if (current) {
    libraryStore.setState({ list: [], progress: {}, watched: {}, continueWatching: [], listRemoved: {}, continueRemoved: {}, audioChoice: {} });
  }
  cloudStore.setState((s) => ({ profile: p, lastSync: { ...s.lastSync, [p.id]: 0 }, prefsAt: current ? 0 : s.prefsAt }));
  await registerDevice().catch(() => undefined);
  return syncNow();
}

export function signOutOfCloud() {
  cloudClient.signOut();
  cloudStore.setState({ session: null, profile: null, deviceId: null, lastSync: {}, lastError: null });
}

/** Signs this device in with a Stremio session key (called during the Stremio sign-in, before it logs out). */
export async function cloudSignInWithStremio(authKey: string): Promise<boolean> {
  if (!cloudConfigured()) return false;
  await cloudClient.signInWithStremio(authKey);
  return true;
}

/* ------------------------------------------------------------------ device (Cast target) */

const deviceName = () => (platform() === 'webos' ? 'LG TV' : platform() === 'android' ? 'Android TV' : 'Browser');
const devicePlatform = () => (platform() === 'webos' ? 'webos' : platform() === 'android' ? 'android-tv' : 'web');

/** TVs can receive "Play on TV" from the account's phones and tablets. */
const castCapable = () => platform() === 'webos' || platform() === 'android';

async function registerDevice() {
  if (cloudStore.getState().deviceId) return;
  const row = await cloudClient.insert<{ id: string }>('devices', { name: deviceName(), platform: devicePlatform(), capabilities: { cast: castCapable() } });
  cloudStore.setState({ deviceId: row.id });
}

/** This device's id in the account (registering it the first time). */
export async function ensureDevice(): Promise<string | null> {
  if (!cloudStore.getState().deviceId) await registerDevice().catch(() => undefined);
  return cloudStore.getState().deviceId;
}

/** Tells the account this TV is on and can receive "Play on TV". */
export async function markDeviceOnline(): Promise<void> {
  const id = cloudStore.getState().deviceId;
  if (!id) return;
  await cloudClient.update('devices', id, { last_seen: new Date().toISOString(), capabilities: { cast: castCapable() } });
}

/* ------------------------------------------------------------------ sync */

const SYNCED_PREFS = (s: ReturnType<typeof preferencesStore.getState>) => ({ audio: s.audio, subtitles: s.subtitles });
let applyingRemotePrefs = false;
preferencesStore.subscribe((next, prev) => {
  if (applyingRemotePrefs) return;
  if (JSON.stringify(SYNCED_PREFS(next)) !== JSON.stringify(SYNCED_PREFS(prev))) cloudStore.setState({ prefsAt: Date.now() });
});

let running: Promise<void> | null = null;

/** One sync of the current profile: newer cloud rows in, newer local changes out. Never two at once. */
export function syncNow(): Promise<void> {
  running ??= runSync().finally(() => (running = null));
  return running;
}

const CHUNK = 200;
/** Small overlap so a change written while the last sync ran is not missed. */
const OVERLAP_MS = 60_000;

async function runSync() {
  const { session, profile } = cloudStore.getState();
  if (!cloudConfigured() || !session || !profile) return;
  cloudStore.setState({ syncing: true, lastError: null });
  const startedAt = Date.now();
  const since = cloudStore.getState().lastSync[profile.id] ?? 0;
  const after = encodeURIComponent(new Date(Math.max(0, since - OVERLAP_MS)).toISOString());
  const pid = encodeURIComponent(profile.id);
  try {
    // In: what other devices changed.
    const [library, progress, prefs] = await Promise.all([
      cloudClient.select<LibraryRow>('library_items', `profile_id=eq.${pid}&updated_at=gt.${after}&select=*`),
      cloudClient.select<ProgressRow>('progress', `profile_id=eq.${pid}&updated_at=gt.${after}&select=*`),
      cloudClient.select<{ data: unknown; updated_at: string }>('preferences', `profile_id=eq.${pid}&select=data,updated_at`),
    ]);
    libraryStore.setState((s) => applyRows(s, library, progress));
    const remotePrefs = prefs[0];
    if (remotePrefs && Date.parse(remotePrefs.updated_at) > cloudStore.getState().prefsAt && is.record(remotePrefs.data)) {
      const cur = preferencesStore.getState();
      const merged = restorePreferences({ ...cur, audio: { ...cur.audio, ...(is.record(remotePrefs.data.audio) ? remotePrefs.data.audio : {}) }, subtitles: { ...cur.subtitles, ...(is.record(remotePrefs.data.subtitles) ? remotePrefs.data.subtitles : {}) } }, 4);
      if (merged) {
        applyingRemotePrefs = true;
        preferencesStore.setState({ audio: merged.audio, subtitles: merged.subtitles });
        applyingRemotePrefs = false;
        cloudStore.setState({ prefsAt: Date.parse(remotePrefs.updated_at) });
      }
    }
    // Out: what this device changed since the last sync.
    const out = localRows(libraryStore.getState(), profile.id, since);
    for (let i = 0; i < out.library.length; i += CHUNK) await cloudClient.rpc('upsert_library', { items: out.library.slice(i, i + CHUNK) });
    for (let i = 0; i < out.progress.length; i += CHUNK) await cloudClient.rpc('upsert_progress', { items: out.progress.slice(i, i + CHUNK) });
    const { prefsAt } = cloudStore.getState();
    if (prefsAt > since) await cloudClient.rpc('upsert_preferences', { p_profile: profile.id, p_data: SYNCED_PREFS(preferencesStore.getState()), p_updated_at: new Date(prefsAt).toISOString() });
    cloudStore.setState((s) => ({ lastSync: { ...s.lastSync, [profile.id]: startedAt }, syncing: false }));
  } catch (e) {
    const code = e instanceof CloudError ? e.code : 'network';
    cloudStore.setState({ syncing: false, lastError: code });
    if (code === 'signed_out' || code === 'refused') cloudStore.setState({ profile: code === 'signed_out' ? null : cloudStore.getState().profile });
  }
}

/** Keeps the current profile in sync: at start, every 10 minutes, when the app comes back, and soon after changes. */
export function startCloudSync(): () => void {
  if (!cloudConfigured()) return () => undefined;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  const soon = () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => void syncNow(), 8000);
  };
  const first = setTimeout(() => void syncNow(), 3000);
  const timer = setInterval(() => void syncNow(), 10 * 60_000);
  const onVisible = () => document.visibilityState === 'visible' && void syncNow();
  document.addEventListener('visibilitychange', onVisible);
  const offLib = libraryStore.subscribe((n, p) => {
    if (n.list !== p.list || n.progress !== p.progress || n.watched !== p.watched || n.continueWatching !== p.continueWatching) soon();
  });
  const offPrefs = cloudStore.subscribe((n, p) => n.prefsAt !== p.prefsAt && !applyingRemotePrefs && soon());
  return () => {
    clearTimeout(first);
    clearTimeout(debounce);
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisible);
    offLib();
    offPrefs();
  };
}
