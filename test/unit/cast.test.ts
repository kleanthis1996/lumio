import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseCastCommand } from '../../src/cloud/cast';
import { RealtimeChannel, realtimeSocketUrl, type SocketLike } from '../../src/cloud/realtime';

const TV = '11111111-2222-3333-4444-555555555555';

describe('Play on TV: commands are checked before anything happens', () => {
  it('accepts a valid "play" for this TV, with the phone\'s profile and position', () => {
    const c = parseCastCommand({ cmd: 'play', to: TV, type: 'series', id: 'tt0903747', videoId: 'tt0903747:2:3', at: 754.6, profile: { id: '99999999-2222-3333-4444-555555555555', name: 'Maria', avatar: 'fox' } }, TV);
    assert.deepEqual(c, { cmd: 'play', to: TV, type: 'series', id: 'tt0903747', videoId: 'tt0903747:2:3', at: 754, profile: { id: '99999999-2222-3333-4444-555555555555', name: 'Maria', avatar: 'fox' } });
  });
  it('ignores commands for another TV, unknown commands and odd values', () => {
    assert.equal(parseCastCommand({ cmd: 'pause', to: 'other' }, TV), null);
    assert.equal(parseCastCommand({ cmd: 'format-disk', to: TV }, TV), null);
    assert.equal(parseCastCommand({ cmd: 'play', to: TV, type: 'channel', id: 'x' }, TV), null);
    assert.equal(parseCastCommand({ cmd: 'play', to: TV, type: 'movie', id: '<script>' }, TV), null);
    assert.equal(parseCastCommand({ cmd: 'seek', to: TV, by: 1e9 }, TV), null);
    assert.equal(parseCastCommand('pause', TV), null);
    assert.deepEqual(parseCastCommand({ cmd: 'seek', to: TV, by: -10 }, TV), { cmd: 'seek', to: TV, by: -10 });
    const noProfile = parseCastCommand({ cmd: 'play', to: TV, type: 'movie', id: 'tt1', profile: { id: 'not-a-uuid', name: 'x' } }, TV);
    assert.ok(noProfile && noProfile.cmd === 'play' && !('profile' in noProfile) && noProfile.videoId === 'tt1' && noProfile.at === 0);
  });
});

class FakeSocket implements SocketLike {
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  constructor(readonly url: string) {}
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.readyState = 3;
    this.onclose?.({});
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(m: unknown) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
}

describe('the account channel (Realtime protocol)', () => {
  const setup = () => {
    const sockets: FakeSocket[] = [];
    const timers: { fn: () => void; ms: number }[] = [];
    const got: [string, Record<string, unknown>][] = [];
    const statuses: string[] = [];
    const ch = new RealtimeChannel({
      url: 'https://abc.supabase.co',
      apiKey: 'sb_publishable_x',
      topic: 'account:u1',
      token: async () => 'jwt-1',
      onBroadcast: (e, p) => got.push([e, p]),
      onStatus: (s) => statuses.push(s),
      createSocket: (u) => {
        const s = new FakeSocket(u);
        sockets.push(s);
        return s;
      },
      setTimer: (fn, ms) => (timers.push({ fn, ms }), timers.length),
      clearTimer: () => undefined,
    });
    return { ch, sockets, timers, got, statuses };
  };

  it('joins the private channel with the access token, then passes on broadcasts', async () => {
    const { ch, sockets, got, statuses } = setup();
    ch.connect();
    const s = sockets[0];
    assert.equal(s.url, 'wss://abc.supabase.co/realtime/v1/websocket?apikey=sb_publishable_x&vsn=1.0.0');
    s.open();
    await new Promise((r) => setTimeout(r, 0));
    const join = s.sent[0] as { topic: string; event: string; ref: string; join_ref: string; payload: { access_token: string; config: { private: boolean } } };
    assert.equal(join.topic, 'realtime:account:u1');
    assert.equal(join.event, 'phx_join');
    assert.equal(join.payload.access_token, 'jwt-1');
    assert.equal(join.payload.config.private, true);
    s.receive({ topic: 'realtime:account:u1', event: 'phx_reply', ref: join.ref, payload: { status: 'ok', response: {} } });
    assert.ok(statuses.includes('joined'));
    s.receive({ topic: 'realtime:account:u1', event: 'broadcast', payload: { type: 'broadcast', event: 'cast', payload: { cmd: 'pause', to: 'tv' } } });
    s.receive({ topic: 'realtime:account:someone-else', event: 'broadcast', payload: { type: 'broadcast', event: 'cast', payload: { cmd: 'stop', to: 'tv' } } });
    s.receive('not json at all');
    assert.deepEqual(got, [['cast', { cmd: 'pause', to: 'tv' }]]);
    assert.equal(ch.send('tv-status', { state: 'idle' }), true);
    const sent = s.sent.at(-1) as { event: string; payload: unknown; join_ref: string };
    assert.deepEqual([sent.event, sent.payload, sent.join_ref], ['broadcast', { type: 'broadcast', event: 'tv-status', payload: { state: 'idle' } }, join.ref]);
  });

  it('keeps the connection alive and comes back after it drops', async () => {
    const { ch, sockets, timers } = setup();
    ch.connect();
    sockets[0].open();
    await new Promise((r) => setTimeout(r, 0));
    const beat = timers.find((t) => t.ms === 25_000)!;
    beat.fn();
    assert.equal((sockets[0].sent.at(-1) as { topic: string; event: string }).event, 'heartbeat');
    sockets[0].close();
    const retry = timers.find((t) => t.ms === 1000)!;
    retry.fn();
    assert.equal(sockets.length, 2, 'reconnected');
    ch.close();
    sockets[1].close();
    assert.equal(timers.filter((t) => t.ms === 2000).length, 0, 'no reconnect after close()');
    assert.equal(realtimeSocketUrl('https://x.supabase.co/', 'k'), 'wss://x.supabase.co/realtime/v1/websocket?apikey=k&vsn=1.0.0');
  });
});

describe('a TV obeying "Play on TV"', () => {
  it('opens the title at the phone\'s position, and "stop" leaves the player', async () => {
    const { handleCastCommand } = await import('../../src/stores/cast');
    const went: string[] = [];
    let route: { name: string } = { name: 'home' };
    const deps = { navigate: (p: string) => void went.push(p), goBack: () => (went.push('back'), true), route: () => route as never };
    await handleCastCommand({ cmd: 'play', to: TV, type: 'series', id: 'tt0903747', videoId: 'tt0903747:2:3', at: 754 }, deps);
    assert.deepEqual(went, ['/play/series/tt0903747/tt0903747%3A2%3A3?at=754']);
    route = { name: 'player' };
    await handleCastCommand({ cmd: 'stop', to: TV }, deps);
    assert.equal(went.at(-1), 'back');
    route = { name: 'home' };
    await handleCastCommand({ cmd: 'stop', to: TV }, deps);
    assert.equal(went.length, 2, '"stop" does nothing when nothing plays');
  });
});
