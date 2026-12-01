import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { audioCodecName, audioRoleOf, chooseAudioTrack, isRegularAudio, playingTrack, unplayableMainTrack } from '../../src/playback/tracks';
import { audioNeeds } from '../../src/playback/ranking';
import type { AudioTrack } from '../../src/playback/types';
import { MockPlaybackEngine } from '../../src/playback/engines/mockEngine';
import { cueAt, parseSubtitles, type Cue } from '../../src/playback/subtitles/cues';
import { assessTiming, findFittingSubtitle, PAL_FIX, rankSubtitles, releaseSimilarity } from '../../src/playback/subtitles/discovery';
import type { Subtitle } from '../../src/integrations/stremio/types';

const tr = (id: string, language: string, extra: Partial<AudioTrack> = {}): AudioTrack => ({ id, language, selected: false, ...extra });
const choose = (tracks: AudioTrack[], preferred: string | null = 'en') => chooseAudioTrack(tracks, { preferred, appLocale: 'el' });

describe('bug report: audio acceptance criteria', () => {
  it('1. Chinese (stream default) + English original → English', () => {
    const d = choose([tr('zh', 'chi', { selected: true, active: true, isDefault: true }), tr('en', 'eng')]);
    assert.equal(d.track?.id, 'en');
    assert.equal(d.switchNeeded, true);
  });

  it('2. English commentary + English original → the original, whatever the order', () => {
    const commentaryFirst = [tr('c', 'eng', { label: "Director's Commentary", selected: true, isDefault: true }), tr('o', 'eng', { label: 'English 5.1', channels: 6 })];
    assert.equal(choose(commentaryFirst).track?.id, 'o');
    const declaredRole = [tr('c', 'eng', { role: 'commentary', selected: true }), tr('o', 'eng', { role: 'main' })];
    assert.equal(choose(declaredRole).track?.id, 'o');
  });

  it('3. English commentary but no English original → never the commentary', () => {
    const d = choose([tr('it', 'ita', { selected: true, isDefault: true }), tr('c', 'eng', { label: 'Commentary by the cast' })]);
    assert.equal(d.track?.id, 'it');
    assert.notEqual(d.track?.id, 'c');
  });

  it('4. No English original → the main audio of the next available language', () => {
    const d = choose([tr('ad', 'fre', { label: 'Audiodescription', role: 'description' }), tr('fr', 'fre', { isDefault: true }), tr('de', 'ger')]);
    assert.equal(d.track?.id, 'fr');
    // Audio description only when asked for in accessibility settings.
    const withAd = chooseAudioTrack([tr('ad', 'eng', { label: 'English Audio Description' }), tr('en', 'eng')], { preferred: 'en', appLocale: 'en', wantDescription: true });
    assert.equal(withAd.track?.id, 'ad');
  });

  it('5. The language shown is the track that is really playing, not the one last requested', () => {
    const tracks = [tr('en', 'eng', { selected: true, active: false }), tr('zh', 'chi', { active: true })];
    assert.equal(playingTrack(tracks)?.language, 'chi');
    // And the mock engine reports the switch as active.
    const e = new MockPlaybackEngine();
    let last: AudioTrack[] = [];
    e.subscribe((s) => (last = s.audioTracks));
    return e.load({ kind: 'mock', url: 'mock://lumio-demo/x?duration=600&audio=zh,en:commentary,en' }).then(() => {
      assert.equal(playingTrack(last)?.language, 'zh');
      const d = choose(last);
      assert.equal(d.track?.label, 'EN');
      e.setAudioTrack(d.track!.id);
      assert.equal(playingTrack(last)?.label, 'EN');
      assert.equal(audioRoleOf(last[1]), 'commentary');
      e.destroy();
    });
  });

  it('roles from labels: commentary, description and extras are not regular soundtracks', () => {
    assert.equal(isRegularAudio({ id: 'x', selected: false, label: 'Commentary with director' }), false);
    assert.equal(isRegularAudio({ id: 'x', selected: false, label: 'English AD' }), false);
    assert.equal(isRegularAudio({ id: 'x', selected: false, label: 'Karaoke' }), false);
    assert.equal(isRegularAudio({ id: 'x', selected: false, label: 'English Dolby Atmos' }), true);
    assert.equal(isRegularAudio({ id: 'x', selected: false, label: 'Σχόλια σκηνοθέτη' }), false);
  });
});

const srt = (cues: [number, number][]) =>
  cues
    .map(([a, b], i) => {
      const f = (t: number) => new Date(t * 1000).toISOString().slice(11, 23).replace('.', ',');
      return `${i + 1}\n${f(a)} --> ${f(b)}\n<i>Line ${i + 1}</i>\n`;
    })
    .join('\n');
const evenly = (n: number, last: number): [number, number][] => Array.from({ length: n }, (_, i) => [5 + (i * (last - 5)) / n, 5 + (i * (last - 5)) / n + 2]);

