import { resourceNames } from '../integrations/stremio/addons/manifest';
import type { MessageKey } from '../i18n';
import { addonStore } from '../stores/addons';
import { createStore, is } from '../stores/createStore';
import { syncDefaultServices, type ServiceStatus } from './serviceManager';

/**
 * "Preparing your LUMIO": the first-run setup after an account is created or signed in to.
 * Every step reports what really happened — a step is shown as done only after its operation
 * succeeded; nothing is simulated and there is no percentage. No step can hang: each has a time limit.
 *
 * Essential: something to browse (a catalog service). Without it the user gets Retry,
 * troubleshooting help, Continue with limited functionality, or Sign out.
 * Not essential: the cloud account, stream sources and subtitle services — missing ones are reported
 * honestly as warnings and setup continues.
 */

export const SETUP_VERSION = 1;

export type SetupStepId = 'account' | 'connect' | 'catalog' | 'streams' | 'subtitles' | 'finish';
export type SetupStepState = 'pending' | 'running' | 'done' | 'warning' | 'failed' | 'skipped';

export interface SetupStep {
  id: SetupStepId;
  state: SetupStepState;
  /** Short explanation for warnings and failures. */
  detail?: MessageKey;
}

export const SETUP_STEPS: { id: SetupStepId; label: MessageKey }[] = [
  { id: 'account', label: 'setup.step.account' },
  { id: 'connect', label: 'setup.step.connect' },
  { id: 'catalog', label: 'setup.step.catalog' },
  { id: 'streams', label: 'setup.step.streams' },
  { id: 'subtitles', label: 'setup.step.subtitles' },
  { id: 'finish', label: 'setup.step.finish' },
];

export interface SetupInput {
  /** Result of the LUMIO cloud sign-in: true / false, or undefined when no cloud is configured. */
  cloudSignedIn: boolean | undefined;
  /** The subtitle languages were saved (always true once the language step was passed). */
  subtitlesSaved: boolean;
}

export interface SetupDeps {
  sync: () => Promise<Record<string, ServiceStatus>>;
  /** Resource names provided by the enabled add-ons (catalog, meta, stream, subtitles…). */
  provided: () => Set<string>;
  timeoutMs: number;
}

const defaultDeps = (): SetupDeps => ({
  sync: () => syncDefaultServices(),
  provided: () => new Set(addonStore.getState().installed.filter((a) => a.enabled).flatMap((a) => resourceNames(a.manifest))),
  timeoutMs: 30_000,
});

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | 'timeout'> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve('timeout'), ms);
    p.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e: unknown) => (clearTimeout(timer), reject(e)),
    );
  });
}

export interface SetupResult {
  steps: SetupStep[];
  /** False when the essential step failed. */
  ok: boolean;
}

export async function runSetup(input: SetupInput, onStep: (steps: SetupStep[]) => void = () => undefined, deps: SetupDeps = defaultDeps()): Promise<SetupResult> {
  const steps: SetupStep[] = SETUP_STEPS.map(({ id }) => ({ id, state: 'pending' }));
  const set = (id: SetupStepId, state: SetupStepState, detail?: MessageKey) => {
    const i = steps.findIndex((s) => s.id === id);
    steps[i] = { id, state, ...(detail ? { detail } : {}) };
    onStep(steps.map((s) => ({ ...s })));
  };

  // 1. The account exists (created or signed in to) before setup starts.
  set('account', 'done');

  // 2. LUMIO cloud: profiles, library and preferences across devices.
  if (input.cloudSignedIn === undefined) set('connect', 'skipped', 'setup.detail.noCloud');
  else set('connect', input.cloudSignedIn ? 'done' : 'warning', input.cloudSignedIn ? undefined : 'setup.detail.cloudLater');

  // 3. Movies and series: LUMIO's mandatory services (verified, never duplicated).
  set('catalog', 'running');
  let synced: Record<string, ServiceStatus> | 'timeout' | null = null;
  try {
    synced = await withTimeout(deps.sync(), deps.timeoutMs);
  } catch {
    synced = null;
  }
  const provided = deps.provided();
  const browsable = provided.has('catalog') && provided.has('meta');
  if (browsable) set('catalog', 'done');
  else set('catalog', 'failed', synced === 'timeout' ? 'setup.detail.slow' : 'setup.detail.noCatalog');

  // 4. Stream sources: only what is really installed counts; LUMIO never claims a title will play.
  set('streams', provided.has('stream') ? 'done' : 'warning', provided.has('stream') ? undefined : 'setup.detail.noStreams');

  // 5. Subtitles: the languages are saved; a subtitle service must exist to find any.
  if (!input.subtitlesSaved) set('subtitles', 'skipped');
  else set('subtitles', provided.has('subtitles') ? 'done' : 'warning', provided.has('subtitles') ? undefined : 'setup.detail.noSubtitles');

  // 6. Done (with whatever could be prepared).
  if (browsable) {
    setupStore.setState({ completedVersion: SETUP_VERSION, completedAt: Date.now() });
    set('finish', 'done');
  } else set('finish', 'failed');
  return { steps, ok: browsable };
}

/** Which setup version this device completed (re-running setup is safe: nothing is duplicated or reset). */
export const setupStore = createStore<{ completedVersion: number; completedAt: number }>(
  { completedVersion: 0, completedAt: 0 },
  {
    persist: {
      key: 'setup',
      version: 1,
      pick: (s) => s,
      restore: (raw) => (is.record(raw) && is.number(raw.completedVersion) && is.number(raw.completedAt) ? { completedVersion: raw.completedVersion, completedAt: raw.completedAt } : null),
    },
  },
);
