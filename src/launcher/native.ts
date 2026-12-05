import { parseCompatibilityReport, type CompatibilityReport } from './compatibility';

/**
 * Launcher Mode calls into the Android host (android/…/launcher, LumioBridge). Present only in
 * the Android TV app, and only on hosts new enough to have them: everything checks first.
 */
interface LauncherBridge {
  launcherStatus(): string;
  setLauncherMode(enabled: boolean): boolean;
  chooseDefaultHome(): string;
  openOtherHome(): boolean;
  openSystemSettings(target: string): boolean;
  restartApp(): void;
}

export type SettingsTarget = 'settings' | 'wifi' | 'bluetooth' | 'apps' | 'storage' | 'network' | 'about' | 'this-app';

function bridge(target: object = globalThis): Partial<LauncherBridge> | null {
  const b = (target as { LumioNative?: Partial<LauncherBridge> }).LumioNative;
  return b && typeof b.launcherStatus === 'function' ? b : null;
}

/** This device can use Launcher Mode (the Android TV app with a Launcher-capable host). */
export const launcherAvailable = (target?: object) => bridge(target) !== null;

export function launcherStatus(target?: object): CompatibilityReport | null {
  try {
    const json = bridge(target)?.launcherStatus?.();
    return typeof json === 'string' ? parseCompatibilityReport(json) : null;
  } catch {
    return null;
  }
}

const call = <T>(fn: (b: Partial<LauncherBridge>) => T, fallback: T, target?: object): T => {
  const b = bridge(target);
  if (!b) return fallback;
  try {
    return fn(b);
  } catch {
    return fallback;
  }
};

export const setLauncherMode = (enabled: boolean, target?: object) => call((b) => b.setLauncherMode?.(enabled) === true, false, target);
export const chooseDefaultHome = (target?: object) => call((b) => { const r = b.chooseDefaultHome?.(); return r === 'home-settings' || r === 'chooser' ? r : 'none'; }, 'none' as 'home-settings' | 'chooser' | 'none', target);
export const openOtherHome = (target?: object) => call((b) => b.openOtherHome?.() === true, false, target);
export const openSystemSettings = (t: SettingsTarget, target?: object) => call((b) => b.openSystemSettings?.(t) === true, false, target);
export const restartApp = (target?: object) => call((b) => void b.restartApp?.(), undefined, target);