describe('subtitles: parsing and rendering', () => {
  it('parses SRT and VTT, strips markup, finds the line at a time', () => {
    const cues = parseSubtitles('WEBVTT\n\n00:00:01.000 --> 00:00:03.500 line:90%\n{\\an8}<b>Hello</b>\nthere\n\n00:00:04.000 --> 00:00:05.000\nBye');
    assert.deepEqual(cues.map((c) => c.text), ['Hello\nthere', 'Bye']);
    assert.equal(cueAt(cues, 2), 'Hello\nthere');
    assert.equal(cueAt(cues, 3.7), null);
    assert.equal(cueAt(cues, 4.5), 'Bye');
    assert.equal(parseSubtitles(srt([[1, 2]]))[0].text, 'Line 1');
  });
});

describe('subtitles: timing check against the video', () => {
  const duration = 6000;
  const cuesFor = (last: number) => parseSubtitles(srt(evenly(400, last)));

  it('accepts a subtitle that ends before the credits', () => {
    assert.equal(assessTiming(cuesFor(5700), duration).reason, 'ok');
  });
  it('corrects a 23.976 → 25 fps mismatch when it is clear-cut', () => {
    const t = assessTiming(cuesFor(5900 / PAL_FIX), duration);
    assert.deepEqual([t.ok, t.reason], [true, 'fps-corrected']);
    assert.ok(Math.abs(t.scale - 0.959) < 0.001);
  });
  it('rejects obviously incompatible files', () => {
    assert.equal(assessTiming(cuesFor(9000), duration).reason, 'longer-than-video');
    assert.equal(assessTiming(cuesFor(1500), duration).reason, 'too-short-for-video');
    assert.equal(assessTiming(parseSubtitles(srt([[1, 2], [3, 4]])), duration).reason, 'too-few-lines');
  });
});

describe('subtitles: discovery across providers', () => {
  const sub = (id: string, lang: string, url: string, addonId = 'a'): Subtitle => ({ id, lang, url, addonId, addonName: addonId });

  it('ranks the stream’s own subtitles, then release-name matches, keeping provider order otherwise', () => {
    const subs = [sub('1', 'eng', 'https://s/1.srt'), sub('2', 'eng', 'https://s/Movie.2019.1080p.BluRay.x264-GRP.srt'), sub('3', 'gre', 'https://s/3.srt'), sub('4', 'eng', 'https://e/own.srt', 'stream')];
    const ranked = rankSubtitles(subs, 'en', { embeddedUrls: new Set(['https://e/own.srt']), filename: 'Movie.2019.1080p.BluRay.x264-GRP.mkv' });
    assert.deepEqual(ranked.map((s) => s.id), ['4', '2', '1']);
    assert.ok(releaseSimilarity('Movie.2019.1080p.BluRay.x264-GRP', 'Movie.2019.1080p.BluRay.x264-GRP.mkv') > 0.9);
  });

  it('skips unfit and unreachable files, and returns the first that fits (bounded)', async () => {
    const bodies: Record<string, string> = {
      'https://x/short.srt': srt(evenly(300, 1200)),
      'https://x/fail.srt': '',
      'https://x/good.srt': srt(evenly(300, 5600)),
    };
    let calls = 0;
    const fetcher = (async (url: string) => {
      calls++;
      if (url.includes('fail')) return new Response('nope', { status: 404 });
      return new Response(bodies[url]);
    }) as unknown as typeof fetch;
    const ranked = ['short', 'fail', 'good'].map((n) => sub(n, 'en', `https://x/${n}.srt`));
    const found = await findFittingSubtitle(ranked, 6000, { fetcher });
    assert.equal(found?.sub.id, 'good');
    assert.equal(calls, 3);
    const none = await findFittingSubtitle(ranked, 6000, { fetcher, skip: new Set(['https://x/good.srt']) });
    assert.equal(none, null);
    const limited = await findFittingSubtitle(ranked.slice(0, 2), 6000, { fetcher, limit: 1 });
    assert.equal(limited, null);
  });

  it('a corrected subtitle comes back already rescaled', async () => {
    const fetcher = (async () => new Response(srt(evenly(300, 5900 / PAL_FIX)))) as unknown as typeof fetch;
    const found = await findFittingSubtitle([sub('p', 'en', 'https://x/pal.srt')], 6000, { fetcher });
    assert.equal(found?.timing.reason, 'fps-corrected');
    const last = found!.cues.reduce((m: number, c: Cue) => Math.max(m, c.end), 0);
    assert.ok(last <= 6000 + 20);
  });
});

