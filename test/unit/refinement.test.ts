import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chooseIntro, INTRO_TIMELINE } from '../../src/brand/StartupIntro';
import { CENTERLINE_PATH, SYMBOL_PATH } from '../../src/brand/geometry';
import { hiddenFilterCount, quickGenres } from '../../src/features/discover/filters';
import { planRows, popularCatalog } from '../../src/features/home/homePlan';
import { embedUrl, isYouTubeId, needsTrailerPage, nextTrailerSize, readPlayerMessage, TRAILER_PAGE_URL, TRAILER_SIZES, trailerPageUrl, trailerStartSize } from '../../src/features/trailers/trailers';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { normalizeMetaDetail } from '../../src/integrations/stremio/metadata/normalize';
import { listen, speechLanguage, toVoiceError, voiceAvailable, webSpeechError } from '../../src/services/voice/voice';
import { translate, type t } from '../../src/i18n';
import { DEFAULT_PREFERENCES, preferencesStore } from '../../src/stores/preferences';

const tr = { t: ((k: Parameters<typeof translate>[1], v?: Parameters<typeof translate>[2]) => translate('en', k, v)) as typeof t } as never;
const catalog = (type: string, id: string, name = id) => ({ type, id, name, extra: [{ name: 'genre', options: ['Comedy'], isRequired: false }, { name: 'skip', isRequired: false }] });
const addon = (id: string, catalogs: ReturnType<typeof catalog>[]) =>
  ({ transportUrl: `https://${id}/manifest.json`, manifest: { id, name: id, resources: [{ name: 'catalog' }], types: ['movie', 'series'], catalogs } }) as never;

describe('brand: startup intro', () => {
  it('plays the full intro on first launch, the chosen one later, none with reduced motion', () => {
    assert.equal(chooseIntro({ reduceMotion: false, firstLaunch: true, setting: 'off' }), 'full');
    assert.equal(chooseIntro({ reduceMotion: false, firstLaunch: false, setting: 'short' }), 'short');
    assert.equal(chooseIntro({ reduceMotion: false, firstLaunch: false, setting: 'off' }), null);
    assert.equal(chooseIntro({ reduceMotion: true, firstLaunch: true, setting: 'full' }), null);
  });

  it('keeps the brief timings: ≈3–4 s first launch, shorter afterwards, phases in order', () => {
    const f = INTRO_TIMELINE.full;
    assert.ok(f.end >= 3 && f.end <= 4);
    assert.ok(INTRO_TIMELINE.short.end < 1.5);
    for (const T of [f, INTRO_TIMELINE.short]) assert.ok(T.emerge < T.complete && T.complete <= T.out && T.out < T.end);
  });

  it('one geometry source: the light path starts and ends inside the symbol box', () => {
    assert.match(SYMBOL_PATH, /^M[\d. ]+ L.*Z$/);
    const nums = CENTERLINE_PATH.match(/-?\d+(\.\d+)?/g)!.map(Number);
    assert.ok(nums.every((n) => n >= 0 && n <= 100));
  });

  it('new preferences default as approved: trailers with sound, the full intro on every launch, startup sound on', () => {
    assert.deepEqual([DEFAULT_PREFERENCES.appearance.trailers, DEFAULT_PREFERENCES.appearance.startupAnimation, DEFAULT_PREFERENCES.appearance.startupSound], ['sound', 'full', true]);
    assert.ok(preferencesStore.getState().appearance.trailers);
  });
});

describe('home: four things only', () => {
  it('plans exactly Popular movies then Popular series, preferring the "top" catalog', () => {
    const addons = [addon('com.linvo.cinemeta', [catalog('movie', 'year'), catalog('movie', 'top', 'Popular'), catalog('series', 'top', 'Popular'), catalog('series', 'imdbRating')])];
    const plan = planRows(addons, tr);
    assert.deepEqual(
      plan.map((p) => `${p.ref.catalog.type}/${p.ref.catalog.id}`),
      ['movie/top', 'series/top'],
    );
    assert.deepEqual(
      plan.map((p) => p.title),
      ['Popular movies', 'Popular series'],
    );
  });

  it('falls back to the first catalog of the type, and to any two catalogs without movies or series', () => {
    assert.equal(popularCatalog([addon('x', [catalog('movie', 'new')])], 'movie')?.catalog.id, 'new');
    assert.equal(planRows([addon('x', [catalog('tv', 'a'), catalog('tv', 'b'), catalog('tv', 'c')])], tr).length, 2);
  });
});

