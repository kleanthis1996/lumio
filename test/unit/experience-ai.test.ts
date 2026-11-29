import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { DEMO_TRANSPORT_URL, DemoTransport } from '../../src/integrations/stremio/demo/demoAddon';
import { inspectAddon } from '../../src/integrations/stremio/addons/install';
import type { MetaPreview } from '../../src/integrations/stremio/types';
import { parseIntent, runtimeMinutes } from '../../src/services/ai/intent';
import { applyFilters, OnDeviceIntentProvider } from '../../src/services/ai/provider';
import { addonActions, addonStore } from '../../src/stores/addons';
import { experienceStore, levelAtLeast, PermissionError, removePin, requireLevel, resetPinLockout, setLevel, setPin } from '../../src/stores/experience';
import { libraryActions, libraryStore } from '../../src/stores/library';
import { preferencesStore, setPreference } from '../../src/stores/preferences';

describe('experience levels', () => {
  beforeEach(async () => {
    experienceStore.setState({ level: 'standard', pin: null });
    resetPinLockout();
  });

  it('defaults to Standard and orders levels', () => {
    assert.equal(levelAtLeast('standard', 'advanced'), false);
    assert.equal(levelAtLeast('expert', 'advanced'), true);
  });

  it('refuses privileged operations in Standard mode even without the UI', async () => {
    assert.throws(() => requireLevel('advanced'), PermissionError);
    const r = await inspectAddon(DEMO_TRANSPORT_URL);
    assert.ok(r.ok);
    assert.throws(() => addonActions.install('https://x/manifest.json', r.manifest), PermissionError);
    assert.throws(() => addonActions.remove(DEMO_TRANSPORT_URL), PermissionError);
    assert.throws(() => addonActions.setEnabled(DEMO_TRANSPORT_URL, false), PermissionError);
    await assert.rejects(addonActions.enableDemo(), PermissionError);
  });

  it('first-run defaults install without privileges (not user-triggered)', async () => {
    DemoTransport.latencyMs = 0;
    const n = await addonActions.installDefaults([DEMO_TRANSPORT_URL]);
    assert.equal(n, 1);
    assert.ok(addonStore.getState().active.some((a) => a.transportUrl === DEMO_TRANSPORT_URL));
  });

  it('setup choices work in Standard mode: own Stremio addons replace the demo, demo on request', async () => {
    DemoTransport.latencyMs = 0;
    assert.ok(await addonActions.installDemo());
    const manifest = { id: 'com.example.mine', version: '1.0.0', name: 'Mine', description: '', resources: [], types: ['movie'], catalogs: [], idPrefixes: [], addonCatalogs: [], behaviorHints: { adult: false, p2p: false, configurable: false, configurationRequired: false } };
    assert.equal(addonActions.importFromAccount([{ transportUrl: 'https://mine.example/manifest.json', manifest } as never]), 1);
    const s = addonStore.getState();
    assert.ok(s.active.some((a) => a.transportUrl === 'https://mine.example/manifest.json'));
    assert.ok(!s.active.some((a) => a.transportUrl === DEMO_TRANSPORT_URL), 'demo turned off once real sources exist');
  });

  it('switching levels preserves addons, library and preferences', async () => {
    DemoTransport.latencyMs = 0;
    await addonActions.installDefaults([DEMO_TRANSPORT_URL]);
    libraryActions.add({ id: 'x', type: 'movie', name: 'X', genres: [], posterShape: 'poster' } as MetaPreview);
    setPreference('audio', { language: 'el' });
    const snapshot = JSON.stringify([addonStore.getState().installed, libraryStore.getState(), preferencesStore.getState()]);
    for (const level of ['advanced', 'expert', 'standard', 'expert', 'standard'] as const) {
      assert.deepEqual(await setLevel(level), { ok: true });
    }
    assert.equal(JSON.stringify([addonStore.getState().installed, libraryStore.getState(), preferencesStore.getState()]), snapshot);
  });

  it('requires the PIN to raise the level, never to lower it, and locks out after repeated failures', async () => {
    await setLevel('advanced');
    await setPin('2468');
    await setLevel('standard');
    assert.equal(experienceStore.getState().level, 'standard');
    assert.deepEqual(await setLevel('advanced', '0000'), { ok: false, reason: 'wrong' });
    assert.equal(experienceStore.getState().level, 'standard');
    assert.deepEqual(await setLevel('advanced', '2468'), { ok: true });
    await setLevel('standard');
    for (let i = 0; i < 4; i++) await setLevel('expert', '1111');
    const locked = await setLevel('expert', '1111');
    assert.equal(locked.ok, false);
    assert.equal(!locked.ok && locked.reason, 'locked');
    const stillLocked = await setLevel('expert', '2468');
    assert.equal(stillLocked.ok, false, 'correct PIN is refused during lockout');
  });

  it('stores only a salted hash of the PIN, and removing it needs the PIN', async () => {
    await setLevel('advanced');
    await setPin('1357');
    const stored = experienceStore.getState().pin!;
    assert.ok(!JSON.stringify(stored).includes('1357'));
    assert.match(stored.hash, /^[0-9a-f]{64}$/);
    assert.equal(await removePin('0000'), false);
    assert.equal(await removePin('1357'), true);
    assert.equal(experienceStore.getState().pin, null);
  });
});

