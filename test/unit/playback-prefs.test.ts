import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { audioLanguageOrder, chooseAudioTrack } from '../../src/playback/tracks';
import type { AudioTrack } from '../../src/playback/types';
import { DEFAULT_PREFERENCES, restorePreferences, SUBTITLE_BOTTOM, SUBTITLE_TEXT } from '../../src/stores/preferences';
import { MockPlaybackEngine } from '../../src/playback/engines/mockEngine';
import { RoutingEngine } from '../../src/playback/engines/routingEngine';
import { NativeBridgeEngine, type NativeBridge } from '../../src/playback/engines/nativeBridgeEngine';
import { libraryActions, libraryStore } from '../../src/stores/library';

const track = (id: string, language: string | undefined, selected = false): AudioTrack => ({ id, language, selected });

describe('audio language: English first', () => {
  const elEn = [track('a0', 'ell', true), track('a1', 'eng')];

  it('1. English and Greek tracks: English is chosen by default, even when Greek is the stream default', () => {
    const d = chooseAudioTrack(elEn, { preferred: DEFAULT_PREFERENCES.audio.language === 'en' ? 'en' : null, appLocale: 'el' });
    assert.equal(DEFAULT_PREFERENCES.audio.language, 'en');
    assert.deepEqual([d.track?.id, d.reason, d.switchNeeded], ['a1', 'preferred', true]);
  });

  it('2. no English track: a real alternative is chosen — app language, else the stream default — never a missing one', () => {
    const frEl = [track('a0', 'fre', true), track('a1', 'gre')];
    assert.deepEqual(chooseAudioTrack(frEl, { preferred: 'en', appLocale: 'el' }).track?.id, 'a1', 'Greek app → Greek');
    const d = chooseAudioTrack(frEl, { preferred: 'en', appLocale: 'en' });
    assert.deepEqual([d.track?.id, d.reason, d.switchNeeded], ['a0', 'stream-default', false], 'otherwise keep the stream default');
    const greekPreferred = chooseAudioTrack([track('a0', 'fre', true), track('a1', 'eng')], { preferred: 'el', appLocale: 'el' });
    assert.deepEqual([greekPreferred.track?.id, greekPreferred.reason], ['a1', 'fallback'], 'Greek preferred but missing → English');
  });

  it('3. a language picked by hand for the title wins while the stream has it, and is ignored when it does not', () => {
    assert.equal(chooseAudioTrack(elEn, { preferred: 'en', manual: 'el', appLocale: 'en' }).track?.id, 'a0');
    assert.equal(chooseAudioTrack([track('a0', 'eng', true), track('a1', 'fre')], { preferred: 'en', manual: 'el', appLocale: 'en' }).reason, 'preferred');
  });

  it('"Original" keeps the stream default; no tracks or no languages → nothing to decide', () => {
    assert.deepEqual(chooseAudioTrack(elEn, { preferred: null, appLocale: 'en' }).track?.id, 'a0');
    assert.equal(chooseAudioTrack([], { preferred: 'en', appLocale: 'en' }).track, null);
    const unlabeled = chooseAudioTrack([track('a0', undefined, true), track('a1', undefined)], { preferred: 'en', appLocale: 'en' });
    assert.deepEqual([unlabeled.track?.id, unlabeled.switchNeeded], ['a0', false]);
  });

  it('gives the native player the same order', () => {
    assert.deepEqual(audioLanguageOrder('en', 'el'), ['en', 'el']);
    assert.deepEqual(audioLanguageOrder('el', 'el', 'fr'), ['fr', 'el', 'en']);
    assert.deepEqual(audioLanguageOrder(null, 'el'), []);
  });

  it('remembers a hand-picked language per title, and forgets it on request', () => {
    libraryActions.setAudioChoice('tt1', 'el');
    assert.equal(libraryStore.getState().audioChoice.tt1, 'el');
    libraryActions.setAudioChoice('tt1', 'not a language');
    assert.equal(libraryStore.getState().audioChoice.tt1, undefined);
  });
});

