/**
 * Which TV platform LUMIO runs on, and the few things that differ between them.
 *  - android: the LUMIO Android TV app (WebView + native bridge `LumioNative`).
 *  - webos:   LG webOS TV web app (packaged with appinfo.json, loaded from the TV's file system).
 *  - browser: anything else (development, preview).
 */
export type Platform = 'android' | 'webos' | 'browser';

interface Env {
  userAgent?: string;
  LumioNative?: unknown;
  PalmSystem?: unknown;
  webOSSystem?: unknown;
}

export function detectPlatform(env: Env = { userAgent: globalThis.navigator?.userAgent, ...(globalThis as unknown as Env) }): Platform {
  if (env.LumioNative) return 'android';
  if (env.webOSSystem || env.PalmSystem || /Web0S|webOS/i.test(env.userAgent ?? '')) return 'webos';
  return 'browser';
}

let cached: Platform | null = null;
export function platform(): Platform {
  return (cached ??= detectPlatform());
}
/** Tests only. */
export function setPlatformForTests(p: Platform | null) {
  cached = p;
}

/**
 * Remote keys as names. LG remotes send key codes the browser does not name (Back = 461, the
 * media keys 412–417, 19); Android TV and browsers send standard names.
 */
const CODES: Record<number, string> = {
  461: 'GoBack',
  415: 'MediaPlay',
  19: 'MediaPause',
  413: 'MediaStop',
  412: 'MediaRewind',
  417: 'MediaFastForward',
  10252: 'MediaPlayPause',
};

export function remoteKey(e: { key?: string; keyCode?: number }): string {
  const named = e.key && e.key !== 'Unidentified' ? e.key : '';
  if (e.keyCode && CODES[e.keyCode] && (!named || named === 'Unidentified' || e.keyCode === 461)) return CODES[e.keyCode];
  return named;
}

/** Leaves the app (Back on the Home root). webOS: the app closes itself; elsewhere the host decides. */
export function exitApp(): boolean {
  if (platform() !== 'webos') return false;
  try {
    const w = globalThis as unknown as { webOSSystem?: { close?: () => void }; PalmSystem?: { platformBack?: () => void } };
    if (typeof w.webOSSystem?.close === 'function') w.webOSSystem.close();
    else if (typeof w.PalmSystem?.platformBack === 'function') w.PalmSystem.platformBack();
    else window.close();
    return true;
  } catch {
    return false;
  }
}

/**
 * One call to a webOS system service (luna). Uses the TV's PalmServiceBridge directly, the same
 * mechanism LG's webOSTV.js library wraps. Resolves with the reply, or null when unavailable.
 */
export function lunaCall(uri: string, params: Record<string, unknown>, timeoutMs = 4000): Promise<Record<string, unknown> | null> {
  const Bridge = (globalThis as unknown as { PalmServiceBridge?: new () => { onservicecallback: ((msg: string) => void) | null; call(uri: string, params: string): void } }).PalmServiceBridge;
  if (!Bridge || !/^luna:\/\/[\w.]+\/[\w/]+$/.test(uri)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs);
    try {
      const bridge = new Bridge();
      bridge.onservicecallback = (msg: string) => {
        clearTimeout(timer);
        try {
          const parsed = JSON.parse(msg) as unknown;
          resolve(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null);
        } catch {
          resolve(null);
        }
      };
      bridge.call(uri, JSON.stringify(params));
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}
