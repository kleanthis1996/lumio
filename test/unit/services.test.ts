import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import packageJson from '../../src/config/LUMIO_DEFAULT_SERVICES.json';
import type { InspectResult } from '../../src/integrations/stremio/addons/install';
import type { Manifest } from '../../src/integrations/stremio/types';
import { addOptionalService, DEFAULT_PACKAGE, isProtectedAddon, looksPersonal, needsSync, parsePackage, servicesStore, syncDefaultServices, verifyManifest, type ServicePackage } from '../../src/services/serviceManager';
import { addonActions, addonStore, MandatoryServiceError } from '../../src/stores/addons';
import { experienceStore } from '../../src/stores/experience';

const manifest = (id: string, list: string[], name = id): Manifest => ({
  id,
  version: '1.0.0',
  name,
  description: '',
  resources: list.map((name) => ({ name: name as Manifest['resources'][number]['name'], types: null, idPrefixes: null })),
  types: ['movie', 'series'],
  idPrefixes: null,
  catalogs: [],
  config: [],
  behaviorHints: { adult: false, p2p: false, configurable: false, configurationRequired: false },
});

const CINEMETA = 'https://v3-cinemeta.strem.io/manifest.json';
const SUBS = 'https://subs.example/greek-english/manifest.json';
const pkg = (version: number, extra: Partial<ServicePackage['services'][number]>[] = []): ServicePackage =>
  parsePackage({
    packageVersion: version,
    services: [
      { key: 'cinemeta', name: 'Cinemeta', level: 'mandatory', manifestUrl: CINEMETA, expectedId: 'com.linvo.cinemeta', provides: ['catalog', 'meta'] },
      { key: 'subsense', name: 'SubSense', level: 'mandatory', manifestUrl: SUBS, expectedId: null, provides: ['subtitles'] },
      { key: 'torrentio', name: 'Torrentio', level: 'optional', manifestUrl: 'https://torrentio.strem.fun/manifest.json', expectedId: 'com.stremio.torrentio.addon', provides: ['stream'], needsOwnDebrid: true },
      ...extra,
    ],
  }).pkg;

/** A fake network: which URLs answer, with which manifest, and how often they were asked. */
function fakeInspect(table: Record<string, Manifest | null>) {
  const calls: string[] = [];
  const inspect = async (url: string): Promise<InspectResult> => {
    calls.push(url);
    const m = table[url];
    return m ? { ok: true, transportUrl: url, manifest: m, warnings: [] } : { ok: false, errors: ['unreachable'], warnings: [] };
  };
  return { inspect, calls };
}
const net = () =>
  fakeInspect({
    [CINEMETA]: manifest('com.linvo.cinemeta', ['catalog', 'meta'], 'Cinemeta'),
    [SUBS]: manifest('org.subsense', ['subtitles'], 'SubSense'),
    'https://torrentio.strem.fun/manifest.json': manifest('com.stremio.torrentio.addon', ['stream'], 'Torrentio'),
  });
const ids = () => addonStore.getState().installed.map((a) => `${a.manifest.id}:${a.origin}`);

