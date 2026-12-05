import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createAccount, isEmail, passwordResetUrl, PROVIDER_PRIVACY_URL, PROVIDER_TERMS_URL, validateRegistration } from '../../src/integrations/stremio/account/account';
import { StremioApiError, type ApiTransport, type StremioMethod } from '../../src/integrations/stremio/account/stremioApi';

// MOCKED: every test here talks to a fake account API. None of them creates a real account.
function fakeProvider(reply: (method: StremioMethod, body: Record<string, unknown>) => { status: number; body: string }) {
  const calls: { method: StremioMethod; body: Record<string, unknown> }[] = [];
  const transport: ApiTransport = async (method, body) => {
    calls.push({ method, body: JSON.parse(JSON.stringify(body)) as Record<string, unknown> });
    return reply(method, body);
  };
  return { calls, transport };
}
const ok = (x: unknown) => ({ status: 200, body: JSON.stringify({ result: x }) });
const err = (message: string, code = 1, status = 200) => ({ status, body: JSON.stringify({ error: { message, code } }) });
const good = { email: ' new@example.com ', password: 'lumio2026', confirm: 'lumio2026', accepted: true };

describe('LUMIO account: sign-up form', () => {
  it('accepts a complete form and reports each problem otherwise', () => {
    assert.deepEqual(validateRegistration(good), []);
    assert.deepEqual(validateRegistration({ ...good, email: 'not-an-email' }), ['email']);
    assert.deepEqual(validateRegistration({ ...good, email: 'a@b' }), ['email']);
    assert.deepEqual(validateRegistration({ ...good, password: 'short1', confirm: 'short1' }), ['password-short']);
    assert.deepEqual(validateRegistration({ ...good, password: 'onlyletters', confirm: 'onlyletters' }), ['password-weak']);
    assert.deepEqual(validateRegistration({ ...good, password: '12345678', confirm: '12345678' }), ['password-weak']);
    assert.deepEqual(validateRegistration({ ...good, confirm: 'lumio2027' }), ['mismatch']);
    assert.deepEqual(validateRegistration({ ...good, accepted: false }), ['terms']);
    assert.equal(isEmail('μαρία@example.gr'), true);
  });
});

describe('LUMIO account: creating the account (mocked provider)', () => {
  it('sends the documented Register body with consent from LUMIO, no marketing; then reads services and ends that session', async () => {
    const api = fakeProvider((m) => (m === 'register' ? ok({ authKey: 'AUTH-NEW', user: { _id: 'u1' } }) : m === 'addonCollectionGet' ? ok({ addons: [] }) : ok({ success: true })));
    const r = await createAccount(good, { transport: api.transport });
    assert.equal(r.email, 'new@example.com');
    assert.deepEqual(api.calls.map((c) => c.method), ['register', 'addonCollectionGet', 'logout']);
    assert.deepEqual(api.calls[0].body, { type: 'Register', email: 'new@example.com', password: 'lumio2026', gdpr_consent: { tos: true, privacy: true, marketing: false, from: 'lumio' } });
    assert.ok(!('confirm' in api.calls[0].body), 'the confirmation is never sent');
    assert.ok(!JSON.stringify(api.calls.slice(1)).includes('lumio2026'), 'the password goes only in the sign-up request');
  });

  it('refuses an invalid form without any request', async () => {
    const api = fakeProvider(() => ok({}));
    await assert.rejects(createAccount({ ...good, accepted: false }, { transport: api.transport }), (e: unknown) => e instanceof StremioApiError && e.kind === 'rejected');
    assert.equal(api.calls.length, 0);
  });

  it('existing account, other refusals, rate limits and outages become LUMIO error kinds (never raw)', async () => {
    const cases: [ReturnType<typeof err> | { status: number; body: string }, StremioApiError['kind']][] = [
      [err('User already exists'), 'exists'],
      [err('This email is already in use'), 'exists'],
      [err('Invalid password'), 'rejected'],
      [err('Too many requests'), 'rate-limited'],
      [{ status: 429, body: 'slow down' }, 'rate-limited'],
      [{ status: 502, body: '<html>' }, 'service'],
    ];
    for (const [reply, kind] of cases) {
      const api = fakeProvider(() => reply);
      await assert.rejects(createAccount(good, { transport: api.transport }), (e: unknown) => e instanceof StremioApiError && e.kind === kind, `${reply.body} → ${kind}`);
      assert.deepEqual(api.calls.map((c) => c.method), ['register'], 'nothing else is attempted');
    }
    const offline: ApiTransport = async () => {
      throw new StremioApiError('network', 'offline');
    };
    await assert.rejects(createAccount(good, { transport: offline }), (e: unknown) => e instanceof StremioApiError && e.kind === 'network');
  });

  it('a reply without a session is an error, not a success', async () => {
    const api = fakeProvider(() => ok({ user: {} }));
    await assert.rejects(createAccount(good, { transport: api.transport }), (e: unknown) => e instanceof StremioApiError && e.kind === 'service');
  });
});

describe('LUMIO account: recovery and terms', () => {
  it("password recovery is the provider's own reset page, with the e-mail only when it is valid", () => {
    assert.equal(passwordResetUrl(' me+tv@example.com '), 'https://www.strem.io/reset-password/me%2Btv@example.com');
    assert.equal(passwordResetUrl('nonsense/../x'), 'https://www.strem.io/reset-password/');
    assert.equal(PROVIDER_TERMS_URL, 'https://www.stremio.com/tos');
    assert.equal(PROVIDER_PRIVACY_URL, 'https://www.stremio.com/privacy');
  });
});
