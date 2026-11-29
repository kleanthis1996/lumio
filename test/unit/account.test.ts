import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { importAddonCollection, parseAddonCollection } from '../../src/integrations/stremio/account/account';
import { parseEnvelope, StremioApiError, type ApiTransport, type StremioMethod } from '../../src/integrations/stremio/account/stremioApi';

const manifest = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  version: '1.0.0',
  name: `Addon ${id}`,
  resources: ['catalog', 'stream'],
  types: ['movie'],
  catalogs: [],
  ...extra,
});

/** Fake Stremio API: records calls, answers like api.strem.io. */
function fakeStremio(opts: { password?: string; addons?: unknown[]; failGet?: boolean } = {}) {
  const calls: { method: StremioMethod; body: Record<string, unknown> }[] = [];
  const transport: ApiTransport = async (method, body) => {
    calls.push({ method, body });
    const reply = (x: unknown) => ({ status: 200, body: JSON.stringify(x) });
    if (method === 'login') {
      if (body.password !== (opts.password ?? 'secret')) return reply({ error: { message: 'Wrong password', code: 3 } });
      return reply({ result: { authKey: 'AUTH-123', user: { email: body.email } } });
    }
    if (method === 'addonCollectionGet') {
      if (opts.failGet) return { status: 500, body: 'oops' };
      return reply({ result: { addons: opts.addons ?? [], lastModified: 1 } });
    }
    return reply({ result: { success: true } });
  };
  return { calls, transport };
}

describe('Stremio account: request format', () => {
  it('signs in, reads the addon collection and signs out, with the documented bodies', async () => {
    const api = fakeStremio({ addons: [{ transportUrl: 'https://v3-cinemeta.strem.io/manifest.json', manifest: manifest('com.linvo.cinemeta'), flags: { official: true } }] });
    const r = await importAddonCollection({ email: ' me@example.com ', password: 'secret' }, { transport: api.transport });
    assert.deepEqual(
      api.calls.map((c) => c.method),
      ['login', 'addonCollectionGet', 'logout'],
    );
    assert.deepEqual(api.calls[0].body, { type: 'Login', email: 'me@example.com', password: 'secret', facebook: false });
    assert.deepEqual(api.calls[1].body, { type: 'AddonCollectionGet', authKey: 'AUTH-123', update: true });
    assert.deepEqual(api.calls[2].body, { type: 'Logout', authKey: 'AUTH-123' });
    assert.equal(r.email, 'me@example.com');
    assert.equal(r.addons[0].transportUrl, 'https://v3-cinemeta.strem.io/manifest.json');
    assert.ok(!JSON.stringify(r).includes('AUTH-123') && !JSON.stringify(r).includes('secret'), 'no session key or password in the result');
  });

  it('wrong password → credentials error, and nothing else is requested', async () => {
    const api = fakeStremio({ password: 'right' });
    await assert.rejects(importAddonCollection({ email: 'a@b.c', password: 'wrong' }, { transport: api.transport }), (e: unknown) => e instanceof StremioApiError && e.kind === 'credentials');
    assert.deepEqual(
      api.calls.map((c) => c.method),
      ['login'],
    );
  });

  it('signs out even when reading the collection fails', async () => {
    const api = fakeStremio({ failGet: true });
    await assert.rejects(importAddonCollection({ email: 'a@b.c', password: 'secret' }, { transport: api.transport }), (e: unknown) => e instanceof StremioApiError && e.kind === 'service');
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(api.calls.at(-1)?.method, 'logout');
  });

  it('rejects empty credentials without any request', async () => {
    const api = fakeStremio();
    await assert.rejects(importAddonCollection({ email: '', password: 'x' }, { transport: api.transport }));
    assert.equal(api.calls.length, 0);
  });

  it('parses the { result } / { error } envelope defensively', () => {
    assert.deepEqual(parseEnvelope(200, '{"result":{"a":1}}', 'addonCollectionGet'), { a: 1 });
    assert.throws(() => parseEnvelope(200, 'not json', 'login'), (e: unknown) => (e as StremioApiError).kind === 'service');
    assert.throws(() => parseEnvelope(502, '{}', 'login'), (e: unknown) => (e as StremioApiError).kind === 'service');
    assert.throws(() => parseEnvelope(200, '{"error":{"message":"User not found"}}', 'login'), (e: unknown) => (e as StremioApiError).kind === 'credentials');
  });
});