describe('LUMIO default services: the package', () => {
  it('the shipped package: Cinemeta and SubSense mandatory, Torrentio optional, no personal keys anywhere', () => {
    const { pkg: p, problems } = parsePackage(packageJson);
    assert.deepEqual(problems, []);
    assert.deepEqual(p.services.filter((s) => s.level === 'mandatory').map((s) => s.key), ['cinemeta', 'subsense']);
    assert.equal(p.services.find((s) => s.key === 'torrentio')?.level, 'optional');
    assert.ok(!p.services.some((s) => s.manifestUrl && looksPersonal(s.manifestUrl)));
    assert.ok(!JSON.stringify(packageJson).toLowerCase().includes('torbox='), 'no TorBox link');
    assert.deepEqual(DEFAULT_PACKAGE, p);
  });

  it('refuses links that carry someone\'s key, plain http, and duplicate keys', () => {
    for (const url of ['https://torrentio.strem.fun/torbox=abc123/manifest.json', 'https://x.example/apikey=1/manifest.json', 'https://x.example/manifest.json?token=1', `https://x.example/${'a'.repeat(200)}/manifest.json`]) assert.equal(looksPersonal(url), true, url);
    assert.equal(looksPersonal('https://v3-cinemeta.strem.io/manifest.json'), false);
    const { pkg: p, problems } = parsePackage({
      packageVersion: 2,
      services: [
        { key: 'a', name: 'A', level: 'mandatory', manifestUrl: 'https://torrentio.strem.fun/realdebrid=SECRET/manifest.json', provides: [] },
        { key: 'b', name: 'B', level: 'mandatory', manifestUrl: 'http://plain.example/manifest.json', provides: [] },
        { key: 'cc', name: 'C', level: 'optional', manifestUrl: null, provides: ['subtitles'] },
        { key: 'cc', name: 'C again', level: 'optional', manifestUrl: null, provides: [] },
      ],
    });
    assert.deepEqual(p.services.map((s) => s.key), ['cc']);
    assert.equal(problems.length, 3);
  });

  it('verifies the add-on is what the package says', () => {
    const spec = pkg(1).services[0];
    assert.equal(verifyManifest(spec, manifest('com.linvo.cinemeta', ['catalog', 'meta'])), null);
    assert.match(verifyManifest(spec, manifest('evil.cinemeta', ['catalog', 'meta']))!, /expected id/);
    assert.match(verifyManifest(spec, manifest('com.linvo.cinemeta', ['catalog']))!, /does not provide meta/);
  });
});

