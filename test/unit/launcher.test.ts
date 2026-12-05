import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { adminPinStore, checkAdminPin, derivePin, hasAdminPin, PIN_ROUNDS, pinWaitLeft, setAdminPin, validPinFormat, waitAfter } from '../../src/launcher/adminPin';
import { adviceFor, parseCompatibilityReport, profileOf, stateOf } from '../../src/launcher/compatibility';
import { chooseDefaultHome, launcherAvailable, launcherStatus, openSystemSettings, setLauncherMode } from '../../src/launcher/native';

describe('administrator PIN', () => {
  beforeEach(() => adminPinStore.setState({ pin: null, failures: 0, waitUntil: 0 }));

  it('has no default PIN, accepts only 4–8 digits, and never stores the PIN itself', async () => {
    assert.equal(hasAdminPin(), false);
    assert.deepEqual(await checkAdminPin('0000'), { ok: false, reason: 'no-pin' });
    for (const bad of ['123', '123456789', '12a4', '']) assert.equal(validPinFormat(bad), false, bad);
    await assert.rejects(setAdminPin('12'));
    await setAdminPin('4817');
    const stored = adminPinStore.getState().pin!;
    assert.equal(stored.iterations, PIN_ROUNDS);
    assert.match(stored.salt, /^[0-9a-f]{32}$/);
    assert.match(stored.hash, /^[0-9a-f]{64}$/);
    assert.ok(!JSON.stringify(adminPinStore.getState()).includes('4817'), 'not in plain text');
    assert.equal(stored.hash, await derivePin('4817', stored.salt));
  });

  it('the same PIN gets a different salt and hash each time', async () => {
    await setAdminPin('4817');
    const a = adminPinStore.getState().pin!;
    await setAdminPin('4817');
    const b = adminPinStore.getState().pin!;
    assert.notEqual(a.salt, b.salt);
    assert.notEqual(a.hash, b.hash);
  });

  it('wrong PINs: three free tries, then a growing wait that always ends; the right PIN resets it', async () => {
    await setAdminPin('4817');
    const t0 = 1_000_000;
    for (let i = 1; i <= 2; i++) assert.deepEqual(await checkAdminPin('1111', t0), { ok: false, reason: 'wrong', waitMs: 0 });
    assert.deepEqual(await checkAdminPin('1111', t0), { ok: false, reason: 'wrong', waitMs: 30_000 });
    assert.deepEqual(await checkAdminPin('4817', t0 + 10_000), { ok: false, reason: 'wait', waitMs: 20_000 }, 'even the right PIN waits');
    assert.equal(pinWaitLeft(t0 + 30_000), 0);
    assert.deepEqual(await checkAdminPin('1111', t0 + 30_000), { ok: false, reason: 'wrong', waitMs: 60_000 });
    assert.equal(waitAfter(30), 5 * 60_000, 'never more than 5 minutes');
    assert.deepEqual(await checkAdminPin('4817', t0 + 90_000), { ok: true });
    assert.equal(adminPinStore.getState().failures, 0);
  });
});

const report = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    manufacturer: 'Xiaomi',
    brand: 'Xiaomi',
    model: 'MIBOX4',
    androidVersion: '9',
    sdk: 28,
    leanback: true,
    television: true,
    microphone: true,
    dpad: true,
    launcherEnabled: true,
    isDefaultHome: false,
    homes: [
      { package: 'com.google.android.tvlauncher', label: 'Android TV Home', system: true, self: false, default: true },
      { package: 'app.lumio.tv', label: 'LUMIO', system: false, self: true, default: false },
    ],
    settings: { settings: true, wifi: true, 'home-settings': false },
    ...over,
  });

