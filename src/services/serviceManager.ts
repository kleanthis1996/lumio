/**
 * LUMIO_SERVICE_MANAGER: the founder-approved default services (src/config/LUMIO_DEFAULT_SERVICES.json).
 *
 * - Mandatory services are added for every user, once, during setup and on every start until
 *   they are in place (idempotent: an add-on with the same manifest id or URL is never added twice;
 *   a user's own configured copy of the same add-on counts and is left untouched).
 * - Every service is verified before it is added: valid manifest, the expected id, and the
 *   resources it is meant to provide. Unreachable services are skipped and retried later.
 * - Mandatory services cannot be removed or turned off inside LUMIO (enforced here and in
 *   stores/addons.ts, not just hidden in the interface). Stremio itself has no locked add-ons:
 *   a user can still remove one from their Stremio account; LUMIO keeps its own copy.
 * - When the package version changes, new mandatory services are added and LUMIO's own copies
 *   move to updated manifest URLs. Users' own add-ons, keys and data are never changed.
 * - LUMIO never writes to the user's Stremio account.
 */
import packageJson from '../config/LUMIO_DEFAULT_SERVICES.json';
import { inspectAddon, type InspectResult } from '../integrations/stremio/addons/install';
import type { Manifest } from '../integrations/stremio/types';
import { addonStore, addonActions, setAddonProtection, type InstalledAddon } from '../stores/addons';
import { createStore, is } from '../stores/createStore';
import { createLogger } from '../utils/logger';

const log = createLogger('services');

export type ServiceLevel = 'mandatory' | 'optional';
export type Resource = 'catalog' | 'meta' | 'stream' | 'subtitles';

export interface ServiceSpec {
  key: string;
  name: string;
  level: ServiceLevel;
  manifestUrl: string | null;
  expectedId: string | null;
  provides: Resource[];
  configuration: string;
  purpose: string;
  needsOwnDebrid?: boolean;
}

export interface ServicePackage {
  packageVersion: number;
  services: ServiceSpec[];
}

/** needs-url: not configured in the package yet; provided-by-user: the user's own copy counts. */
export type ServiceState = 'installed' | 'provided-by-user' | 'unavailable' | 'invalid' | 'needs-url' | 'not-added';

export interface ServiceStatus {
  state: ServiceState;
  transportUrl?: string;
  manifestId?: string;
  checkedAt: number;
  reason?: string;
}

/* ------------------------------------------------------------------ the package */

const RESOURCES: Resource[] = ['catalog', 'meta', 'stream', 'subtitles'];

/** Manifest URLs that carry somebody's key must never be in a package shared by every user. */
export function looksPersonal(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return true;
  }
  const text = decodeURIComponent(`${u.pathname}${u.search}`).toLowerCase();
  if (/(api[_-]?key|apikey|token|secret|password|passwd|auth|debrid|torbox|premiumize|alldebrid|offcloud|putio|easydebrid|debridlink)/.test(text)) return true;
  return u.pathname.split('/').some((seg) => seg.length > 160);
}

/** Validates the package; entries that are unsafe or malformed are dropped (with a reason). */
export function parsePackage(raw: unknown): { pkg: ServicePackage; problems: string[] } {
  const problems: string[] = [];
  const r = (raw ?? {}) as Record<string, unknown>;
  const version = typeof r.packageVersion === 'number' && Number.isInteger(r.packageVersion) && r.packageVersion > 0 ? r.packageVersion : 0;
  if (!version) problems.push('packageVersion must be a positive whole number');
  const services: ServiceSpec[] = [];
  const keys = new Set<string>();
  for (const item of Array.isArray(r.services) ? r.services : []) {
    const s = (item ?? {}) as Record<string, unknown>;
    const key = typeof s.key === 'string' && /^[a-z0-9-]{2,40}$/.test(s.key) ? s.key : null;
    if (!key || keys.has(key)) {
      problems.push(`invalid or duplicate key: ${String(s.key)}`);
      continue;
    }
    const url = typeof s.manifestUrl === 'string' ? s.manifestUrl : null;
    if (url !== null && (!/^https:\/\/[^\s]+\/manifest\.json$/.test(url) || looksPersonal(url))) {
      problems.push(`${key}: manifestUrl must be an https …/manifest.json without personal keys`);
      continue;
    }
    keys.add(key);
    services.push({
      key,
      name: typeof s.name === 'string' ? s.name.slice(0, 60) : key,
      level: s.level === 'mandatory' ? 'mandatory' : 'optional',
      manifestUrl: url,
      expectedId: typeof s.expectedId === 'string' ? s.expectedId : null,
      provides: (Array.isArray(s.provides) ? s.provides : []).filter((p): p is Resource => RESOURCES.includes(p as Resource)),
      configuration: typeof s.configuration === 'string' ? s.configuration : '',
      purpose: typeof s.purpose === 'string' ? s.purpose : '',
      ...(s.needsOwnDebrid === true ? { needsOwnDebrid: true } : {}),
    });
  }
  return { pkg: { packageVersion: version, services }, problems };
}

