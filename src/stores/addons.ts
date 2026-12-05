import { validateManifest } from '../integrations/stremio/addons/manifest';
import { inspectAddon } from '../integrations/stremio/addons/install';
import { DEMO_ADDON_ID, DEMO_TRANSPORT_URL } from '../integrations/stremio/demo/demoAddon';
import type { AddonDescriptor, Manifest } from '../integrations/stremio/types';
import { createLogger } from '../utils/logger';
import { DEFAULT_ADDON_URLS } from '../config/defaultAddons';
import { requireLevel } from './experience';
import { createStore, is } from './createStore';

const log = createLogger('addons');

export interface InstalledAddon {
  transportUrl: string;
  manifest: Manifest;
  enabled: boolean;
  /** user: the user's own (account or chosen); lumio: a mandatory LUMIO service (services/serviceManager). */
  origin: 'demo' | 'user' | 'lumio';
  installedAt: number;
  status: 'ok' | 'checking' | 'error';
  lastError?: string;
  lastCheckedAt?: number;
}

interface AddonState {
  installed: InstalledAddon[];
  /** Enabled addons in priority order — derived, kept referentially stable. */
  active: AddonDescriptor[];
}

function deriveActive(installed: InstalledAddon[]): AddonDescriptor[] {
  return installed.filter((a) => a.enabled).map((a) => ({ transportUrl: a.transportUrl, manifest: a.manifest }));
}

export const addonStore = createStore<AddonState>(
  { installed: [], active: [] },
  {
    persist: {
      key: 'addons',
      version: 1,
      pick: (s) => ({ installed: s.installed.map(({ status: _s, lastError: _e, ...rest }) => ({ ...rest, status: 'ok' as const })) }),
      restore: (raw) => {
        if (!is.record(raw) || !is.array(raw.installed)) return null;
        const installed: InstalledAddon[] = [];
        for (const item of raw.installed) {
          if (!is.record(item) || !is.string(item.transportUrl)) continue;
          // Re-validate stored manifests: storage is not a trusted source either.
          const v = validateManifest(item.manifest);
          if (!v.ok || !v.manifest) continue;
          installed.push({
            transportUrl: item.transportUrl,
            manifest: v.manifest,
            enabled: item.enabled !== false,
            origin: item.origin === 'demo' ? 'demo' : item.origin === 'lumio' ? 'lumio' : 'user',
            installedAt: is.number(item.installedAt) ? item.installedAt : Date.now(),
            status: 'ok',
          });
        }
        return { installed, active: deriveActive(installed) };
      },
    },
  },
);

function update(fn: (list: InstalledAddon[]) => InstalledAddon[]) {
  addonStore.setState((s) => {
    const installed = fn(s.installed);
    return { installed, active: deriveActive(installed) };
  });
}

function patch(transportUrl: string, changes: Partial<InstalledAddon>) {
  update((list) => list.map((a) => (a.transportUrl === transportUrl ? { ...a, ...changes } : a)));
}

/** Mandatory LUMIO services (registered by services/serviceManager) cannot be removed or turned off. */
let isProtected: (a: InstalledAddon) => boolean = () => false;
export function setAddonProtection(check: (a: InstalledAddon) => boolean) {
  isProtected = check;
}

export class MandatoryServiceError extends Error {
  constructor(name: string) {
    super(`${name} is required by LUMIO and cannot be removed or turned off`);
    this.name = 'MandatoryServiceError';
  }
}

function guardMandatory(transportUrl: string) {
  const a = addonStore.getState().installed.find((x) => x.transportUrl === transportUrl);
  if (a && isProtected(a)) throw new MandatoryServiceError(a.manifest.name);
}

export const isMandatoryAddon = (a: InstalledAddon) => isProtected(a);

function installUnchecked(transportUrl: string, manifest: Manifest, origin: InstalledAddon['origin']) {
    const existing = addonStore.getState().installed.find((a) => a.transportUrl === transportUrl || (a.manifest.id === manifest.id && a.origin === origin && origin === 'demo'));
    if (existing) {
      patch(existing.transportUrl, { manifest, enabled: true, status: 'ok', lastError: undefined });
      return;
    }
    update((list) => [...list, { transportUrl, manifest, enabled: true, origin, installedAt: Date.now(), status: 'ok' }]);
    log.info(`installed ${manifest.id}`);
}