describe('LUMIO AI intent parsing', () => {
  const now = new Date('2026-06-01');

  it('understands English requests', () => {
    const i = parseIntent('a short funny film for the whole family', now);
    assert.deepEqual(i.types, ['movie']);
    assert.ok(i.genres.includes('Comedy') && i.genres.includes('Animation'));
    assert.equal(i.maxRuntimeMin, 100);
    assert.ok(i.signals.includes('family'));
  });

  it('understands Greek requests, with or without accents', () => {
    const a = parseIntent('Θέλω μια καινούργια σειρά επιστημονικής φαντασίας', now);
    assert.deepEqual(a.types, ['series']);
    assert.deepEqual(a.genres, ['Sci-Fi']);
    assert.equal(a.minYear, 2025);
    const b = parseIntent('κατι αστειο', now);
    assert.deepEqual(b.genres, ['Comedy']);
  });

  it('reads explicit limits: minutes, years, ratings', () => {
    const i = parseIntent('top rated thriller under 95 minutes from 2020', now);
    assert.equal(i.maxRuntimeMin, 95);
    assert.equal(i.minRating, 7.5);
    assert.equal(i.minYear, 2020);
    assert.deepEqual(i.genres, ['Thriller']);
    assert.equal(runtimeMinutes('128 min'), 128);
    assert.equal(runtimeMinutes('1h 45min'), 105);
  });

  it('keeps unrecognised words for an honest title search', () => {
    const i = parseIntent('harbor lights', now);
    assert.equal(i.genres.length + i.types.length, 0);
    assert.equal(i.leftover, 'harbor lights');
  });

  it('relaxes a filter instead of returning nothing, and reports it', () => {
    const items = [{ id: 'a', type: 'movie', name: 'A', genres: [], posterShape: 'poster', year: 2010, imdbRating: 8 }] as MetaPreview[];
    const r = applyFilters(items, { types: [], genres: [], minYear: 2024, minRating: 7, leftover: '', signals: [] });
    assert.equal(r.items.length, 1);
    assert.deepEqual(r.relaxed, ['year']);
  });

  it('recommends from the installed catalogs, matching genre and filters', async () => {
    DemoTransport.latencyMs = 0;
    const r = await inspectAddon(DEMO_TRANSPORT_URL);
    assert.ok(r.ok);
    const provider = new OnDeviceIntentProvider();
    const res = await provider.recommend('κωμωδία', { addons: [{ transportUrl: r.transportUrl, manifest: r.manifest }], locale: 'el' });
    assert.equal(res.mode, 'intent');
    assert.ok(res.items.length > 0);
    assert.ok(res.items.every((m) => m.genres.includes('Comedy')));
    const search = await provider.recommend('Harbor', { addons: [{ transportUrl: r.transportUrl, manifest: r.manifest }], locale: 'en' });
    assert.equal(search.mode, 'search');
    assert.equal(search.items[0].name, 'Harbor Lights');
  });
});
