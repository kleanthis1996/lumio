import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { detectDeviceLocale, genreLabel, languageLabel, setLocale, t, tp, translate, translatePlural, typeLabel } from '../../src/i18n';
import { el } from '../../src/i18n/el';
import { en } from '../../src/i18n/en';

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('localization', () => {
  it('Greek covers exactly the English keys', () => {
    assert.deepEqual(Object.keys(el).sort(), Object.keys(en).sort());
  });

  it('every Greek message uses the same placeholders as English and is not left untranslated', () => {
    const identicalAllowed = new Set(['admin.android', 'admin.android.wifi', 'admin.android.bluetooth', 'admin.ok', 'admin.device.android', 'admin.profile.google-tv', 'admin.profile.android-tv', 'admin.profile.xiaomi', 'admin.profile.nvidia', 'nav.ai', 'ai.title', 'episode.short', 'player.seekValue', 'error.addon.http']);
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      assert.deepEqual(placeholders(el[key]), placeholders(en[key]), `placeholders differ for ${key}`);
      assert.ok(el[key].trim().length > 0, `empty translation for ${key}`);
      if (/[a-z]{4,}/i.test(en[key]) && !identicalAllowed.has(key) && !key.startsWith('remote.') && !/^\{|LUMIO/.test(en[key])) {
        assert.notEqual(el[key], en[key], `untranslated: ${key}`);
      }
    }
  });

  it('every key referenced in source code exists in the dictionary', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(f) && !p.includes('/i18n/')) files.push(p);
      }
    };
    walk('src');
    const missing: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/\b(?:t|tp|tGlobal)\(\s*'([a-z]+\.[A-Za-z0-9_.]+)'/g)) {
        const key = m[1];
        if (!(key in en) && !(`${key}.one` in en)) missing.push(`${f}: ${key}`);
      }
    }
    assert.deepEqual(missing, []);
  });

  it('interpolates placeholders and switches language at runtime', () => {
    setLocale('en');
    assert.equal(t('list.added', { title: 'Orbiters' }), 'Added “Orbiters” to My List');
    setLocale('el');
    assert.equal(t('list.added', { title: 'Orbiters' }), 'Το «Orbiters» προστέθηκε στη λίστα σας');
    setLocale('en');
  });

  it('chooses plural forms per language', () => {
    assert.equal(translatePlural('en', 'search.resultCount', 1), '1 result');
    assert.equal(translatePlural('en', 'search.resultCount', 3), '3 results');
    assert.equal(translatePlural('el', 'search.resultCount', 1), '1 αποτέλεσμα');
    assert.equal(translatePlural('el', 'search.resultCount', 5), '5 αποτελέσματα');
    setLocale('en');
    assert.equal(tp('addons.catalogCount', 2), '2 catalogs');
  });

  it('suggests Greek from the device language list', () => {
    assert.equal(detectDeviceLocale(['el-GR', 'en-US']), 'el');
    assert.equal(detectDeviceLocale(['de-DE', 'el']), 'el');
    assert.equal(detectDeviceLocale(['en-GB']), 'en');
    assert.equal(detectDeviceLocale(['fr-FR']), 'en');
    assert.equal(detectDeviceLocale([]), 'en');
  });

  it('localizes genres, types and language names, passing unknown values through', () => {
    const elT = { t: (k: Parameters<typeof translate>[1]) => translate('el', k) };
    assert.equal(genreLabel('Comedy', elT), 'Κωμωδία');
    assert.equal(genreLabel('Sci-Fi', elT), 'Επιστημονική φαντασία');
    assert.equal(genreLabel('Kaiju', elT), 'Kaiju');
    assert.equal(typeLabel('series', elT), 'Σειρές');
    assert.equal(languageLabel('ell', elT), 'Ελληνικά');
    assert.equal(languageLabel('eng', elT), 'Αγγλικά');
  });

  it('localizes integration-layer errors', () => {
    setLocale('el');
    assert.equal(translate('el', 'url.empty'), t('url.empty'));
    setLocale('en');
  });
});

describe('catalog titles', () => {
  it('tells movie and series catalogs apart even when the addon names them the same', async () => {
    const { catalogTitle } = await import('../../src/i18n/content');
    const { translate } = await import('../../src/i18n');
    const tr = (locale: 'en' | 'el') => ({ t: ((k: Parameters<typeof translate>[1], v?: Parameters<typeof translate>[2]) => translate(locale, k, v)) as typeof t });
    const ref = (addonId: string, type: string, id: string, name: string) => ({ addon: { manifest: { id: addonId } }, catalog: { type, id, name } }) as never;
    assert.equal(catalogTitle(ref('com.linvo.cinemeta', 'movie', 'top', 'Popular'), tr('el')), 'Δημοφιλείς ταινίες');
    assert.equal(catalogTitle(ref('com.linvo.cinemeta', 'series', 'top', 'Popular'), tr('el')), 'Δημοφιλείς σειρές');
    assert.equal(catalogTitle(ref('com.linvo.cinemeta', 'series', 'year', 'New'), tr('en')), 'New series');
    assert.equal(catalogTitle(ref('other.addon', 'series', 'trending', 'Trending'), tr('en')), 'Trending · Series');
    assert.equal(catalogTitle(ref('other.addon', 'movie', 'x', 'Greek Movies'), tr('en')), 'Greek Movies');
    assert.equal(catalogTitle(ref('other.addon', 'channel', 'x', 'Live'), tr('en')), 'Live');
  });
});
