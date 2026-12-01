import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { CLOUD_CONFIG } from '../../src/config/cloud';

/** The iOS app and the TVs must talk to the same LUMIO cloud. */
describe('iOS app configuration', () => {
  const swift = readFileSync('ios/LUMIO/Support/Config.swift', 'utf8');
  it('uses the same cloud address and public key as the TVs', () => {
    assert.ok(swift.includes(`"${CLOUD_CONFIG.url}"`), 'cloud URL');
    assert.ok(swift.includes(`"${CLOUD_CONFIG.anonKey}"`), 'publishable key');
  });
  it('keeps no secret in the app', () => {
    for (const f of ['Support/Config.swift', 'Cloud/CloudClient.swift', 'Stremio/StremioAccount.swift']) {
      const text = readFileSync(`ios/LUMIO/${f}`, 'utf8');
      assert.ok(!/sb_secret_|service_role/.test(text), f);
      assert.ok(!/print\(|NSLog\(|os_log/.test(text), `${f} logs nothing`);
    }
  });
  it('the Swift strings exist in Greek and English', () => {
    const l10n = readFileSync('ios/LUMIO/Support/L10n.swift', 'utf8');
    const [en, el] = l10n.split('static let el').map((part) => new Set([...part.matchAll(/^\s+"([\w.]+)":/gm)].map((m) => m[1])));
    assert.deepEqual([...en].filter((k) => !el.has(k)), []);
    assert.deepEqual([...el].filter((k) => !en.has(k)), []);
    const used = new Set<string>();
    for (const f of ['Views/HomeView.swift', 'Views/TitleView.swift', 'Views/SettingsView.swift', 'Views/SignInView.swift', 'Views/ProfilesView.swift', 'Views/Components.swift', 'Playback/PlaybackController.swift', 'Playback/Subtitles.swift', 'Views/Brand.swift', 'Views/BrowseViews.swift', 'Views/TrailerScreen.swift', 'Views/CastViews.swift', 'App/AppModel.swift', 'App/LUMIOApp.swift', 'Stremio/Models.swift']) {
      for (const m of readFileSync(`ios/LUMIO/${f}`, 'utf8').matchAll(/(?:tr\(|")((?:common|signin|profiles|home|settings|title|player|type|tab|discover|search|myList|cast)\.[\w]+)"/g)) if (!m[1].endsWith('.json')) used.add(m[1]);
    }
    assert.deepEqual([...used].filter((k) => !en.has(k)), []);
  });
});