describe('LUMIO default services: installing', () => {
  beforeEach(() => {
    addonStore.setState({ installed: [], active: [] });
    servicesStore.setState({ appliedVersion: 0, statuses: {} });
    experienceStore.setState({ level: 'expert', pin: null });
  });

  it('adds the mandatory services once, verified; a second run adds nothing and asks the network nothing', async () => {
    const n = net();
    const r = await syncDefaultServices({ pkg: pkg(1), inspect: n.inspect });
    assert.equal(r.cinemeta.state, 'installed');
    assert.equal(r.subsense.state, 'installed');
    assert.equal(r.torrentio.state, 'not-added', 'optional ones are never added by themselves');
    assert.deepEqual(ids(), ['com.linvo.cinemeta:lumio', 'org.subsense:lumio']);
    assert.equal(needsSync(pkg(1)), false);
    n.calls.length = 0;
    await syncDefaultServices({ pkg: pkg(1), inspect: n.inspect });
    assert.deepEqual(ids(), ['com.linvo.cinemeta:lumio', 'org.subsense:lumio'], 'idempotent');
    assert.deepEqual(n.calls, [], 'nothing fetched again');
  });

  it('the user\'s own copy (same add-on, their configuration) counts and is never replaced or duplicated', async () => {
    addonActions.importFromAccount([{ transportUrl: 'https://subs.example/MY-OWN-CONFIG/manifest.json', manifest: manifest('org.subsense', ['subtitles'], 'SubSense') }]);
    const n = net();
    const r = await syncDefaultServices({ pkg: pkg(1), inspect: n.inspect });
    assert.equal(r.subsense.state, 'provided-by-user');
    assert.deepEqual(ids(), ['org.subsense:user', 'com.linvo.cinemeta:lumio']);
    // Importing the account again after LUMIO added its copy: LUMIO's copy steps aside.
    addonActions.importFromAccount([{ transportUrl: 'https://my.cinemeta/manifest.json', manifest: manifest('com.linvo.cinemeta', ['catalog', 'meta'], 'Cinemeta') }]);
    assert.deepEqual(ids().sort(), ['com.linvo.cinemeta:user', 'org.subsense:user']);
  });

  it('an unreachable or wrong service is skipped (nothing breaks) and retried on the next run', async () => {
    const n = fakeInspect({ [CINEMETA]: manifest('com.linvo.cinemeta', ['catalog', 'meta']), [SUBS]: null });
    let r = await syncDefaultServices({ pkg: pkg(1), inspect: n.inspect });
    assert.equal(r.cinemeta.state, 'installed');
    assert.equal(r.subsense.state, 'unavailable');
    assert.equal(needsSync(pkg(1)), true, 'still missing → tried again next start');
    r = await syncDefaultServices({ pkg: pkg(1), inspect: fakeInspect({ [SUBS]: manifest('x', ['catalog']) }).inspect });
    assert.equal(r.subsense.state, 'invalid', 'wrong resources are not installed');
    r = await syncDefaultServices({ pkg: pkg(1), inspect: net().inspect });
    assert.equal(r.subsense.state, 'installed');
    assert.deepEqual(ids(), ['com.linvo.cinemeta:lumio', 'org.subsense:lumio']);
  });

  it('a new package version adds new mandatory services and moves LUMIO\'s copies to new URLs, keeping the user\'s', async () => {
    await syncDefaultServices({ pkg: pkg(1), inspect: net().inspect });
    addonActions.setEnabled(addonStore.getState().installed[0].transportUrl, true);
    const NEW_SUBS = 'https://subs.example/v2/manifest.json';
    const v2 = pkg(2, [{ key: 'extra', name: 'Extra', level: 'mandatory', manifestUrl: 'https://extra.example/manifest.json', expectedId: 'org.extra', provides: ['catalog'] }]);
    v2.services[1] = { ...v2.services[1], manifestUrl: NEW_SUBS };
    assert.equal(needsSync(v2), true);
    const n = fakeInspect({ [NEW_SUBS]: manifest('org.subsense', ['subtitles']), 'https://extra.example/manifest.json': manifest('org.extra', ['catalog']) });
    const r = await syncDefaultServices({ pkg: v2, inspect: n.inspect });
    assert.equal(r.subsense.transportUrl, NEW_SUBS);
    assert.equal(r.extra.state, 'installed');
    assert.deepEqual(addonStore.getState().installed.map((a) => a.transportUrl), [CINEMETA, NEW_SUBS, 'https://extra.example/manifest.json'], 'replaced in place, same order');
    assert.equal(servicesStore.getState().appliedVersion, 2);
  });

  it('mandatory services cannot be removed or turned off, even in Expert mode; the user\'s other add-ons can', async () => {
    await syncDefaultServices({ pkg: pkg(1), inspect: net().inspect });
    addonActions.importFromAccount([{ transportUrl: 'https://mine.example/manifest.json', manifest: manifest('my.addon', ['stream']) }]);
    const [cinemeta] = addonStore.getState().installed;
    assert.equal(isProtectedAddon(cinemeta, pkg(1)), true);
    assert.throws(() => addonActions.remove(cinemeta.transportUrl), MandatoryServiceError);
    assert.throws(() => addonActions.setEnabled(cinemeta.transportUrl, false), MandatoryServiceError);
    addonActions.setEnabled(cinemeta.transportUrl, true);
    addonActions.remove('https://mine.example/manifest.json');
    assert.ok(!ids().includes('my.addon:user'));
  });

  it('optional services are added only when the user chooses, verified, and become theirs', async () => {
    const n = net();
    const r = await addOptionalService('torrentio', { pkg: pkg(1), inspect: n.inspect });
    assert.equal(r.state, 'installed');
    assert.deepEqual(ids(), ['com.stremio.torrentio.addon:user']);
    addonActions.remove('https://torrentio.strem.fun/manifest.json');
    assert.equal((await addOptionalService('cinemeta', { pkg: pkg(1), inspect: n.inspect })).state, 'invalid', 'mandatory ones are not "optional"');
    assert.equal((await addOptionalService('nope', { pkg: pkg(1), inspect: n.inspect })).state, 'invalid');
  });
});
