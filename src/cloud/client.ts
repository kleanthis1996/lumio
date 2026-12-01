/**
 * LUMIO cloud client: sign-in with the Stremio session, token refresh, and the few database
 * calls LUMIO makes. Plain fetch (no SDK), so the same file runs on the TVs and, through
 * JavaScriptCore, on iOS. Tokens are kept only in the storage the platform hands in (Keychain on
 * iOS) and are never logged or put in error messages.
 */

export interface CloudSession {
  access_token: string;
  refresh_token: string;
  /** Seconds since 1970. */
  expires_at: number;
  user_id: string;
}

export interface SessionStorage {
  load(): CloudSession | null;
  save(session: CloudSession | null): void;
}

export class CloudError extends Error {
  constructor(
    readonly code: 'not_configured' | 'signed_out' | 'stremio_session_invalid' | 'network' | 'refused' | 'server',
    message: string = code,
  ) {
    super(message);
  }
}

export interface CloudOptions {
  url: string;
  anonKey: string;
  storage: SessionStorage;
  fetch?: typeof fetch;
  now?: () => number;
}

/** A request timeout where the platform has one (JavaScriptCore on iOS may not). */
function timeoutSignal(ms: number): AbortSignal | undefined {
  const g = globalThis as unknown as { AbortSignal?: { timeout?: (ms: number) => AbortSignal } };
  return typeof g.AbortSignal?.timeout === 'function' ? g.AbortSignal.timeout(ms) : undefined;
}

const isSession = (v: unknown): v is CloudSession =>
  !!v && typeof v === 'object' && typeof (v as CloudSession).access_token === 'string' && typeof (v as CloudSession).refresh_token === 'string' && typeof (v as CloudSession).expires_at === 'number' && typeof (v as CloudSession).user_id === 'string';

export class CloudClient {
  private readonly f: typeof fetch;
  private readonly now: () => number;
  private refreshing: Promise<CloudSession> | null = null;

  constructor(private readonly o: CloudOptions) {
    this.f = o.fetch ?? ((...a) => globalThis.fetch(...a));
    this.now = o.now ?? Date.now;
  }

  get signedIn(): boolean {
    return !!this.o.storage.load();
  }

  get userId(): string | null {
    return this.o.storage.load()?.user_id ?? null;
  }

  /** Signs in with the Stremio session the device already has. */
  async signInWithStremio(authKey: string): Promise<CloudSession> {
    const r = await this.call(`${this.o.url}/functions/v1/stremio-signin`, { method: 'POST', body: JSON.stringify({ authKey }) }, false);
    const body: unknown = await r.json().catch(() => null);
    if (r.status === 401) throw new CloudError('stremio_session_invalid');
    if (!r.ok || !isSession(body)) throw new CloudError('server');
    this.o.storage.save(body);
    return body;
  }

  signOut() {
    this.o.storage.save(null);
  }

  /** A valid access token, refreshed a minute before it expires. */
  async token(): Promise<string> {
    const s = this.o.storage.load();
    if (!s) throw new CloudError('signed_out');
    if (s.expires_at * 1000 - this.now() > 60_000) return s.access_token;
    this.refreshing ??= this.refresh(s).finally(() => (this.refreshing = null));
    return (await this.refreshing).access_token;
  }

  private async refresh(s: CloudSession): Promise<CloudSession> {
    const r = await this.call(`${this.o.url}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', body: JSON.stringify({ refresh_token: s.refresh_token }) }, false);
    const body = (await r.json().catch(() => null)) as { access_token?: string; refresh_token?: string; expires_at?: number; user?: { id?: string } } | null;
    if (r.status === 400 || r.status === 401) {
      this.o.storage.save(null);
      throw new CloudError('signed_out');
    }
    if (!r.ok || !body?.access_token || !body.refresh_token) throw new CloudError('server');
    const next: CloudSession = { access_token: body.access_token, refresh_token: body.refresh_token, expires_at: body.expires_at ?? Math.floor(this.now() / 1000) + 3600, user_id: body.user?.id ?? s.user_id };
    this.o.storage.save(next);
    return next;
  }

  /** Calls a database function (`/rest/v1/rpc/<name>`). */
  async rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const r = await this.call(`${this.o.url}/rest/v1/rpc/${encodeURIComponent(name)}`, { method: 'POST', body: JSON.stringify(args) });
    return this.json<T>(r);
  }

  /** Reads rows (`/rest/v1/<table>?<query>`); the query is built by the caller from fixed parts. */
  async select<T>(table: string, query: string): Promise<T[]> {
    const r = await this.call(`${this.o.url}/rest/v1/${encodeURIComponent(table)}?${query}`, { method: 'GET' });
    return this.json<T[]>(r);
  }

  async insert<T>(table: string, row: Record<string, unknown>): Promise<T> {
    const r = await this.call(`${this.o.url}/rest/v1/${encodeURIComponent(table)}`, { method: 'POST', body: JSON.stringify(row), headers: { prefer: 'return=representation' } });
    return (await this.json<T[]>(r))[0];
  }

  /** Changes one row (`PATCH /rest/v1/<table>?id=eq.<id>`); row-level security limits it to the account's own rows. */
  async update(table: string, id: string, values: Record<string, unknown>): Promise<void> {
    const r = await this.call(`${this.o.url}/rest/v1/${encodeURIComponent(table)}?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(values) });
    if (r.status === 401 || r.status === 403) throw new CloudError('refused');
    if (!r.ok) throw new CloudError('server', `HTTP ${r.status}`);
  }

  private async json<T>(r: Response): Promise<T> {
    if (r.status === 401 || r.status === 403) throw new CloudError('refused');
    if (!r.ok) throw new CloudError('server', `HTTP ${r.status}`);
    return (await r.json()) as T;
  }

  private async call(url: string, init: { method: string; body?: string; headers?: Record<string, string> }, auth = true): Promise<Response> {
    if (!this.o.url || !this.o.anonKey) throw new CloudError('not_configured');
    const headers: Record<string, string> = { apikey: this.o.anonKey, 'content-type': 'application/json', ...init.headers };
    if (auth) headers.authorization = `Bearer ${await this.token()}`;
    try {
      return await this.f(url, { method: init.method, body: init.body, headers, credentials: 'omit', referrerPolicy: 'no-referrer', signal: timeoutSignal(15_000) });
    } catch {
      throw new CloudError('network');
    }
  }
}