export const DEFAULT_PACKAGE = parsePackage(packageJson).pkg;

/* ------------------------------------------------------------------ state on this device */

interface ServicesState {
  appliedVersion: number;
  statuses: Record<string, ServiceStatus>;
}

export const servicesStore = createStore<ServicesState>(
  { appliedVersion: 0, statuses: {} },
  {
    persist: {
      key: 'services',
      version: 1,
      pick: (s) => s,
      restore: (raw) => {
        if (!is.record(raw)) return null;
        const statuses: Record<string, ServiceStatus> = {};
        if (is.record(raw.statuses))
          for (const [k, v] of Object.entries(raw.statuses)) {
            if (!is.record(v) || !is.string(v.state)) continue;
            statuses[k] = { state: v.state as ServiceState, checkedAt: is.number(v.checkedAt) ? v.checkedAt : 0, ...(is.string(v.transportUrl) ? { transportUrl: v.transportUrl } : {}), ...(is.string(v.manifestId) ? { manifestId: v.manifestId } : {}) };
          }
        return { appliedVersion: is.number(raw.appliedVersion) ? raw.appliedVersion : 0, statuses };
      },
    },
  },
);

/* ------------------------------------------------------------------ verification */

const resourceNames = (m: Manifest) => m.resources.map((r) => (typeof r === 'string' ? r : r.name));

/** The add-on is what the package says it is: the expected id, and every resource it should provide. */
export function verifyManifest(spec: ServiceSpec, manifest: Manifest): string | null {
  if (spec.expectedId && manifest.id !== spec.expectedId) return `expected id ${spec.expectedId}, got ${manifest.id}`;
  const has = resourceNames(manifest);
  const missing = spec.provides.filter((p) => !has.includes(p));
  return missing.length ? `does not provide ${missing.join(', ')}` : null;
}

/** An add-on already installed that is this service (same URL, or same manifest id). */
function findExisting(spec: ServiceSpec, knownId?: string): InstalledAddon | undefined {
  const ids = [spec.expectedId, knownId].filter(Boolean);
  return addonStore.getState().installed.find((a) => a.transportUrl === spec.manifestUrl || ids.includes(a.manifest.id));
}

/* ------------------------------------------------------------------ protection */

/** Mandatory services cannot be removed or turned off in LUMIO. */
export function isProtectedAddon(a: Pick<InstalledAddon, 'transportUrl' | 'manifest'>, pkg: ServicePackage = DEFAULT_PACKAGE): boolean {
  const statuses = servicesStore.getState().statuses;
  return pkg.services.some((s) => {
    if (s.level !== 'mandatory') return false;
    const st = statuses[s.key];
    return a.transportUrl === s.manifestUrl || a.transportUrl === st?.transportUrl || (!!s.expectedId && a.manifest.id === s.expectedId) || (!!st?.manifestId && a.manifest.id === st.manifestId);
  });
}
setAddonProtection((a) => isProtectedAddon(a));

/* ------------------------------------------------------------------ installing */

type Inspect = (url: string) => Promise<InspectResult>;

async function ensureService(spec: ServiceSpec, inspect: Inspect, now: number): Promise<ServiceStatus> {
  const previous = servicesStore.getState().statuses[spec.key];
  if (!spec.manifestUrl) return { state: 'needs-url', checkedAt: now };
  const existing = findExisting(spec, previous?.manifestId);
  // The user's own copy (e.g. their configured SubSense) counts as the service; never touched.
  if (existing && existing.origin !== 'lumio') return { state: 'provided-by-user', transportUrl: existing.transportUrl, manifestId: existing.manifest.id, checkedAt: now };
  if (existing && existing.transportUrl === spec.manifestUrl) return { state: 'installed', transportUrl: existing.transportUrl, manifestId: existing.manifest.id, checkedAt: now };
  const result = await inspect(spec.manifestUrl);
  if (!result.ok) return { state: 'unavailable', checkedAt: now, reason: result.errors[0] ?? 'unreachable' };
  const problem = verifyManifest(spec, result.manifest);
  if (problem) return { state: 'invalid', checkedAt: now, reason: problem };
  // Same id from another route (a user's copy installed meanwhile) → still no duplicate.
  const sameId = addonStore.getState().installed.find((a) => a.manifest.id === result.manifest.id && a.origin !== 'lumio');
  if (sameId) return { state: 'provided-by-user', transportUrl: sameId.transportUrl, manifestId: sameId.manifest.id, checkedAt: now };
  if (existing) addonActions.replaceService(existing.transportUrl, spec.manifestUrl, result.manifest); // package moved to a new URL
  else addonActions.addService(spec.manifestUrl, result.manifest);
  log.info(`service ${spec.key} ready (${result.manifest.id})`);
  return { state: 'installed', transportUrl: spec.manifestUrl, manifestId: result.manifest.id, checkedAt: now };
}