describe('preferences migration and subtitle geometry', () => {
  it('moves the old default ("auto") to English once, keeps explicit choices, keeps a later "Original"', () => {
    assert.equal(restorePreferences({ audio: { language: 'auto' } }, 2)?.audio.language, 'en');
    assert.equal(restorePreferences({ audio: { language: 'el' } }, 2)?.audio.language, 'el');
    assert.equal(restorePreferences({ audio: { language: 'auto' } }, 3)?.audio.language, 'auto');
    assert.equal(restorePreferences({ subtitles: { position: 'nonsense' } }, 3)?.subtitles.position, 'standard');
    assert.equal(restorePreferences({ appearance: { startupAnimation: 'short' } }, 3)?.appearance.startupAnimation, 'full', 'old default → full intro');
    assert.equal(restorePreferences({ appearance: { startupAnimation: 'short' } }, 4)?.appearance.startupAnimation, 'short', 'a later choice stays');
  });

  it('keeps every subtitle position at or above the TV safe area (5 %) and low in the picture', () => {
    for (const f of Object.values(SUBTITLE_BOTTOM)) assert.ok(f >= 0.05 && f <= 0.15, String(f));
    assert.ok(SUBTITLE_BOTTOM.standard > 0.05, 'standard sits above the TV safe area');
    assert.ok(SUBTITLE_BOTTOM.lower < SUBTITLE_BOTTOM.standard && SUBTITLE_BOTTOM.standard < SUBTITLE_BOTTOM.higher);
    assert.ok(SUBTITLE_TEXT.small < SUBTITLE_TEXT.medium && SUBTITLE_TEXT.medium < SUBTITLE_TEXT.large);
  });
});

describe('engines apply changes live', () => {
  it('8. switching audio in the (simulated) player keeps playing at the same position', async () => {
    MockPlaybackEngine.startupMs = 1;
    const e = new MockPlaybackEngine();
    await e.load({ kind: 'mock', url: 'mock://x/y?duration=600&audio=el,en' } as never, { startPosition: 120 });
    assert.deepEqual(
      e.getState().audioTracks.map((t) => [t.language, t.selected]),
      [
        ['el', true],
        ['en', false],
      ],
    );
    const before = e.getState().position;
    e.setAudioTrack('m1');
    assert.equal(e.getState().audioTracks.find((t) => t.selected)?.language, 'en');
    assert.equal(e.getState().position, before);
    assert.notEqual(e.getState().status, 'loading');
    e.destroy?.();
  });

  it('the routing engine forwards the subtitle style to the playing engine', () => {
    const a = new MockPlaybackEngine();
    const r = new RoutingEngine([a]);
    assert.equal(r.setSubtitleStyle({ textFraction: 0.05, bottomFraction: 0.18, background: false }), true);
    assert.deepEqual(a.subtitleStyle, { textFraction: 0.05, bottomFraction: 0.18, background: false });
  });

  it('native host: sends clamped style and clean language lists; an older host reports "cannot" instead of pretending', () => {
    const calls: string[] = [];
    const base: NativeBridge = {
      protocolVersion: () => 1,
      getCapabilities: () => '{}',
      load: () => undefined,
      play: () => undefined,
      pause: () => undefined,
      seek: () => undefined,
      setVolume: () => undefined,
      setMuted: () => undefined,
      setSubtitleTrack: () => undefined,
      setAudioTrack: () => undefined,
      unload: () => undefined,
      release: () => undefined,
    };
    const newer = new NativeBridgeEngine({ ...base, setSubtitleStyle: (j) => calls.push(j), setAudioPreferences: (j) => calls.push(j) }, {} as never);
    assert.equal(newer.setSubtitleStyle({ textFraction: 9, bottomFraction: -1, background: true }), true);
    newer.setAudioPreferences(['en', 'EVIL', 'el']);
    assert.deepEqual(calls.map((c) => JSON.parse(c)), [{ textFraction: 0.1, bottomFraction: 0, background: true }, ['en', 'el']]);
    const older = new NativeBridgeEngine(base, {} as never);
    assert.equal(older.setSubtitleStyle({ textFraction: 0.05, bottomFraction: 0.12, background: true }), false);
  });
});
