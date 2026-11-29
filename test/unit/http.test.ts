import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AddonError } from '../../src/integrations/stremio/client/errors';
import { HttpClient } from '../../src/integrations/stremio/client/http';
import { buildResourcePath, encodeExtra } from '../../src/integrations/stremio/client/transport';

function fakeFetch(handler: (url: string, init: RequestInit, call: number) => Promise<Response> | Response) {
  let calls = 0;
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => handler(String(input), init ?? {}, ++calls)) as typeof fetch;
  return { fn, calls: () => calls };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('resource paths', () => {
  it('builds protocol paths with encoded ids', () => {
    assert.equal(buildResourcePath('meta', 'series', 'tt123'), '/meta/series/tt123.json');
    assert.equal(buildResourcePath('stream', 'series', 'tt123:1:2'), '/stream/series/tt123%3A1%3A2.json');
  });
  it('encodes extra args as a query-string-like segment and skips empties', () => {
    assert.equal(encodeExtra({ genre: 'Sci-Fi & Fantasy', skip: 0, search: undefined }), 'genre=Sci-Fi%20%26%20Fantasy');
    assert.equal(buildResourcePath('catalog', 'movie', 'top', { search: 'the office', skip: 100 }), '/catalog/movie/top/search=the%20office&skip=100.json');
  });
});

describe('HttpClient', () => {
  it('parses JSON responses', async () => {
    const f = fakeFetch(() => json({ ok: 1 }));
    assert.deepEqual(await new HttpClient({ fetch: f.fn }).getJson('https://a.example/x.json'), { ok: 1 });
  });

  it('retries retryable failures with backoff, then succeeds', async () => {
    const f = fakeFetch((_u, _i, call) => (call < 3 ? json({}, 503) : json({ ok: true })));
    const c = new HttpClient({ fetch: f.fn, defaultRetries: 2, retryBaseDelayMs: 1 });
    assert.deepEqual(await c.getJson('https://a.example/x.json'), { ok: true });
    assert.equal(f.calls(), 3);
  });

  it('does not retry 404s', async () => {
    const f = fakeFetch(() => json({}, 404));
    const c = new HttpClient({ fetch: f.fn, defaultRetries: 3, retryBaseDelayMs: 1 });
    await assert.rejects(c.getJson('https://a.example/x.json'), (e: unknown) => e instanceof AddonError && e.kind === 'http' && e.status === 404);
    assert.equal(f.calls(), 1);
  });

  it('times out slow requests', async () => {
    const f = fakeFetch(
      (_u, init) =>
        new Promise<Response>((_, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    const c = new HttpClient({ fetch: f.fn, defaultRetries: 0 });
    await assert.rejects(c.getJson('https://a.example/x.json', { timeoutMs: 20 }), (e: unknown) => e instanceof AddonError && e.kind === 'timeout');
  });

  it('supports cancellation', async () => {
    const f = fakeFetch(
      (_u, init) =>
        new Promise<Response>((_, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    const c = new HttpClient({ fetch: f.fn, defaultRetries: 2 });
    const ac = new AbortController();
    const p = c.getJson('https://a.example/x.json', { signal: ac.signal });
    ac.abort();
    await assert.rejects(p, (e: unknown) => e instanceof AddonError && e.kind === 'aborted');
    assert.equal(f.calls(), 1);
  });

  it('reports invalid JSON and oversized bodies', async () => {
    const bad = new HttpClient({ fetch: fakeFetch(() => new Response('<html>')).fn, defaultRetries: 0 });
    await assert.rejects(bad.getJson('https://a.example/x.json'), (e: unknown) => e instanceof AddonError && e.kind === 'parse');
    const big = new HttpClient({ fetch: fakeFetch(() => new Response('x'.repeat(200))).fn, maxResponseBytes: 100, defaultRetries: 0 });
    await assert.rejects(big.getJson('https://a.example/x.json'), (e: unknown) => e instanceof AddonError && e.kind === 'too-large');
  });

  it('caches successful responses within the TTL and de-duplicates in-flight requests', async () => {
    let now = 1000;
    const f = fakeFetch(() => json({ n: 1 }));
    const c = new HttpClient({ fetch: f.fn, now: () => now });
    await Promise.all([c.getJson('https://a.example/c.json', { cacheTtlMs: 100 }), c.getJson('https://a.example/c.json', { cacheTtlMs: 100 })]);
    assert.equal(f.calls(), 1);
    await c.getJson('https://a.example/c.json', { cacheTtlMs: 100 });
    assert.equal(f.calls(), 1);
    now += 200;
    await c.getJson('https://a.example/c.json', { cacheTtlMs: 100 });
    assert.equal(f.calls(), 2);
  });

  it('never includes the URL in error messages', async () => {
    const c = new HttpClient({ fetch: fakeFetch(() => json({}, 500)).fn, defaultRetries: 0 });
    await assert.rejects(c.getJson('https://a.example/SECRET-TOKEN-1234567890abcdef/manifest.json'), (e: unknown) => e instanceof Error && !e.message.includes('SECRET'));
  });
});
