/**
 * "Play on TV": the messages a phone or tablet sends to a TV of the same LUMIO account, and what
 * the TV sends back. Every message is checked here before anything happens; a TV only obeys
 * messages addressed to its own device id. (Transport: src/cloud/realtime.ts.)
 */

export const CAST_EVENT = 'cast';
export const STATUS_EVENT = 'tv-status';

export type CastCommand =
  | { cmd: 'play'; to: string; type: 'movie' | 'series'; id: string; videoId: string; at: number; profile?: { id: string; name: string; avatar?: string | null } }
  | { cmd: 'pause' | 'resume' | 'stop' | 'status'; to: string }
  | { cmd: 'seek'; to: string; by: number };

export interface TvStatus {
  from: string;
  state: 'idle' | 'loading' | 'playing' | 'paused' | 'buffering' | 'error';
  metaId?: string;
  videoId?: string;
  title?: string;
  position?: number;
  duration?: number;
}

const ID = /^[\w:.-]{1,200}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const num = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null);

/** The command, if it is valid and addressed to this TV; otherwise null (ignored). */
export function parseCastCommand(raw: unknown, myDeviceId: string): CastCommand | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.to !== 'string' || r.to !== myDeviceId) return null;
  switch (r.cmd) {
    case 'play': {
      if ((r.type !== 'movie' && r.type !== 'series') || typeof r.id !== 'string' || !ID.test(r.id)) return null;
      const videoId = typeof r.videoId === 'string' && ID.test(r.videoId) ? r.videoId : r.id;
      const at = num(r.at, 0, 24 * 3600) ?? 0;
      const p = r.profile && typeof r.profile === 'object' ? (r.profile as Record<string, unknown>) : null;
      const profile =
        p && typeof p.id === 'string' && UUID.test(p.id) && typeof p.name === 'string' && p.name.length <= 40
          ? { id: p.id, name: p.name, avatar: typeof p.avatar === 'string' && p.avatar.length <= 40 ? p.avatar : null }
          : undefined;
      return { cmd: 'play', to: myDeviceId, type: r.type, id: r.id, videoId, at: Math.floor(at), ...(profile ? { profile } : {}) };
    }
    case 'pause':
    case 'resume':
    case 'stop':
    case 'status':
      return { cmd: r.cmd, to: myDeviceId };
    case 'seek': {
      const by = num(r.by, -3600, 3600);
      return by === null ? null : { cmd: 'seek', to: myDeviceId, by };
    }
    default:
      return null;
  }
}
