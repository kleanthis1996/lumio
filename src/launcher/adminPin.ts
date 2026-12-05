import { createStore, is } from '../stores/createStore';

/**
 * The device owner's administrator PIN for LUMIO Launcher Mode (docs/LUMIO_LAUNCHER_MODE.md).
 *
 * - No default PIN: the first time, the owner sets one (4–8 digits, entered twice).
 * - Never stored in plain text: PBKDF2-SHA-256 with a random 16-byte salt and 150 000 rounds.
 * - Never logged.
 * - Wrong PINs: after 3 in a row a short wait (30 s, doubling, at most 5 minutes). It is never a
 *   permanent lock: the wait always ends, and the owner can always clear LUMIO's data from
 *   Android Settings or with ADB (which also removes the PIN), see the recovery section.
 */

export interface StoredPin {
  salt: string;
  hash: string;
  iterations: number;
}

interface PinState {
  pin: StoredPin | null;
  failures: number;
  /** Epoch ms until which no attempt is accepted. */
  waitUntil: number;
}

export const PIN_MIN = 4;
export const PIN_MAX = 8;
export const PIN_ROUNDS = 150_000;
const FREE_ATTEMPTS = 3;
const FIRST_WAIT_MS = 30_000;
const MAX_WAIT_MS = 5 * 60_000;

export const adminPinStore = createStore<PinState>(
  { pin: null, failures: 0, waitUntil: 0 },
  {
    persist: {
      key: 'admin-pin',
      version: 1,
      pick: (s) => s,
      restore: (raw) => {
        if (!is.record(raw)) return null;
        const p = raw.pin;
        const pin =
          is.record(p) && is.string(p.salt) && is.string(p.hash) && typeof p.iterations === 'number' && p.iterations >= 10_000
            ? { salt: p.salt, hash: p.hash, iterations: p.iterations }
            : null;
        const failures = typeof raw.failures === 'number' && raw.failures >= 0 ? Math.min(raw.failures, 50) : 0;
        // A stored wait can never exceed the maximum (a wrong clock must not lock the owner out).
        const waitUntil = typeof raw.waitUntil === 'number' ? Math.min(raw.waitUntil, Date.now() + MAX_WAIT_MS) : 0;
        return { pin, failures, waitUntil };
      },
    },
  },
);

export const validPinFormat = (pin: string) => new RegExp(`^\\d{${PIN_MIN},${PIN_MAX}}$`).test(pin);

const toHex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function derivePin(pin: string, salt: string, iterations = PIN_ROUNDS): Promise<string> {
  const subtle = globalThis.crypto.subtle;
  const key = await subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(`lumio-admin:${salt}`), iterations }, key, 256);
  return toHex(bits);
}

/** Constant-time comparison of two hex strings. */
function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const hasAdminPin = () => adminPinStore.getState().pin !== null;

/** Sets (or replaces) the PIN. Callers must already be authorised when replacing one. */
export async function setAdminPin(pin: string): Promise<void> {
  if (!validPinFormat(pin)) throw new Error('PIN must be 4–8 digits');
  const saltBytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(saltBytes);
  const salt = toHex(saltBytes.buffer);
  adminPinStore.setState({ pin: { salt, hash: await derivePin(pin, salt), iterations: PIN_ROUNDS }, failures: 0, waitUntil: 0 });
}

/** Milliseconds left before another attempt is accepted (0 = now). */
export function pinWaitLeft(now = Date.now()): number {
  return Math.max(0, adminPinStore.getState().waitUntil - now);
}

export function waitAfter(failures: number): number {
  if (failures < FREE_ATTEMPTS) return 0;
  return Math.min(MAX_WAIT_MS, FIRST_WAIT_MS * 2 ** (failures - FREE_ATTEMPTS));
}

export type PinCheck = { ok: true } | { ok: false; reason: 'wait'; waitMs: number } | { ok: false; reason: 'wrong'; waitMs: number } | { ok: false; reason: 'no-pin' };

export async function checkAdminPin(pin: string, now = Date.now()): Promise<PinCheck> {
  const { pin: stored, failures } = adminPinStore.getState();
  if (!stored) return { ok: false, reason: 'no-pin' };
  const left = pinWaitLeft(now);
  if (left > 0) return { ok: false, reason: 'wait', waitMs: left };
  const ok = validPinFormat(pin) && sameHex(await derivePin(pin, stored.salt, stored.iterations), stored.hash);
  if (ok) {
    adminPinStore.setState({ failures: 0, waitUntil: 0 });
    return { ok: true };
  }
  const next = failures + 1;
  const waitMs = waitAfter(next);
  adminPinStore.setState({ failures: next, waitUntil: waitMs ? now + waitMs : 0 });
  return { ok: false, reason: 'wrong', waitMs };
}

/* --------------------------------------------------------------- the open administrator session */

/** Authorised until LUMIO restarts, the menu is left, or 5 minutes pass (in memory only). */
let sessionUntil = 0;
const SESSION_MS = 5 * 60_000;

export function startAdminSession(now = Date.now()) {
  sessionUntil = now + SESSION_MS;
}
export function endAdminSession() {
  sessionUntil = 0;
}
export const adminSessionActive = (now = Date.now()) => now < sessionUntil;