describe('Movies / Series: compact filters', () => {
  it('shows common genres first, at most six, keeping a chosen rare genre visible', () => {
    const genres = ['Western', 'Comedy', 'Action', 'Drama', 'Horror', 'Sci-Fi', 'Thriller', 'Animation', 'Musical'];
    assert.deepEqual(quickGenres(genres), ['Action', 'Comedy', 'Drama', 'Sci-Fi', 'Thriller', 'Animation']);
    assert.equal(quickGenres(genres, 'Musical')[0], 'Musical');
    assert.deepEqual(quickGenres(['Western', 'Musical']), ['Western', 'Musical']);
  });

  it('counts only filters hidden in the panel that differ from the defaults', () => {
    assert.equal(hiddenFilterCount({ catalogKey: null, sort: 'default', text: '' }, 'a', false), 0);
    assert.equal(hiddenFilterCount({ catalogKey: 'a', sort: 'default', text: ' ' }, 'a', false), 0);
    assert.equal(hiddenFilterCount({ catalogKey: 'b', sort: 'rating', text: 'x' }, 'a', true), 4);
  });
});

describe('trailers', () => {
  it('reads trailer ids from trailers and trailerStreams, real trailers before clips, only YouTube-shaped ids', () => {
    const m = normalizeMetaDetail(
      {
        meta: {
          id: 'tt1',
          type: 'movie',
          name: 'X',
          trailers: [
            { source: 'clipAAAAAAA', type: 'Clip' },
            { source: 'trailer0001', type: 'Trailer' },
            { source: 'bad id!', type: 'Trailer' },
          ],
          trailerStreams: [{ title: 'Trailer', ytId: 'stream00001' }, { ytId: 'trailer0001' }],
        },
      },
      'a',
    )!;
    assert.deepEqual(m.trailerYtIds, ['trailer0001', 'stream00001', 'clipAAAAAAA']);
  });

  it('builds only privacy-enhanced embed URLs for valid ids, muted when asked', () => {
    assert.equal(embedUrl('../evil', { muted: false }), null);
    const u = new URL(embedUrl('trailer0001', { muted: true, origin: 'https://appassets.androidplatform.net' })!);
    assert.equal(u.origin, 'https://www.youtube-nocookie.com');
    assert.equal(u.pathname, '/embed/trailer0001');
    assert.equal(u.searchParams.get('mute'), '1');
    assert.equal(u.searchParams.get('autoplay'), '1');
    assert.equal(u.searchParams.get('controls'), '0');
    assert.ok(isYouTubeId('dQw4w9WgXcQ') && !isYouTubeId('a b'));
  });

  it('trusts player messages only from YouTube origins and only for the playing/ended/error states', () => {
    const msg = (o: unknown) => JSON.stringify(o);
    assert.equal(readPlayerMessage('https://www.youtube-nocookie.com', msg({ event: 'infoDelivery', info: { playerState: 1 } })), 'playing');
    assert.equal(readPlayerMessage('https://www.youtube.com', msg({ event: 'onStateChange', info: 0 })), 'ended');
    assert.equal(readPlayerMessage('https://www.youtube.com', msg({ event: 'onError', info: 150 })), 'error');
    assert.equal(readPlayerMessage('https://evil.example', msg({ event: 'infoDelivery', info: { playerState: 1 } })), null);
    assert.equal(readPlayerMessage('https://www.youtube.com', 'not json'), null);
    assert.equal(readPlayerMessage('https://www.youtube.com', { event: 'onError' }), null);
    assert.equal(readPlayerMessage('https://www.youtube.com', msg({ event: 'infoDelivery', info: { playerState: 3 } })), 'buffering');
    assert.equal(readPlayerMessage('https://www.youtube.com', msg({ event: 'onStateChange', info: 2 })), 'paused');
  });

  it('lays the player out small and scales it to cover its area with over-scan', async () => {
    const { coverScale } = await import('../../src/features/trailers/trailers');
    assert.equal(coverScale({ width: 1920, height: 1080 }, 1).toFixed(2), '3.00');
    assert.ok(coverScale({ width: 1920, height: 760 }) > 3);
    assert.equal(coverScale({ width: 0, height: 0 }), 1);
  });
});

