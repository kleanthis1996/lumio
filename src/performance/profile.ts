/**
 * Device capability detection → performance tier.
 *
 * LUMIO runs on everything from 1 GB Android TV sticks to fast Google TV boxes and Smart TVs,
 * so nothing here assumes one device. Signals come from the Android host when it exists (exact
 * RAM, low-RAM flag, per-app memory class, CPU cores, display refresh rates, hardware decoders)
 * and otherwise from the browser (navigator.deviceMemory / hardwareConcurrency, measured refresh
 * rate). Unknown signals never push a device down: with no evidence the tier is "mid".
 *
 * The tier only changes *how much* LUMIO does at once (image sizes, rows rendered, request
 * concurrency, decorative effects). Every feature works on every tier.
 */

export type PerfTier = 'low' | 'mid' | 'high';

export interface DeviceSignals {
  source: 'native' | 'browser';
  /** Total device RAM in GB (native: exact; browser: navigator.deviceMemory, rounded and capped at 8). */
  memoryGb?: number;
  /** Android ActivityManager.isLowRamDevice(). */
  lowRamDevice?: boolean;
  /** Android per-app heap budget (ActivityManager.memoryClass), MB. */
  memoryClassMb?: number;
  cores?: number;
  /** Highest refresh rate the display supports, Hz. */
  refreshHz?: number;
  /** Largest video height with a hardware decoder (native only). */
  maxHwDecodeHeight?: number;
  sdkInt?: number;
  model?: string;
  saveData?: boolean;
}

export interface TierDecision {
  tier: PerfTier;
  reasons: string[];
}

export function classifyDevice(s: DeviceSignals): TierDecision {
  const low: string[] = [];
  if (s.lowRamDevice) low.push('Android low-RAM device');
  if (s.memoryGb !== undefined && s.memoryGb <= 1.5) low.push(`${s.memoryGb} GB RAM`);
  if (s.memoryClassMb !== undefined && s.memoryClassMb <= 128) low.push(`app memory budget ${s.memoryClassMb} MB`);
  if (s.cores !== undefined && s.cores <= 2) low.push(`${s.cores} CPU cores`);
  if (s.saveData) low.push('data saver on');
  if (low.length) return { tier: 'low', reasons: low };

  const memHigh = s.memoryGb !== undefined && s.memoryGb >= 4;
  const coresHigh = s.cores !== undefined && s.cores >= 6;
  const classOk = s.memoryClassMb === undefined || s.memoryClassMb >= 256;
  if (memHigh && coresHigh && classOk) return { tier: 'high', reasons: [`${s.memoryGb} GB RAM`, `${s.cores} CPU cores`] };

  const reasons: string[] = [];
  if (s.memoryGb !== undefined) reasons.push(`${s.memoryGb} GB RAM`);
  if (s.cores !== undefined) reasons.push(`${s.cores} CPU cores`);
  if (!reasons.length) reasons.push('no hardware information: balanced defaults');
  return { tier: 'mid', reasons };
}

const finitePositive = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= max ? v : undefined);

/** Validates the device profile JSON the Android host reports (LumioNative.getDeviceProfile). */
export function parseNativeProfile(json: string): DeviceSignals | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const totalMb = finitePositive(r.totalRamMb, 1 << 20);
  const rates = Array.isArray(r.refreshRates) ? r.refreshRates.filter((x): x is number => typeof x === 'number' && x > 0 && x <= 480) : [];
  return {
    source: 'native',
    memoryGb: totalMb !== undefined ? Math.round((totalMb / 1024) * 10) / 10 : undefined,
    lowRamDevice: r.lowRamDevice === true,
    memoryClassMb: finitePositive(r.memoryClassMb, 1 << 16),
    cores: finitePositive(r.cpuCores, 256),
    refreshHz: rates.length ? Math.max(...rates) : undefined,
    maxHwDecodeHeight: finitePositive(r.maxHwDecodeHeight, 8640),
    sdkInt: finitePositive(r.sdkInt, 100),
    model: typeof r.model === 'string' ? r.model.slice(0, 60) : undefined,
  };
}

/** Browser signals. Cheap and synchronous; the refresh rate is measured separately. */
export function browserSignals(nav: Partial<Navigator> & { deviceMemory?: number; connection?: { saveData?: boolean } } = navigator): DeviceSignals {
  return {
    source: 'browser',
    memoryGb: finitePositive(nav.deviceMemory, 1024),
    cores: finitePositive(nav.hardwareConcurrency, 256),
    saveData: nav.connection?.saveData === true,
  };
}

/** Estimate the display refresh rate from ~24 animation frames (one-off, ~0.4 s, at idle). */
export function measureRefreshRate(frames = 24): Promise<number | undefined> {
  if (typeof requestAnimationFrame !== 'function') return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const stamps: number[] = [];
    const step = (t: number) => {
      stamps.push(t);
      if (stamps.length <= frames) requestAnimationFrame(step);
      else {
        const deltas = stamps.slice(1).map((v, i) => v - stamps[i]).sort((a, b) => a - b);
        const median = deltas[Math.floor(deltas.length / 2)];
        resolve(median > 0 ? snapRefresh(1000 / median) : undefined);
      }
    };
    requestAnimationFrame(step);
  });
}

/** Round a measured rate to the common display rates (24/30/50/60/90/120/144). */
export function snapRefresh(hz: number): number {
  const common = [24, 30, 50, 60, 90, 120, 144];
  return common.reduce((best, c) => (Math.abs(c - hz) < Math.abs(best - hz) ? c : best), common[0]);
}