let running: Promise<Record<string, ServiceStatus>> | null = null;

/**
 * Brings this device in line with the package: adds missing mandatory services, retries
 * unavailable ones, follows URL changes for LUMIO's own copies. Safe to call any number of times;
 * concurrent calls share one run.
 */
export function syncDefaultServices(opts: { pkg?: ServicePackage; inspect?: Inspect; now?: number } = {}): Promise<Record<string, ServiceStatus>> {
  if (running) return running;
  const pkg = opts.pkg ?? DEFAULT_PACKAGE;
  const inspect = opts.inspect ?? inspectAddon;
  const now = opts.now ?? Date.now();
  running = (async () => {
    const out: Record<string, ServiceStatus> = { ...servicesStore.getState().statuses };
    for (const spec of pkg.services) {
      if (spec.level === 'mandatory') out[spec.key] = await ensureService(spec, inspect, now);
      else if (!out[spec.key]) out[spec.key] = { state: spec.manifestUrl ? 'not-added' : 'needs-url', checkedAt: now };
      else if (out[spec.key].state === 'installed' && out[spec.key].transportUrl && !addonActions.isInstalled(out[spec.key].transportUrl!)) out[spec.key] = { state: 'not-added', checkedAt: now };
    }
    servicesStore.setState({ statuses: out, appliedVersion: pkg.packageVersion });
    return out;
  })().finally(() => {
    running = null;
  });
  return running;
}

/** True when the device has not applied this package version yet, or a mandatory service is missing. */
export function needsSync(pkg: ServicePackage = DEFAULT_PACKAGE): boolean {
  const { appliedVersion, statuses } = servicesStore.getState();
  if (appliedVersion !== pkg.packageVersion) return true;
  return pkg.services.some((s) => s.level === 'mandatory' && s.manifestUrl && !['installed', 'provided-by-user'].includes(statuses[s.key]?.state ?? ''));
}

/** The user turns on an optional service (setup or Settings). Verified like the others. */
export async function addOptionalService(key: string, opts: { pkg?: ServicePackage; inspect?: Inspect; now?: number } = {}): Promise<ServiceStatus> {
  const pkg = opts.pkg ?? DEFAULT_PACKAGE;
  const spec = pkg.services.find((s) => s.key === key && s.level === 'optional');
  const now = opts.now ?? Date.now();
  if (!spec) return { state: 'invalid', checkedAt: now, reason: 'unknown service' };
  if (!spec.manifestUrl) return { state: 'needs-url', checkedAt: now };
  const existing = findExisting(spec, servicesStore.getState().statuses[key]?.manifestId);
  let status: ServiceStatus;
  if (existing) status = { state: existing.origin === 'lumio' ? 'installed' : 'provided-by-user', transportUrl: existing.transportUrl, manifestId: existing.manifest.id, checkedAt: now };
  else {
    const result = await (opts.inspect ?? inspectAddon)(spec.manifestUrl);
    if (!result.ok) status = { state: 'unavailable', checkedAt: now, reason: result.errors[0] ?? 'unreachable' };
    else {
      const problem = verifyManifest(spec, result.manifest);
      if (problem) status = { state: 'invalid', checkedAt: now, reason: problem };
      else {
        // Chosen by the user: an ordinary add-on of theirs from now on (removable).
        addonActions.importFromAccount([{ transportUrl: spec.manifestUrl, manifest: result.manifest }]);
        status = { state: 'installed', transportUrl: spec.manifestUrl, manifestId: result.manifest.id, checkedAt: now };
      }
    }
  }
  servicesStore.setState((s) => ({ statuses: { ...s.statuses, [key]: status } }));
  return status;
}
