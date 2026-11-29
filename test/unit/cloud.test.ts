import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CloudClient, CloudError, type CloudSession } from '../../src/cloud/client';
import { changedSince, mergeNewest } from '../../src/cloud/sync';
import { isAuthKeyShape, lumioEmailFor, stremioSignIn, stremioUserIdFrom, type SignInDeps } from '../../cloud/supabase/functions/stremio-signin/signin';
import { createHash } from 'node:crypto';

const sha = async (t: string) => createHash('sha256').update(t).digest('hex');

describe('cloud sign-in function (logic)', () => {
  const deps = (over: Partial<SignInDeps> = {}): SignInDeps & { created: string[] } => {
    const created: string[] = [];
    return {
      created,
      stremioUserId: async (k) => (k === 'valid-session-key-123' ? 'stremio-user-1' : null),
      ensureUser: async (e) => void created.push(e),
      sessionFor: async () => ({ access_token: 'a', refresh_token: 'r', expires_at: 1, user_id: 'u' }),
      sha256Hex: sha,
      ...over,
    };
  };

  it('valid Stremio session → LUMIO session; the LUMIO login is a hash, not the Stremio e-mail', async () => {
    const d = deps();
    const r = await stremioSignIn({ authKey: 'valid-session-key-123' }, d);
    assert.equal(r.status, 200);
    assert.equal(r.body.access_token, 'a');
    assert.match(d.created[0], /^stremio-[0-9a-f]{40}@users\.lumio\.invalid$/);
    assert.equal(d.created[0], await lumioEmailFor('stremio-user-1', sha), 'the same account every time');
  });

  it('rejects malformed keys, invalid sessions and a Stremio outage, without details', async () => {
    assert.equal((await stremioSignIn({ authKey: 'x' }, deps())).status, 400);
    assert.equal((await stremioSignIn(null, deps())).status, 400);
    assert.equal((await stremioSignIn({ authKey: 'another-session-key-456' }, deps())).status, 401);
    const down = await stremioSignIn({ authKey: 'valid-session-key-123' }, deps({ stremioUserId: async () => Promise.reject(new Error('valid-session-key-123')) }));
    assert.deepEqual([down.status, JSON.stringify(down.body).includes('valid-session')], [502, false]);
    assert.equal(isAuthKeyShape('a'.repeat(600)), false);
  });

  it("reads Stremio's getUser reply strictly", () => {
    assert.equal(stremioUserIdFrom({ result: { _id: '5f1e2a3b4c5d6e7f' } }), '5f1e2a3b4c5d6e7f');
    assert.equal(stremioUserIdFrom({ error: { message: 'session does not exist' } }), null);
    assert.equal(stremioUserIdFrom({ result: { _id: '<script>' } }), null);
  });
});

describe('cloud client', () => {
  const store = () => {
    let s: CloudSession | null = null;
    return { load: () => s, save: (x: CloudSession | null) => void (s = x) };
  };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('not configured → off, nothing is sent', async () => {
    const c = new CloudClient({ url: '', anonKey: '', storage: store(), fetch: async () => assert.fail('no request expected') });
    await assert.rejects(c.signInWithStremio('valid-session-key-123'), (e: CloudError) => e.code === 'not_configured');
  });

  it('signs in, refreshes a token about to expire, and never puts tokens in errors', async () => {
    const calls: string[] = [];
    let now = 1_000_000_000_000;
    const f = (async (url: string, init: RequestInit) => {
      calls.push(`${init.method} ${url.replace('https://p.supabase.co', '')}`);
      if (url.endsWith('/functions/v1/stremio-signin')) return reply(200, { access_token: 'A1', refresh_token: 'R1', expires_at: now / 1000 + 3600, user_id: 'u1' });
      if (url.includes('grant_type=refresh_token')) return reply(200, { access_token: 'A2', refresh_token: 'R2', expires_at: now / 1000 + 3600, user: { id: 'u1' } });
      if (url.includes('/rest/v1/rpc/upsert_progress')) {
        assert.equal((init.headers as Record<string, string>).authorization, calls.length > 3 ? 'Bearer A2' : 'Bearer A1');
        return reply(200, 1);
      }
      return reply(500, { message: 'secret A1' });
    }) as unknown as typeof fetch;
    const c = new CloudClient({ url: 'https://p.supabase.co', anonKey: 'anon-key-xxxxxxxxxxxxxxxxxx', storage: store(), fetch: f, now: () => now });
    await c.signInWithStremio('valid-session-key-123');
    assert.equal(await c.rpc('upsert_progress', { items: [] }), 1);
    now += 3600_000; // expired
    assert.equal(await c.rpc('upsert_progress', { items: [] }), 1);
    assert.ok(calls.some((x) => x.includes('refresh_token')));
    await assert.rejects(c.select('profiles', 'select=*'), (e: Error) => !e.message.includes('A1') && !e.message.includes('A2'));
  });

  it('a refused refresh signs out instead of looping', async () => {
    const s = store();
    s.save({ access_token: 'old', refresh_token: 'gone', expires_at: 0, user_id: 'u' });
    const c = new CloudClient({ url: 'https://p.supabase.co', anonKey: 'anon-key-xxxxxxxxxxxxxxxxxx', storage: s, fetch: (async () => reply(400, {})) as unknown as typeof fetch });
    await assert.rejects(c.rpc('x', {}), (e: CloudError) => e.code === 'signed_out');
    assert.equal(c.signedIn, false);
  });
});

describe('sync rules (same on every device and in the cloud)', () => {
  it('newest wins per item; equal times keep the local copy; removals are changes too', () => {
    const local = new Map([
      ['tt1', { updatedAt: 100, position: 10 }],
      ['tt2', { updatedAt: 300, position: 50 }],
    ]);
    const { merged, changedLocally } = mergeNewest(local, [
      ['tt1', { updatedAt: 200, position: 99 }],
      ['tt2', { updatedAt: 300, position: 0 }],
      ['tt3', { updatedAt: 50, position: 5 }],
    ]);
    assert.deepEqual([merged.get('tt1')!.position, merged.get('tt2')!.position, merged.get('tt3')!.position], [99, 50, 5]);
    assert.deepEqual(changedLocally, ['tt1', 'tt3']);
    assert.deepEqual(changedSince(merged, 150).map(([k]) => k), ['tt1', 'tt2']);
  });
});
