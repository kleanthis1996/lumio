import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addLanguage, chooseSubtitleLanguage, DEFAULT_SUBTITLE_LANGUAGES, moveLanguage, normalizeLanguages, preferFirst, removeLanguage, subtitleOrder } from '../../src/playback/subtitles/preferences';
import { DEFAULT_PREFERENCES, restorePreferences } from '../../src/stores/preferences';

const subs = (...langs: string[]) => langs.map((lang) => ({ lang }));
const on = (languages: string[]) => ({ language: 'auto', languages });

describe('subtitle languages: the list', () => {
  it('starts as Greek, then English, and only as a default', () => {
    assert.deepEqual(DEFAULT_SUBTITLE_LANGUAGES, ['el', 'en']);
    assert.deepEqual(DEFAULT_PREFERENCES.subtitles.languages, ['el', 'en']);
    assert.equal(DEFAULT_PREFERENCES.audio.language, 'en', 'audio stays separate: English first');
  });

  it('keeps valid codes in order: regional forms become the base language, unknown and duplicate ones are dropped, at most 8', () => {
    assert.deepEqual(normalizeLanguages(['el', 'pt-BR', 'ell', 'xx', 'zh_TW', 'EN', 7]), ['el', 'pt', 'zh', 'en']);
    assert.equal(normalizeLanguages(['el', 'en', 'de', 'fr', 'es', 'it', 'pt', 'ar', 'tr', 'ru']).length, 8);
    assert.deepEqual(normalizeLanguages('el'), ['el', 'en'], 'garbage → the default');
  });

  it('add, remove, reorder, and a hand-picked language becomes the first choice', () => {
    let list = ['el', 'en'];
    list = addLanguage(list, 'de');
    assert.deepEqual(list, ['el', 'en', 'de']);
    assert.deepEqual(addLanguage(list, 'xx'), list, 'unsupported languages are not added');
    assert.deepEqual(addLanguage(list, 'el'), list);
    list = moveLanguage(list, 'de', -1);
    assert.deepEqual(list, ['el', 'de', 'en']);
    assert.deepEqual(moveLanguage(list, 'el', -1), list);
    assert.deepEqual(removeLanguage(list, 'de'), ['el', 'en']);
    assert.deepEqual(preferFirst(['el', 'en'], 'eng'), ['en', 'el']);
  });
});

describe('subtitle languages: what the player uses', () => {
  it('Greek first; English when the film has no Greek; nothing (reported) when it has neither', () => {
    const order = subtitleOrder(on(['el', 'en']), ['en']);
    assert.deepEqual(chooseSubtitleLanguage(order, subs('en', 'ell', 'fr')), { wanted: 'el', status: 'preferred' });
    assert.deepEqual(chooseSubtitleLanguage(order, subs('eng', 'fr')), { wanted: 'en', status: 'fallback' });
    assert.deepEqual(chooseSubtitleLanguage(order, subs('fr')), { wanted: null, status: 'unavailable' });
    assert.deepEqual(chooseSubtitleLanguage(order, []), { wanted: null, status: 'unavailable' }, 'choosing a language never means a subtitle exists');
  });

  it('off, an empty list, or a film already in the first language → no subtitles', () => {
    assert.deepEqual(subtitleOrder({ language: 'off', languages: ['el'] }, []), []);
    assert.deepEqual(subtitleOrder(on([]), []), []);
    assert.deepEqual(subtitleOrder(on(['el', 'en']), ['ell']), []);
    assert.deepEqual(subtitleOrder(on(['el', 'en']), []), ['el', 'en'], 'undeclared audio → look for subtitles');
  });

  it('saved preferences: older single choices become the first language, the list survives, audio accepts any known language', () => {
    const fromV4 = restorePreferences({ subtitles: { language: 'en', size: 'large' }, audio: { language: 'el' } }, 4)!;
    assert.equal(fromV4.subtitles.language, 'auto');
    assert.deepEqual(fromV4.subtitles.languages, ['en', 'el']);
    const v5 = restorePreferences({ subtitles: { language: 'off', languages: ['de', 'el'] }, audio: { language: 'ja' } }, 5)!;
    assert.equal(v5.subtitles.language, 'off');
    assert.deepEqual(v5.subtitles.languages, ['de', 'el'], 'turning subtitles off keeps the list');
    assert.equal(v5.audio.language, 'ja');
    assert.equal(restorePreferences({ audio: { language: 'klingon' } }, 5)!.audio.language, 'en');
    assert.equal(restorePreferences({ audio: { language: 'auto' } }, 5)!.audio.language, 'auto');
  });
});