export const addonActions = {
  isInstalled(transportUrl: string) {
    return addonStore.getState().installed.some((a) => a.transportUrl === transportUrl);
  },

  /** Installs a manifest the user has reviewed. Never called automatically for user addons. Advanced only. */
  install(transportUrl: string, manifest: Manifest, origin: 'demo' | 'user' = 'user') {
    requireLevel('advanced');
    installUnchecked(transportUrl, manifest, origin);
  },

  remove(transportUrl: string) {
    requireLevel('advanced');
    guardMandatory(transportUrl);
    update((list) => list.filter((a) => a.transportUrl !== transportUrl));
  },

  setEnabled(transportUrl: string, enabled: boolean) {
    requireLevel('advanced');
    if (!enabled) guardMandatory(transportUrl);
    patch(transportUrl, { enabled });
  },

  move(transportUrl: string, delta: -1 | 1) {
    requireLevel('advanced');
    update((list) => {
      const i = list.findIndex((a) => a.transportUrl === transportUrl);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= list.length) return list;
      const next = [...list];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  },

  /** Re-fetch and re-validate a manifest; records connection errors without uninstalling. */
  async refresh(transportUrl: string) {
    patch(transportUrl, { status: 'checking' });
    const result = await inspectAddon(transportUrl);
    if (result.ok) patch(transportUrl, { manifest: result.manifest, status: 'ok', lastError: undefined, lastCheckedAt: Date.now() });
    else patch(transportUrl, { status: 'error', lastError: result.errors[0], lastCheckedAt: Date.now() });
    return result;
  },

  async refreshAll() {
    await Promise.allSettled(addonStore.getState().installed.filter((a) => a.enabled).map((a) => addonActions.refresh(a.transportUrl)));
  },

  async enableDemo() {
    requireLevel('advanced');
    const result = await inspectAddon(DEMO_TRANSPORT_URL);
    if (result.ok) installUnchecked(DEMO_TRANSPORT_URL, result.manifest, 'demo');
  },

  disableDemo() {
    requireLevel('advanced');
    const demo = addonStore.getState().installed.find((a) => a.origin === 'demo');
    if (demo) patch(demo.transportUrl, { enabled: false });
  },

  /**
   * Installs the addons of the user's own Stremio account, after the user signed in and saw the
   * list. Not gated by experience level: signing in with one's own account is the consent, and
   * every manifest and URL was validated (integrations/stremio/account). Existing addons with the
   * same URL are updated, nothing the user installed is removed, and the demo library is turned
   * off so only real content shows.
   */
  importFromAccount(addons: { transportUrl: string; manifest: Manifest }[]) {
    for (const a of addons) installUnchecked(a.transportUrl, a.manifest, 'user');
    // The user's own copy of a LUMIO service (e.g. their configured SubSense) replaces LUMIO's
    // copy: never two of the same add-on. The service manager then counts the user's copy.
    const ids = new Set(addons.map((a) => a.manifest.id));
    update((list) => list.filter((x) => !(x.origin === 'lumio' && ids.has(x.manifest.id) && !addons.some((a) => a.transportUrl === x.transportUrl))));
    const demo = addonStore.getState().installed.find((a) => a.origin === 'demo');
    if (demo && addons.length) patch(demo.transportUrl, { enabled: false });
    return addons.length;
  },

  /** A mandatory LUMIO service, already verified by the service manager. Not user-triggered. */
  addService(transportUrl: string, manifest: Manifest) {
    installUnchecked(transportUrl, manifest, 'lumio');
  },

  /** A LUMIO service whose package URL changed: replaced in place (same position and on/off). */
  replaceService(oldUrl: string, newUrl: string, manifest: Manifest) {
    update((list) => list.map((a) => (a.transportUrl === oldUrl && a.origin === 'lumio' ? { ...a, transportUrl: newUrl, manifest, status: 'ok' } : a)));
  },

  /** Demo library chosen during setup ("Try with demo content"). */
  async installDemo() {
    const result = await inspectAddon(DEMO_TRANSPORT_URL);
    if (result.ok) installUnchecked(DEMO_TRANSPORT_URL, result.manifest, 'demo');
    return result.ok;
  },

  /**
   * First-run setup: installs the distribution's default content sources (config/defaultAddons).
   * Not user-triggered and not privileged; it never removes or re-enables anything the user changed.
   */
  async installDefaults(urls: string[] = DEFAULT_ADDON_URLS) {
    const results = await Promise.all(urls.map((u) => inspectAddon(u)));
    for (const r of results) {
      if (!r.ok || addonActions.isInstalled(r.transportUrl)) continue;
      installUnchecked(r.transportUrl, r.manifest, r.transportUrl === DEMO_TRANSPORT_URL ? 'demo' : 'user');
    }
    return results.filter((r) => r.ok).length;
  },
};

export const selectDemoActive = (s: AddonState) => s.installed.some((a) => a.origin === 'demo' && a.enabled);
export const selectHasUserAddons = (s: AddonState) => s.installed.some((a) => a.origin === 'user' && a.enabled);
export const isDemoAddonId = (id: string | undefined) => id === DEMO_ADDON_ID;