describe('voice input', () => {
  it('uses Greek or English recognition from the app language', () => {
    assert.equal(speechLanguage('el'), 'el-GR');
    assert.equal(speechLanguage('en'), 'en-US');
  });

  it('maps recogniser errors to the few messages the screen explains', () => {
    assert.equal(webSpeechError('not-allowed'), 'permission');
    assert.equal(webSpeechError('no-speech'), 'no-match');
    assert.equal(webSpeechError('audio-capture'), 'audio');
    assert.equal(webSpeechError('weird'), 'client');
    assert.equal(toVoiceError('permission'), 'permission');
    assert.equal(toVoiceError('<script>'), 'client');
  });

  it('Android TV: drives the system recogniser through the bridge and reads its events', () => {
    const calls: string[] = [];
    const g = globalThis as Record<string, unknown>;
    g.LumioNative = { speechAvailable: () => true, startSpeech: (l: string) => calls.push(`start:${l}`), stopSpeech: () => calls.push('stop') };
    try {
      assert.equal(voiceAvailable(), true);
      const seen: string[] = [];
      listen('el', { onListening: () => seen.push('listening'), onPartial: (t) => seen.push(`partial:${t}`), onFinal: (t) => seen.push(`final:${t}`), onError: (e) => seen.push(`error:${e}`), onEnd: () => seen.push('end') });
      const send = (o: unknown) => (g.__lumioNativeAppEvent as (j: string) => void)(JSON.stringify(o));
      send({ type: 'speech', state: 'listening' });
      send({ type: 'speech', state: 'partial', text: 'μια αστεία' });
      send({ type: 'speech', state: 'final', text: 'μια αστεία ταινία' });
      send({ type: 'speech', state: 'end' });
      send({ type: 'speech', state: 'final', text: 'late event is ignored' });
      assert.deepEqual(calls, ['start:el-GR']);
      assert.deepEqual(seen, ['listening', 'partial:μια αστεία', 'final:μια αστεία ταινία', 'end']);
    } finally {
      delete g.LumioNative;
    }
  });

  it('reports voice as unavailable when neither the bridge nor the Web Speech API exists', () => {
    assert.equal(voiceAvailable(), false);
    const errors: string[] = [];
    listen('en', { onFinal: () => undefined, onError: (e) => errors.push(e) });
    assert.deepEqual(errors, ['unavailable']);
  });
});

describe('home: Continue strip', () => {
  it('shows whole minutes left, nothing when unknown or finished', async () => {
    const { minutesLeft } = await import('../../src/features/home/HomeScreen');
    assert.equal(minutesLeft({ position: 1500, duration: 2700 }), 20);
    assert.equal(minutesLeft({ position: 2700, duration: 2700 }), null);
    assert.equal(minutesLeft(undefined), null);
  });
});

describe('trailer button on Android TV', () => {
  it('hands a valid id to the YouTube app when the host has one, otherwise plays in the page', async () => {
    const { openInYouTubeApp } = await import('../../src/features/trailers/trailers');
    const g = globalThis as Record<string, unknown>;
    assert.equal(openInYouTubeApp('dQw4w9WgXcQ'), false, 'no host');
    const opened: string[] = [];
    g.LumioNative = { openYouTube: (id: string) => (opened.push(id), true) };
    try {
      assert.equal(openInYouTubeApp('dQw4w9WgXcQ'), true);
      assert.equal(openInYouTubeApp('bad id!'), false);
      assert.deepEqual(opened, ['dQw4w9WgXcQ']);
      g.LumioNative = { openYouTube: () => false };
      assert.equal(openInYouTubeApp('dQw4w9WgXcQ'), false, 'no YouTube app → in-page player');
    } finally {
      delete g.LumioNative;
    }
  });
});

describe('trailers inside LUMIO: size per device, lighter when it stalls', () => {
  it('starts at 720p on LG TVs, 480p on lighter Android boxes', () => {
    assert.equal(TRAILER_SIZES[trailerStartSize('mid', 'webos')].height, 720);
    assert.equal(TRAILER_SIZES[trailerStartSize('low', 'android')].height, 480);
    assert.equal(TRAILER_SIZES[trailerStartSize('mid', 'android')].height, 480);
    assert.equal(TRAILER_SIZES[trailerStartSize('high', 'android')].height, 720);
  });
  it('two stops within 30 s → one size down; never below 480p; old stops forgotten', () => {
    assert.equal(nextTrailerSize(1, [1000], 2000), 1);
    assert.equal(nextTrailerSize(1, [1000, 20_000], 25_000), 2);
    assert.equal(nextTrailerSize(2, [1000, 2000], 3000), 2);
    assert.equal(nextTrailerSize(1, [1000, 40_000], 45_000), 1);
  });
});

describe('trailers on LG webOS: through the LUMIO trailer page', () => {
  it('only local-file copies of LUMIO use the page; only a valid video id goes in its address', () => {
    assert.equal(needsTrailerPage('file:'), true);
    assert.equal(needsTrailerPage('https:'), false);
    assert.equal(trailerPageUrl('abcdEFGH123', { muted: false }), `${TRAILER_PAGE_URL}?v=abcdEFGH123&mute=0`);
    assert.equal(trailerPageUrl('javascript:alert(1)', { muted: false }), null);
  });
  it("the page's state messages are read like YouTube's own; other origins are ignored", () => {
    const msg = JSON.stringify({ event: 'onStateChange', info: 1 });
    assert.equal(readPlayerMessage('https://kleanthis1996.github.io', msg), 'playing');
    assert.equal(readPlayerMessage('https://evil.example', msg), null);
  });
  it("the page's inline script matches its Content-Security-Policy hash (it would not run otherwise)", () => {
    const html = readFileSync('docs/player/trailer.html', 'utf8');
    const script = html.match(/<script>([\s\S]*?)<\/script>/)![1];
    const hash = createHash('sha256').update(script).digest('base64');
    assert.ok(html.includes(`'sha256-${hash}'`));
  });
});
