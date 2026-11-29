import { t } from '../i18n';
import { createStore, is } from './createStore';

/**
 * Experience levels: Standard (default) → Advanced → Expert.
 *
 * Hiding UI is NOT a security boundary. Privileged operations (addon management, manual
 * source selection, diagnostics) call `requireLevel()` themselves, so they are refused even
 * if a hidden screen is reached directly. Raising the level requires the optional PIN.
 * Changing level never touches addons, library, account or progress data.
 */

export type ExperienceLevel = 'standard' | 'advanced' | 'expert';
const ORDER: ExperienceLevel[] = ['standard', 'advanced', 'expert'];

export function levelAtLeast(level: ExperienceLevel, min: ExperienceLevel) {
  return ORDER.indexOf(level) >= ORDER.indexOf(min);
}

interface ExperienceState {
  level: ExperienceLevel;
  pin: { salt: string; hash: string } | null;
}

export const experienceStore = createStore<ExperienceState>(
  { level: 'standard', pin: null },
  {
    persist: {
      key: 'experience',
      version: 1,
      pick: (s) => s,
      restore: (raw) => {
        if (!is.record(raw)) return null;
        const level = ORDER.includes(raw.level as ExperienceLevel) ? (raw.level as ExperienceLevel) : 'standard';
        const pin = is.record(raw.pin) && is.string(raw.pin.salt) && is.string(raw.pin.hash) ? { salt: raw.pin.salt, hash: raw.pin.hash } : null;
        return { level, pin };
      },
    },
  },
);

export class PermissionError extends Error {
  constructor(readonly required: ExperienceLevel) {
    super(t('experience.error.required', { level: t(`experience.${required}.name`) }));
    this.name = 'PermissionError';
  }
}

export function requireLevel(min: ExperienceLevel) {
  if (!levelAtLeast(experienceStore.getState().level, min)) throw new PermissionError(min);
}

export const selectLevel = (s: ExperienceState) => s.level;
export const selectIsAdvanced = (s: ExperienceState) => levelAtLeast(s.level, 'advanced');
export const selectIsExpert = (s: ExperienceState) => s.level === 'expert';
export const selectHasPin = (s: ExperienceState) => s.pin !== null;

/* ---------------------------------------------------------------- PIN */

export const PIN_LENGTH = 4;
const MAX_FAILED = 5;
const LOCKOUT_MS = 60_000;
let failed = 0;
let lockedUntil = 0;

function toHex(buf: ArrayBuffer) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function pinSupported(): boolean {
  return typeof crypto !== 'undefined' && !!crypto.subtle && typeof crypto.getRandomValues === 'function';
}

async function hashPin(pin: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`lumio-pin:${salt}:${pin}`);
  return toHex(await crypto.subtle.digest('SHA-256', data));
}

export function isValidPinFormat(pin: string) {
  return new RegExp(`^\\d{${PIN_LENGTH}}$`).test(pin);
}

export async function setPin(pin: string) {
  requireLevel('advanced');
  if (!isValidPinFormat(pin)) throw new Error(t('pin.error.format', { length: PIN_LENGTH }));
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const salt = toHex(saltBytes.buffer);
  experienceStore.setState({ pin: { salt, hash: await hashPin(pin, salt) } });
}

export async function removePin(currentPin: string): Promise<boolean> {
  requireLevel('advanced');
  if (!(await verifyPin(currentPin))) return false;
  experienceStore.setState({ pin: null });
  return true;
}

export type PinResult = { ok: true } | { ok: false; reason: 'wrong' | 'locked'; retryInSec?: number };

export async function checkPin(pin: string, now = Date.now()): Promise<PinResult> {
  const stored = experienceStore.getState().pin;
  if (!stored) return { ok: true };
  if (now < lockedUntil) return { ok: false, reason: 'locked', retryInSec: Math.ceil((lockedUntil - now) / 1000) };
  const ok = (await hashPin(pin, stored.salt)) === stored.hash;
  if (ok) {
    failed = 0;
    return { ok: true };
  }
  failed++;
  if (failed >= MAX_FAILED) {
    failed = 0;
    lockedUntil = now + LOCKOUT_MS;
    return { ok: false, reason: 'locked', retryInSec: LOCKOUT_MS / 1000 };
  }
  return { ok: false, reason: 'wrong' };
}

async function verifyPin(pin: string) {
  return (await checkPin(pin)).ok;
}

/** Change level. Raising the level requires the PIN when one is set; lowering never does. */
export async function setLevel(level: ExperienceLevel, pin?: string): Promise<PinResult> {
  const current = experienceStore.getState().level;
  const raising = ORDER.indexOf(level) > ORDER.indexOf(current);
  if (raising && experienceStore.getState().pin) {
    const r = await checkPin(pin ?? '');
    if (!r.ok) return r;
  }
  experienceStore.setState({ level });
  return { ok: true };
}

/** Test helper. */
export function resetPinLockout() {
  failed = 0;
  lockedUntil = 0;
}