describe('commentary picked when the main soundtrack cannot be played on the device', () => {
  // A 4K remux: English TrueHD (the box can't play it), English commentary (AC-3), Italian (AC-3).
  const remux = () => [
    tr('a0', 'eng', { label: 'English TrueHD Atmos 7.1', channels: 8, isDefault: true, supported: false, codec: 'audio/true-hd' }),
    tr('a1', 'eng', { label: 'Commentary with the director', channels: 2, selected: true, active: true }),
    tr('a2', 'ita', { channels: 6 }),
  ];

  it('never stays on the commentary just because it is the only playable English track', () => {
    const d = choose(remux());
    assert.equal(d.track?.id, 'a2');
    assert.notEqual(d.track?.id, 'a1');
  });

  it('reports the unplayable English main track, so the player tries another version', () => {
    assert.equal(unplayableMainTrack(remux(), 'en')?.id, 'a0');
    assert.equal(audioCodecName('audio/true-hd'), 'Dolby TrueHD');
    // A version whose English main track plays: nothing to do.
    assert.equal(unplayableMainTrack([tr('x', 'eng', { channels: 6 }), tr('y', 'eng', { supported: false })], 'en'), null);
  });

  it('only a commentary is playable: anything else first, commentary as the very last resort', () => {
    const onlyCommentary = [tr('a0', 'eng', { supported: false }), tr('a1', 'eng', { label: 'Commentary', selected: true })];
    assert.equal(choose(onlyCommentary).track?.id, 'a1');
    const withDescription = [tr('a0', 'eng', { supported: false }), tr('a1', 'eng', { label: 'Commentary', selected: true }), tr('a2', 'eng', { label: 'English AD' })];
    assert.equal(choose(withDescription).track?.id, 'a2');
  });

  it('unlabelled tracks in one language: the full soundtrack beats a stereo track, even if the player started on the stereo one', () => {
    const d = choose([tr('a0', 'eng', { channels: 6 }), tr('a1', 'eng', { channels: 2, selected: true, active: true })]);
    assert.equal(d.track?.id, 'a0');
  });

  it('Smart Play ranks a TrueHD-only version below one the device can play, when the device says so', () => {
    const base = { label: 'x', detail: '', filename: undefined };
    assert.deepEqual(audioNeeds({ ...base, quality: { audio: 'atmos' }, label: '2160p TrueHD Atmos' } as never), ['truehd']);
    assert.deepEqual(audioNeeds({ ...base, quality: { audio: 'atmos' }, label: '2160p DDP5.1 Atmos' } as never), ['eac3-joc', 'eac3']);
    assert.equal(audioNeeds({ ...base, quality: { audio: 'ac3' } } as never), null);
  });
});

describe('Greek subtitle files in old encodings', () => {
  it('reads Windows-1253 Greek as Greek, and UTF-8 / UTF-16 as they are', async () => {
    const { decodeSubtitleText } = await import('../../src/playback/subtitles/discovery');
    // "Καλημέρα" in Windows-1253.
    const cp1253 = new Uint8Array([0xca, 0xe1, 0xeb, 0xe7, 0xec, 0xdd, 0xf1, 0xe1]);
    assert.equal(decodeSubtitleText(cp1253, 'gre'), 'Καλημέρα');
    assert.equal(decodeSubtitleText(cp1253, 'el'), 'Καλημέρα');
    assert.equal(decodeSubtitleText(new TextEncoder().encode('Καλημέρα'), 'el'), 'Καλημέρα');
    const utf16 = new Uint8Array([0xff, 0xfe, ...[...'Γεια'].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8])]);
    assert.equal(decodeSubtitleText(utf16, 'el'), 'Γεια');
    // Western files in Windows-1252: "café".
    assert.equal(decodeSubtitleText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]), 'fr'), 'café');
  });

  it('checks up to ten Greek files, a few at a time, and keeps the best-ranked that fits', async () => {
    const { findFittingSubtitle } = await import('../../src/playback/subtitles/discovery');
    const lines = (n: number, end: number) => Array.from({ length: n }, (_, i) => `${i + 1}\n${t(i * (end / n))} --> ${t(i * (end / n) + 2)}\nΓραμμή ${i}\n`).join('\n');
    const t = (sec: number) => new Date(sec * 1000).toISOString().slice(11, 23).replace('.', ',');
    const bodies = new Map<string, string>();
    const ranked = Array.from({ length: 12 }, (_, i) => {
      const url = `https://x/el${i}.srt`;
      bodies.set(url, i === 8 || i === 9 ? lines(300, 5600) : lines(5, 100));
      return { id: `el${i}`, url, lang: 'ell', addonId: 'a', addonName: 'A' };
    });
    const fetcher = (async (url: string) => new Response(bodies.get(url))) as unknown as typeof fetch;
    const found = await findFittingSubtitle(ranked, 6000, { fetcher });
    assert.equal(found?.sub.id, 'el8', 'the 9th file fits: found, and the better-ranked of the two');
    assert.equal(await findFittingSubtitle(ranked, 6000, { fetcher, limit: 8 }), null);
  });
});
