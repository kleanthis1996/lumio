import { onNativeAppEvent } from '../../native/appEvents';

/**
 * Minimal client for the Stremio account API, limited to what LUMIO needs: creating an account
 * (`register`), signing in (`login`), reading the add-on collection (`addonCollectionGet`),
 * `logout`, plus the device-link flow used for "sign in from your phone" (`linkCreate`, `linkRead`).
 *
 * `register` body, as sent by Stremio's own web app (stremio-web src/routes/Intro/Intro.js) and
 * typed in stremio-core (AuthRequest::Register, GDPRConsent):
 *    `{ type: "Register", email, password, gdpr_consent: { tos, privacy, marketing, from } }`,
 *    reply `{ result: { authKey, user } }` (AuthResponse). This is the API Stremio's own apps use;
 *    it is not documented for third-party apps (see docs/LUMIO_ACCOUNT_ARCHITECTURE.md).
 *
 * Source of the request format (not guessed): Stremio's own open-source clients —
 *  - stremio-api-client (apiClient.js): POST `${endpoint}/api/${method}`, JSON body, the reply is
 *    `{ result }` or `{ error }`; default endpoint https://api.strem.io;
 *  - stremio-core (src/types/api/request.rs): bodies
 *    `{ type: "Login", email, password, facebook: false }`,
 *    `{ type: "AddonCollectionGet", authKey, update: true }`, `{ type: "Logout", authKey }`;
 *  - stremio-core link flow (src/types/api/request.rs, response.rs, constants.rs, models/link.rs):
 *    GET https://link.stremio.com/api/v2/create?type=Create → `{ result: { code, link, qrcode } }`,
 *    GET https://link.stremio.com/api/v2/read?type=Read&code=… → `{ result: { authKey } }` once the
 *    user approved the code on another device (the caller repeats the read).
 *
 * Privacy: the password and the session key exist only inside one call; nothing here is logged
 * or stored. On Android the request is made by the native host (no browser CORS involved);
 * in a browser it uses fetch.
 */

export const STREMIO_API = 'https://api.strem.io/api/';
export const STREMIO_LINK_API = 'https://link.stremio.com/api/v2/';
const METHODS = ['login', 'register', 'addonCollectionGet', 'logout', 'linkCreate', 'linkRead'] as const;
export type StremioMethod = (typeof METHODS)[number];

export class StremioApiError extends Error {
  constructor(
    /**
     * credentials: wrong e-mail or password · exists: an account already uses this e-mail ·
     * rejected: the sign-up was refused for another reason · rate-limited: too many attempts ·
     * network · service: anything else. The raw message is for diagnostics only, never shown.
     */
    readonly kind: 'credentials' | 'exists' | 'rejected' | 'rate-limited' | 'network' | 'service',
    message: string,
  ) {
    super(message);
    this.name = 'StremioApiError';
  }
}

/** Sends one request and returns `{ status, body }`. */
export type ApiTransport = (method: StremioMethod, body: Record<string, unknown>, signal?: AbortSignal) => Promise<{ status: number; body: string }>;

const TIMEOUT_MS = 20_000;

export const LINK_CODE = /^[A-Za-z0-9_-]{1,32}$/;

/** GET URL for the link flow, or null for the POST methods. */
export function linkUrl(method: StremioMethod, body: Record<string, unknown>): string | null {
  if (method === 'linkCreate') return `${STREMIO_LINK_API}create?type=Create`;
  if (method === 'linkRead') {
    const code = typeof body.code === 'string' && LINK_CODE.test(body.code) ? body.code : null;
    if (!code) throw new StremioApiError('service', 'Invalid link code');
    return `${STREMIO_LINK_API}read?type=Read&code=${encodeURIComponent(code)}`;
  }
  return null;
}

export const fetchTransport: ApiTransport = async (method, body, signal) => {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  const onAbort = () => ac.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const link = linkUrl(method, body);
    const res = link
      ? await fetch(link, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ac.signal })
      : await fetch(STREMIO_API + method, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          signal: ac.signal,
        });
    return { status: res.status, body: await res.text() };
  } catch {
    throw new StremioApiError('network', 'Could not reach Stremio');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
};

type NativeApiHost = { LumioNative?: { stremioApi?: (requestId: string, method: string, bodyJson: string) => void } };

/** Android host transport: LumioNative.stremioApi → app event { type: "api", requestId, status, body }. */
export function nativeTransport(host: NativeApiHost['LumioNative'] & object): ApiTransport {
  return (method, body, signal) =>
    new Promise((resolve, reject) => {
      const requestId = `api-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const timer = setTimeout(() => done(() => reject(new StremioApiError('network', 'Stremio did not answer in time'))), TIMEOUT_MS + 2000);
      const off = onNativeAppEvent('api', (e) => {
        if (e.requestId !== requestId) return;
        const status = typeof e.status === 'number' ? e.status : 0;
        if (status === 0) done(() => reject(new StremioApiError('network', 'Could not reach Stremio')));
        else done(() => resolve({ status, body: typeof e.body === 'string' ? e.body : '' }));
      });
      const onAbort = () => done(() => reject(new DOMException('Aborted', 'AbortError')));
      signal?.addEventListener('abort', onAbort, { once: true });
      function done(fn: () => void) {
        clearTimeout(timer);
        off();
        signal?.removeEventListener('abort', onAbort);
        fn();
      }
      try {
        host.stremioApi!(requestId, method, JSON.stringify(body));
      } catch {
        done(() => reject(new StremioApiError('network', 'Could not reach Stremio')));
      }
    });
}

export function defaultTransport(): ApiTransport {
  const host = (globalThis as NativeApiHost).LumioNative;
  return host && typeof host.stremioApi === 'function' ? nativeTransport(host) : fetchTransport;
}

/** Parses Stremio's `{ result } | { error }` envelope. */
export function parseEnvelope(status: number, text: string, method: StremioMethod): unknown {
  if (status === 429) throw new StremioApiError('rate-limited', 'Too many requests');
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new StremioApiError('service', `Unexpected reply from Stremio (${status})`);
  }
  const env = json && typeof json === 'object' ? (json as { result?: unknown; error?: unknown }) : {};
  if (env.error) {
    const err = env.error as { message?: unknown; code?: unknown };
    const message = typeof err.message === 'string' ? err.message.slice(0, 200) : 'Stremio returned an error';
    // Login errors are about the e-mail or password (wrong password, unknown user).
    if (method === 'login') throw new StremioApiError('credentials', message);
    // Stremio publishes no list of error codes ({ message, code } only), so a sign-up refusal is
    // read from its message: "already in use" style → exists; anything else → rejected.
    if (method === 'register') throw new StremioApiError(/already|exists?|taken|in use|registered/i.test(message) ? 'exists' : /too many|rate/i.test(message) ? 'rate-limited' : 'rejected', message);
    throw new StremioApiError('service', message);
  }
  if (status !== 200 || env.result === undefined || env.result === null) throw new StremioApiError('service', `Unexpected reply from Stremio (${status})`);
  return env.result;
}

export async function callStremio(transport: ApiTransport, method: StremioMethod, body: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
  if (!METHODS.includes(method)) throw new StremioApiError('service', 'Unsupported request');
  const { status, body: text } = await transport(method, body, signal);
  return parseEnvelope(status, text, method);
}