describe('Launcher Mode compatibility', () => {
  it('reads the device report safely (bad input never throws)', () => {
    assert.equal(parseCompatibilityReport('not json'), null);
    assert.equal(parseCompatibilityReport('[]'), null);
    const r = parseCompatibilityReport(report({ sdk: 'x', homes: [null, 5, { package: 7 }] }))!;
    assert.equal(r.sdk, 0);
    assert.deepEqual(r.homes, [{ package: '', label: '', system: false, self: false, default: false }]);
  });

  it('profiles come from capabilities, with makers only as hints', () => {
    assert.equal(profileOf(parseCompatibilityReport(report())!), 'xiaomi');
    assert.equal(profileOf(parseCompatibilityReport(report({ manufacturer: 'NVIDIA', brand: 'NVIDIA' }))!), 'nvidia');
    assert.equal(profileOf(parseCompatibilityReport(report({ manufacturer: 'Homatics', brand: 'Homatics' }))!), 'android-tv');
    assert.equal(profileOf(parseCompatibilityReport(report({ manufacturer: 'Acme', brand: 'Acme', leanback: false, television: false }))!), 'generic');
    const gtv = report({ manufacturer: 'Google', brand: 'google', homes: [{ package: 'com.google.android.apps.tv.launcherx', label: 'Google TV', system: true, self: false, default: true }] });
    assert.equal(profileOf(parseCompatibilityReport(gtv)!), 'google-tv');
  });

  it('advice: no Home settings on Android TV 9 → press Home, or ADB; Google TV gets its note', () => {
    const mibox = parseCompatibilityReport(report())!;
    assert.equal(stateOf(mibox), 'on-not-default');
    assert.deepEqual(adviceFor(mibox), ['press-home', 'adb-set-home']);
    const withSettings = parseCompatibilityReport(report({ settings: { 'home-settings': true } }))!;
    assert.deepEqual(adviceFor(withSettings), ['home-settings', 'adb-set-home']);
    const gtv = parseCompatibilityReport(report({ homes: [{ package: 'com.google.android.apps.tv.launcherx', label: 'Google TV', system: true, self: false, default: true }] }))!;
    assert.ok(adviceFor(gtv).includes('google-tv-home'));
    const old = parseCompatibilityReport(report({ sdk: 23 }))!;
    assert.ok(adviceFor(old).includes('old-android') && !adviceFor(old).includes('adb-set-home'));
    const done = parseCompatibilityReport(report({ isDefaultHome: true }))!;
    assert.equal(stateOf(done), 'on-default');
    assert.deepEqual(adviceFor(done), []);
    assert.equal(stateOf(parseCompatibilityReport(report({ launcherEnabled: false }))!), 'off');
  });
});

describe('Launcher Mode bridge', () => {
  it('does nothing (and never throws) where the host has no Launcher Mode', () => {
    assert.equal(launcherAvailable({}), false);
    assert.equal(launcherStatus({}), null);
    assert.equal(setLauncherMode(true, {}), false);
    assert.equal(openSystemSettings('wifi', {}), false);
    const throwing = { LumioNative: { launcherStatus: () => { throw new Error('x'); }, chooseDefaultHome: () => { throw new Error('x'); } } };
    assert.equal(launcherStatus(throwing), null);
    assert.equal(chooseDefaultHome(throwing), 'none');
  });

  it('passes calls to the host and validates its answers', () => {
    const calls: string[] = [];
    const host = {
      LumioNative: {
        launcherStatus: () => report({ isDefaultHome: true }),
        setLauncherMode: (on: boolean) => (calls.push(`mode:${on}`), true),
        chooseDefaultHome: () => 'something-else',
        openSystemSettings: (t: string) => (calls.push(`open:${t}`), t === 'wifi'),
      },
    };
    assert.equal(launcherAvailable(host), true);
    assert.equal(launcherStatus(host)?.isDefaultHome, true);
    assert.equal(setLauncherMode(false, host), true);
    assert.equal(chooseDefaultHome(host), 'none', 'unknown answers are treated as "none"');
    assert.equal(openSystemSettings('wifi', host), true);
    assert.equal(openSystemSettings('bluetooth', host), false);
    assert.deepEqual(calls, ['mode:false', 'open:wifi', 'open:bluetooth']);
  });
});
