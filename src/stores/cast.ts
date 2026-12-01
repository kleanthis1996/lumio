import { goBack, navigate, paths, routerStore } from '../app/router';
import { CAST_EVENT, parseCastCommand, STATUS_EVENT, type CastCommand, type TvStatus } from '../cloud/cast';
import { validAvatar } from '../cloud/avatars';
import { RealtimeChannel, type SocketLike } from '../cloud/realtime';
import { CLOUD_CONFIG, cloudConfigured } from '../config/cloud';
import { platform } from '../platform/platform';
import { cloudClient, cloudStore, ensureDevice, markDeviceOnline, selectProfile } from './cloud';
import { getPlayback, isPlaybackAllocated, playerStore } from './playback';

/**
 * "Play on TV" on the TVs: listens on the account's private channel and obeys commands addressed
 * to this TV (open a title at a position, pause, resume, seek, stop), and reports what it is
 * playing back to the phone. Only a TV signed in to the LUMIO account does this.
 */

const ONLINE_EVERY_MS = 4 * 60_000;
const STATUS_EVERY_MS = 5_000;

let channel: RealtimeChannel | null = null;

export function castReceiverSupported() {
  return cloudConfigured() && (platform() === 'webos' || platform() === 'android');
}

/** Handles one command (exported for tests). */
export async function handleCastCommand(cmd: CastCommand, deps = { navigate, goBack, route: () => routerStore.getState().route }) {
  const onPlayer = deps.route().name === 'player';
  switch (cmd.cmd) {
    case 'play': {
      const current = cloudStore.getState().profile;
      if (cmd.profile && cmd.profile.id !== current?.id) {
        await selectProfile({ id: cmd.profile.id, name: cmd.profile.name, avatar: validAvatar(cmd.profile.avatar) }).catch(() => undefined);
      }
      deps.navigate(paths.playerAt(cmd.type, cmd.id, cmd.videoId, cmd.at), { replace: onPlayer });
      return;
    }
    case 'pause':
      if (onPlayer && isPlaybackAllocated()) getPlayback().engine.pause();
      return;
    case 'resume':
      if (onPlayer && isPlaybackAllocated()) getPlayback().engine.play();
      return;
    case 'seek':
      if (onPlayer && isPlaybackAllocated()) {
        const { engine } = getPlayback();
        engine.seek(Math.max(0, engine.getState().position + cmd.by));
      }
      return;
    case 'stop':
      if (onPlayer && !deps.goBack()) deps.navigate(paths.home(), { replace: true });
      return;
    case 'status':
      sendStatus(true);
      return;
  }
}

/** What this TV is doing now, for the phone's remote. */
export function currentStatus(deviceId: string): TvStatus {
  const route = routerStore.getState().route;
  if (route.name !== 'player') return { from: deviceId, state: 'idle' };
  const { engine, nowPlaying, session } = playerStore.getState();
  const s = engine.status;
  const state: TvStatus['state'] = session.phase === 'failed' ? 'error' : s === 'playing' ? 'playing' : s === 'paused' || s === 'ended' ? 'paused' : s === 'buffering' ? 'buffering' : 'loading';
  const video = nowPlaying?.video;
  const title = nowPlaying ? (video?.season != null && video.episode != null ? `${nowPlaying.meta.name} · ${video.season}×${video.episode}` : nowPlaying.meta.name) : undefined;
  return { from: deviceId, state, metaId: route.id, videoId: route.videoId, title, position: Math.round(engine.position), duration: Math.round(engine.duration) };
}

let lastSent = 0;
let lastState = '';
function sendStatus(force = false) {
  const id = cloudStore.getState().deviceId;
  if (!channel || !id) return;
  const status = currentStatus(id);
  const now = Date.now();
  if (!force && status.state === lastState && now - lastSent < STATUS_EVERY_MS) return;
  lastSent = now;
  lastState = status.state;
  channel.send(STATUS_EVENT, status as unknown as Record<string, unknown>);
}

/** Starts listening (when signed in); returns the function that stops it. */
export function startCastReceiver(createSocket?: (url: string) => SocketLike): () => void {
  if (!castReceiverSupported()) return () => undefined;
  const session = cloudStore.getState().session;
  if (!session) return () => undefined;
  let stopped = false;
  let online: ReturnType<typeof setInterval> | undefined;
  void ensureDevice().then((id) => {
    if (stopped || !id) return;
    void markDeviceOnline().catch(() => undefined);
    online = setInterval(() => void markDeviceOnline().catch(() => undefined), ONLINE_EVERY_MS);
    channel = new RealtimeChannel({
      url: CLOUD_CONFIG.url,
      apiKey: CLOUD_CONFIG.anonKey,
      topic: `account:${session.user_id}`,
      token: () => cloudClient.token(),
      createSocket,
      onBroadcast: (event, payload) => {
        if (event !== CAST_EVENT) return;
        const cmd = parseCastCommand(payload, id);
        if (cmd) void handleCastCommand(cmd).then(() => sendStatus(true));
      },
    });
    channel.connect();
  });
  const offPlayer = playerStore.subscribe(() => sendStatus());
  const offRoute = routerStore.subscribe((n, p) => n.route.name !== p.route.name && sendStatus(true));
  return () => {
    stopped = true;
    clearInterval(online);
    offPlayer();
    offRoute();
    channel?.close();
    channel = null;
  };
}
