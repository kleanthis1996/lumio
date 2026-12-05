/**
 * Device compatibility for LUMIO Launcher Mode. The Android host measures the device
 * (DeviceCompatibilityManager.kt); this file validates that report and decides, from
 * capabilities first, which compatibility profile applies and what to tell the owner.
 *
 * Profiles only add notes; there is one launcher for every device. Nothing here claims a device
 * works: tested devices are listed in docs/LUMIO_DEVICE_COMPATIBILITY.md.
 */

export interface HomeApp {
  package: string;
  label: string;
  system: boolean;
  self: boolean;
  default: boolean;
}

export interface CompatibilityReport {
  manufacturer: string;
  brand: string;
  model: string;
  androidVersion: string;
  sdk: number;
  leanback: boolean;
  television: boolean;
  microphone: boolean;
  dpad: boolean;
  launcherEnabled: boolean;
  isDefaultHome: boolean;
  homes: HomeApp[];
  settings: Record<string, boolean>;
}

export type ProfileId = 'google-tv' | 'android-tv' | 'xiaomi' | 'nvidia' | 'generic';
export type LauncherState = 'off' | 'on-not-default' | 'on-default';
export type Advice = 'adb-set-home' | 'press-home' | 'home-settings' | 'google-tv-home' | 'not-a-tv' | 'old-android' | 'no-other-home';

const str = (v: unknown, max = 80) => (typeof v === 'string' ? v.slice(0, max) : '');
const bool = (v: unknown) => v === true;

/** Validates the host's JSON; anything malformed becomes a safe default (never throws). */
export function parseCompatibilityReport(json: string): CompatibilityReport | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const homes = Array.isArray(r.homes)
    ? r.homes.slice(0, 20).flatMap((h) =>
        h && typeof h === 'object' ? [{ package: str((h as Record<string, unknown>).package, 200), label: str((h as Record<string, unknown>).label), system: bool((h as Record<string, unknown>).system), self: bool((h as Record<string, unknown>).self), default: bool((h as Record<string, unknown>).default) }] : [],
      )
    : [];
  const settings: Record<string, boolean> = {};
  if (r.settings && typeof r.settings === 'object') for (const [k, v] of Object.entries(r.settings as Record<string, unknown>).slice(0, 20)) settings[k.slice(0, 30)] = v === true;
  return {
    manufacturer: str(r.manufacturer),
    brand: str(r.brand),
    model: str(r.model),
    androidVersion: str(r.androidVersion, 20),
    sdk: typeof r.sdk === 'number' && Number.isFinite(r.sdk) ? r.sdk : 0,
    leanback: bool(r.leanback),
    television: bool(r.television),
    microphone: bool(r.microphone),
    dpad: bool(r.dpad),
    launcherEnabled: bool(r.launcherEnabled),
    isDefaultHome: bool(r.isDefaultHome),
    homes,
    settings,
  };
}

/** Google TV's own home screen (only used to recognise Google TV; nothing is changed). */
const GOOGLE_TV_HOME = 'com.google.android.apps.tv.launcherx';

export function profileOf(r: CompatibilityReport): ProfileId {
  if (r.homes.some((h) => h.package === GOOGLE_TV_HOME)) return 'google-tv';
  const maker = `${r.manufacturer} ${r.brand}`.toLowerCase();
  if (maker.includes('xiaomi')) return 'xiaomi';
  if (maker.includes('nvidia')) return 'nvidia';
  if (r.leanback || r.television) return 'android-tv';
  return 'generic';
}

export function stateOf(r: CompatibilityReport): LauncherState {
  if (!r.launcherEnabled) return 'off';
  return r.isDefaultHome ? 'on-default' : 'on-not-default';
}

/** Android 7 (API 24) and later have `cmd package set-home-activity` for ADB. */
export const ADB_SET_HOME_MIN_SDK = 24;

/** What to show the owner for this device, most useful first. */
export function adviceFor(r: CompatibilityReport): Advice[] {
  const out: Advice[] = [];
  const profile = profileOf(r);
  if (!r.leanback && !r.television) out.push('not-a-tv');
  if (stateOf(r) === 'on-not-default') {
    if (r.settings['home-settings']) out.push('home-settings');
    else out.push('press-home');
    if (profile === 'google-tv') out.push('google-tv-home');
    out.push(r.sdk >= ADB_SET_HOME_MIN_SDK ? 'adb-set-home' : 'old-android');
  }
  if (!r.homes.some((h) => !h.self)) out.push('no-other-home');
  return out;
}

export const ADB_SET_HOME = 'adb shell cmd package set-home-activity app.lumio.tv/.LauncherHome';