describe('Stremio account: imported addons are validated like manual ones', () => {
  it('keeps valid addons in order, flags torrent addons, skips local and invalid ones', () => {
    const r = parseAddonCollection({
      addons: [
        { transportUrl: 'https://v3-cinemeta.strem.io/manifest.json', manifest: manifest('com.linvo.cinemeta') },
        { transportUrl: 'https://torrents.example/manifest.json', manifest: manifest('example.torrents', { behaviorHints: { p2p: true } }) },
        { transportUrl: 'http://127.0.0.1:11470/local-addon/manifest.json', manifest: manifest('org.stremio.local') },
        { transportUrl: 'javascript:alert(1)', manifest: manifest('bad.scheme') },
        { transportUrl: 'https://no-manifest.example/manifest.json', manifest: { name: 'Broken' } },
        { transportUrl: 'https://v3-cinemeta.strem.io/manifest.json', manifest: manifest('com.linvo.cinemeta') },
        'garbage',
      ],
    });
    assert.deepEqual(
      r.addons.map((a) => [a.manifest.id, a.p2p]),
      [
        ['com.linvo.cinemeta', false],
        ['example.torrents', true],
      ],
    );
    assert.deepEqual(
      r.skipped.map((s) => s.reason),
      ['local', 'invalid', 'invalid'],
    );
  });

  it('a reply without an addon list is an error', () => {
    assert.throws(() => parseAddonCollection({}), StremioApiError);
  });
});

describe('Stremio account: sign in from the phone (device link)', () => {
  function linkApi({ approveAfter = 2, link = 'https://www.stremio.com/link?code=AB12', code = 'AB12' } = {}) {
    const calls: { method: StremioMethod; body: Record<string, unknown> }[] = [];
    let reads = 0;
    const transport: ApiTransport = async (method, body) => {
      calls.push({ method, body });
      const reply = (x: unknown) => ({ status: 200, body: JSON.stringify(x) });
      if (method === 'linkCreate') return reply({ result: { code, link, qrcode: 'ignored' } });
      if (method === 'linkRead') return ++reads >= approveAfter ? reply({ result: { authKey: 'LINKED-KEY' } }) : reply({ error: { message: 'Not linked yet', code: 1 } });
      if (method === 'addonCollectionGet') return reply({ result: { addons: [{ transportUrl: 'https://v3-cinemeta.strem.io/manifest.json', manifest: manifest('com.linvo.cinemeta') }] } });
      return reply({ result: { success: true } });
    };
    return { calls, transport };
  }

  it('creates a code, waits for approval, then imports with the linked session and signs it out', async () => {
    const { createLinkCode, pollLinkCode } = await import('../../src/integrations/stremio/account/account');
    const api = linkApi();
    const lc = await createLinkCode({ transport: api.transport });
    assert.deepEqual(lc, { code: 'AB12', link: 'https://www.stremio.com/link?code=AB12' });
    assert.equal(await pollLinkCode(lc.code, { transport: api.transport }), null, 'not approved yet');
    const r = await pollLinkCode(lc.code, { transport: api.transport });
    assert.equal(r?.addons[0].manifest.id, 'com.linvo.cinemeta');
    assert.equal(r?.email, '');
    await new Promise((res) => setTimeout(res, 0));
    assert.deepEqual(
      api.calls.map((c) => c.method),
      ['linkCreate', 'linkRead', 'linkRead', 'addonCollectionGet', 'logout'],
    );
    assert.deepEqual(api.calls[3].body, { type: 'AddonCollectionGet', authKey: 'LINKED-KEY', update: true });
  });

  it('refuses link pages outside Stremio and malformed codes', async () => {
    const { createLinkCode } = await import('../../src/integrations/stremio/account/account');
    await assert.rejects(createLinkCode({ transport: linkApi({ link: 'https://evil.example/phish' }).transport }));
    await assert.rejects(createLinkCode({ transport: linkApi({ link: 'http://www.stremio.com/link' }).transport }));
    await assert.rejects(createLinkCode({ transport: linkApi({ code: '../../x' }).transport }));
  });

  it('builds the documented GET URLs and rejects unsafe codes', async () => {
    const { linkUrl } = await import('../../src/integrations/stremio/account/stremioApi');
    assert.equal(linkUrl('linkCreate', {}), 'https://link.stremio.com/api/v2/create?type=Create');
    assert.equal(linkUrl('linkRead', { code: 'AB12' }), 'https://link.stremio.com/api/v2/read?type=Read&code=AB12');
    assert.equal(linkUrl('login', {}), null);
    assert.throws(() => linkUrl('linkRead', { code: 'a&type=Create' }));
  });
});
