/**
 * Live messages between the devices of one LUMIO account ("Play on TV"), over the LUMIO cloud's
 * Realtime service (Supabase Realtime, Phoenix channel protocol as used by its official client):
 * one private channel per account, `account:<user id>`; the database lets only that account read
 * or write it (cloud/supabase/migrations: cast_read / cast_write). Messages are small JSON and are
 * checked by the receiver (src/cloud/cast.ts); nothing received is ever run.
 */

export interface SocketLike {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

export interface RealtimeOptions {
  /** https://<project>.supabase.co */
  url: string;
  apiKey: string;
  /** e.g. `account:<uid>` */
  topic: string;
  /** A valid access token (refreshed by the cloud client). */
  token: () => Promise<string>;
  onBroadcast: (event: string, payload: Record<string, unknown>) => void;
  onStatus?: (status: 'connecting' | 'joined' | 'closed' | 'error') => void;
  createSocket?: (url: string) => SocketLike;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

const HEARTBEAT_MS = 25_000;
const OPEN = 1;

export function realtimeSocketUrl(httpsUrl: string, apiKey: string): string {
  const base = httpsUrl.replace(/^https:\/\//, 'wss://').replace(/\/+$/, '');
  return `${base}/realtime/v1/websocket?apikey=${encodeURIComponent(apiKey)}&vsn=1.0.0`;
}

export class RealtimeChannel {
  private socket: SocketLike | null = null;
  private ref = 0;
  private joinRef = '';
  private heartbeat: unknown = null;
  private retry: unknown = null;
  private attempts = 0;
  private closed = false;
  private readonly set: (fn: () => void, ms: number) => unknown;
  private readonly clear: (t: unknown) => void;

  constructor(private readonly o: RealtimeOptions) {
    this.set = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clear = o.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  }

  private get fullTopic() {
    return `realtime:${this.o.topic}`;
  }

  connect() {
    this.closed = false;
    this.o.onStatus?.('connecting');
    const create = this.o.createSocket ?? ((u: string) => new globalThis.WebSocket(u) as unknown as SocketLike);
    let socket: SocketLike;
    try {
      socket = create(realtimeSocketUrl(this.o.url, this.o.apiKey));
    } catch {
      return this.scheduleReconnect();
    }
    this.socket = socket;
    socket.onopen = () => void this.join();
    socket.onmessage = (ev) => this.receive(ev.data);
    socket.onerror = () => this.o.onStatus?.('error');
    socket.onclose = () => {
      this.stopHeartbeat();
      if (this.socket === socket) this.socket = null;
      this.o.onStatus?.('closed');
      if (!this.closed) this.scheduleReconnect();
    };
  }

  close() {
    this.closed = true;
    this.stopHeartbeat();
    if (this.retry) this.clear(this.retry);
    this.retry = null;
    const s = this.socket;
    this.socket = null;
    try {
      s?.close();
    } catch {
      /* already closed */
    }
  }

  /** Sends a message to the other devices of the account (the sender does not receive it). */
  send(event: string, payload: Record<string, unknown>): boolean {
    if (!this.socket || this.socket.readyState !== OPEN || !this.joinRef) return false;
    this.push(this.fullTopic, 'broadcast', { type: 'broadcast', event, payload }, this.joinRef);
    return true;
  }

  /** A fresh access token after the cloud client refreshed it. */
  updateToken(token: string) {
    if (this.joinRef) this.push(this.fullTopic, 'access_token', { access_token: token }, this.joinRef);
  }

  private push(topic: string, event: string, payload: unknown, joinRef?: string) {
    const ref = String(++this.ref);
    try {
      this.socket?.send(JSON.stringify({ topic, event, payload, ref, ...(joinRef ? { join_ref: joinRef } : {}) }));
    } catch {
      /* the close handler reconnects */
    }
    return ref;
  }

  private async join() {
    let token: string;
    try {
      token = await this.o.token();
    } catch {
      this.o.onStatus?.('error');
      this.socket?.close();
      return;
    }
    this.joinRef = String(this.ref + 1);
    this.push(
      this.fullTopic,
      'phx_join',
      { config: { broadcast: { ack: false, self: false }, presence: { key: '' }, postgres_changes: [], private: true }, access_token: token },
      this.joinRef,
    );
    this.startHeartbeat();
  }

  private receive(data: unknown) {
    if (typeof data !== 'string' || data.length > 64_000) return;
    let msg: { topic?: unknown; event?: unknown; payload?: unknown; ref?: unknown };
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object' || msg.topic !== this.fullTopic) return;
    const payload = msg.payload && typeof msg.payload === 'object' ? (msg.payload as Record<string, unknown>) : {};
    if (msg.event === 'phx_reply' && msg.ref === this.joinRef) {
      if (payload.status === 'ok') {
        this.attempts = 0;
        this.o.onStatus?.('joined');
      } else {
        this.o.onStatus?.('error');
        this.socket?.close();
      }
      return;
    }
    if (msg.event === 'phx_error' || msg.event === 'phx_close') {
      this.socket?.close();
      return;
    }
    if (msg.event === 'broadcast' && typeof payload.event === 'string' && payload.payload && typeof payload.payload === 'object' && !Array.isArray(payload.payload)) {
      this.o.onBroadcast(payload.event, payload.payload as Record<string, unknown>);
    }
  }

  private startHeartbeat() {
    if (this.heartbeat) this.clear(this.heartbeat);
    const beat = () => {
      this.push('phoenix', 'heartbeat', {});
      this.heartbeat = this.set(beat, HEARTBEAT_MS);
    };
    this.heartbeat = this.set(beat, HEARTBEAT_MS);
  }

  /** Connection gone: no keep-alive, and the channel must be joined again. */
  private stopHeartbeat() {
    if (this.heartbeat) this.clear(this.heartbeat);
    this.heartbeat = null;
    this.joinRef = '';
  }

  private scheduleReconnect() {
    if (this.closed || this.retry) return;
    const delay = Math.min(30_000, 1000 * 2 ** this.attempts++);
    this.retry = this.set(() => {
      this.retry = null;
      this.connect();
    }, delay);
  }
}
