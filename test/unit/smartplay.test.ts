import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AddonStreams, Subtitle } from '../../src/integrations/stremio/types';
import { EngineEmitter } from '../../src/playback/engines/base';
import { MockPlaybackEngine } from '../../src/playback/engines/mockEngine';
import { normalizeCandidates, parseLanguages } from '../../src/playback/normalize';
import { InMemoryFailureHistory, PlaybackOrchestrator } from '../../src/playback/orchestrator';
import { rankCandidates } from '../../src/playback/ranking';
import { pickSubtitle, toIso1, wantedSubtitleLanguage } from '../../src/playback/tracks';
import { PlaybackError, type LoadOptions, type PlaybackEngine, type PlaybackSource } from '../../src/playback/types';
import { NATIVE_CAPS } from '../fixtures/caps';

/** Engine that starts every source and lets the test fail it mid-playback. */
class LiveEngine extends EngineEmitter implements PlaybackEngine {
  readonly capabilities = { ...NATIVE_CAPS, sourceKinds: ['http' as const] };
  loads: { url: string; start?: number }[] = [];
  unloads = 0;
  failAtLoad = new Set<string>();
  async load(source: PlaybackSource, options: LoadOptions = {}) {
    this.loads.push({ url: source.url!, start: options.startPosition });
    if (this.failAtLoad.has(source.url!)) throw new PlaybackError('network', 'x');
    this.emit({ status: 'ready', position: options.startPosition ?? 0, duration: 3600 });
  }
  play() {
    this.emit({ status: 'playing' });
  }
  pause() {}
  seek(s: number) {
    this.emit({ position: s });
  }
  setVolume() {}
  setMuted() {}
  setSubtitleTrack() {}
  attach() {}
  unload() {
    this.unloads++;
    this.emit({ status: 'idle' });
  }
  destroy() {}
  // Test hooks
  progress(position: number) {
    this.emit({ status: 'playing', position });
  }
  failNow(kind: 'network' | 'decode' = 'network') {
    this.emit({ status: 'error', error: new PlaybackError(kind, 'mid-play') });
  }
  stall() {
    this.emit({ status: 'buffering' });
  }
  listenerCount() {
    return (this as unknown as { listeners: Set<unknown> }).listeners.size;
  }
}

const STREAMS: AddonStreams[] = [
  {
    addonId: 'a',
    addonName: 'A',
    streams: [
      { url: 'https://x/a.mp4', name: '2160p' },
      { url: 'https://x/b.mp4', name: '1080p' },
      { url: 'https://x/c.mp4', name: '720p' },
      { url: 'https://x/d.mp4', name: '480p' },
    ],
  },
];

function setup(opts: { stallTimeoutMs?: number; maxTotalAttempts?: number; maxAttempts?: number } = {}) {
  const engine = new LiveEngine();
  const orch = new PlaybackOrchestrator({
    engine,
    history: new InMemoryFailureHistory(),
    fetchStreams: async () => STREAMS,
    preferences: () => ({ maxResolution: 2160, preferHdr: true, hideNotWebReady: true, maxAttempts: opts.maxAttempts ?? 3 }),
    stallTimeoutMs: opts.stallTimeoutMs ?? 10_000,
    maxTotalAttempts: opts.maxTotalAttempts ?? 6,
  });
  return { engine, orch };
}

const REQ = { type: 'movie', metaId: 'm', videoId: 'm' };
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

describe('Smart Play: mid-playback failure detection and recovery', () => {
  it('switches to the next candidate at the same position when the source fails during playback', async () => {
    const { engine, orch } = setup();
    await orch.start(REQ);
    engine.progress(754);
    engine.failNow();
    await tick();
    const s = orch.getState();
    assert.equal(s.phase, 'active');
    assert.equal(s.current?.candidate.label, '1080p');
    assert.deepEqual(engine.loads.at(-1), { url: 'https://x/b.mp4', start: 754 });
    assert.equal(s.stats.recoveries, 1);
    assert.ok(engine.unloads >= 1, 'failed session was released');
  });

  it('never re-attempts a failed candidate and stops at the session cap (no infinite loop)', async () => {
    const { engine, orch } = setup({ maxTotalAttempts: 4 });
    await orch.start(REQ);
    for (let i = 0; i < 10; i++) {
      engine.progress(100 + i);
      engine.failNow();
      await tick();
    }
    const urls = engine.loads.map((l) => l.url);
    assert.equal(new Set(urls).size, urls.length, 'each candidate loaded at most once');
    assert.equal(orch.getState().phase, 'failed');
    assert.ok(orch.getState().attempts.length <= 4 + 3);
  });

  it('treats a long buffering stall as a failure and recovers', async () => {
    const { engine, orch } = setup({ stallTimeoutMs: 20 });
    await orch.start(REQ);
    engine.progress(30);
    engine.stall();
    await tick(40);
    assert.equal(orch.getState().current?.candidate.label, '1080p');
    assert.equal(orch.getState().stats.bufferingEvents, 1);
  });

  it('records buffering statistics for short stalls without switching', async () => {
    const { engine, orch } = setup({ stallTimeoutMs: 1000 });
    await orch.start(REQ);
    engine.stall();
    await tick(15);
    engine.progress(31);
    const s = orch.getState();
    assert.equal(s.current?.candidate.label, '2160p');
    assert.equal(s.stats.bufferingEvents, 1);
    assert.ok(s.stats.bufferingMs >= 10);
    assert.ok(s.stats.startupMs !== undefined);
  });

  it('does not report "active" before the engine has started the source', async () => {
    const { engine, orch } = setup();
    engine.failAtLoad.add('https://x/a.mp4');
    const phases: string[] = [];
    orch.subscribe((s) => phases.push(s.phase));
    await orch.start(REQ);
    const firstActive = phases.indexOf('active');
    assert.ok(firstActive > phases.indexOf('attempting'));
    assert.equal(orch.getState().current?.candidate.label, '1080p');
  });

  it('releases engine subscriptions and timers on dispose (lifecycle)', async () => {
    const { engine, orch } = setup({ stallTimeoutMs: 20 });
    const before = engine.listenerCount();
    await orch.start(REQ);
    engine.stall();
    orch.dispose();
    assert.equal(engine.listenerCount(), before - 1);
    await tick(40);
    assert.equal(engine.loads.length, 1, 'stall timer did not fire after dispose');
    assert.equal(orch.getState().phase, 'cancelled');
  });

  it('the simulated engine reports mid-playback failures requested by demo sources', async () => {
    MockPlaybackEngine.startupMs = 1;
    MockPlaybackEngine.tickMs = 5;
    const e = new MockPlaybackEngine();
    await e.load({ kind: 'mock', url: 'mock://lumio-demo/x?duration=600&failAfter=0.02' });
    const statuses: string[] = [];
    e.subscribe((s) => statuses.push(s.status));
    e.play();
    await tick(60);
    assert.ok(statuses.includes('error'));
    assert.equal(e.getState().error?.kind, 'network');
    e.destroy();
  });
});

describe('Smart Play: language-aware ranking', () => {
  it('parses declared audio languages only from explicit markers', () => {
    assert.deepEqual(parseLanguages('Movie.2024.1080p.GREEK.AAC'), ['el']);
    assert.deepEqual(parseLanguages('Ελληνικός ήχος'), ['el']);
    assert.deepEqual(parseLanguages('🇬🇧 English 5.1'), ['en']);
    assert.deepEqual(parseLanguages('MULTI 1080p (ENG, GRE)').sort(), ['el', 'en', 'multi']);
    assert.deepEqual(parseLanguages('1080p WEB-DL'), []);
  });

  it('prefers the preferred audio language without overriding big quality differences', () => {
    const streams: AddonStreams[] = [
      {
        addonId: 'a',
        addonName: 'A',
        streams: [
          { url: 'https://x/en.mp4', name: '1080p', description: 'English' },
          { url: 'https://x/gr.mp4', name: '1080p', description: 'Greek' },
          { url: 'https://x/multi.mp4', name: '1080p', description: 'Multi' },
          { url: 'https://x/none.mp4', name: '1080p' },
        ],
      },
    ];
    const prefs = { maxResolution: 2160, preferHdr: true, hideNotWebReady: true };
    const greek = rankCandidates(normalizeCandidates(streams), NATIVE_CAPS, { ...prefs, preferredAudio: 'el' }).map((r) => r.candidate.id);
    const cands = normalizeCandidates(streams);
    const byUrl = (u: string) => cands.find((c) => c.source.url === u)!.id;
    assert.deepEqual(greek.slice(0, 2), [byUrl('https://x/gr.mp4'), byUrl('https://x/multi.mp4')]);
    assert.equal(greek.at(-1), byUrl('https://x/en.mp4'), 'declared other-language version ranks last');
    const noPref = rankCandidates(cands, NATIVE_CAPS, { ...prefs, preferredAudio: null });
    assert.equal(noPref[0].candidate.id, byUrl('https://x/en.mp4'), 'no preference keeps addon order');
  });
});

describe('subtitle preference matching', () => {
  const subs: Subtitle[] = [
    { id: '1', url: 'https://s/en.vtt', lang: 'eng', addonId: 'a', addonName: 'A' },
    { id: '2', url: 'https://s/el.vtt', lang: 'ell', addonId: 'a', addonName: 'A' },
  ];

  it('normalises ISO 639-2 codes', () => {
    assert.equal(toIso1('gre'), 'el');
    assert.equal(toIso1('ELL'), 'el');
    assert.equal(toIso1('eng'), 'en');
  });

  it('decides the wanted language independently of the app language', () => {
    assert.equal(wantedSubtitleLanguage('off', 'el', []), null);
    assert.equal(wantedSubtitleLanguage('en', 'el', ['en']), 'en');
    assert.equal(wantedSubtitleLanguage('auto', 'el', ['en']), 'el', 'Greek UI, English audio → Greek subtitles');
    assert.equal(wantedSubtitleLanguage('auto', 'el', ['el']), null, 'Greek audio → none');
    assert.equal(wantedSubtitleLanguage('auto', 'en', []), null);
    assert.equal(wantedSubtitleLanguage('auto', 'el', []), 'el');
  });

  it('matches the wanted language and never substitutes another one silently', () => {
    assert.equal(pickSubtitle(subs, 'el').subtitle?.id, '2');
    assert.deepEqual(pickSubtitle(subs.slice(0, 1), 'el'), { subtitle: null, wanted: 'el', status: 'unavailable' });
    assert.equal(pickSubtitle(subs, null).status, 'off');
  });
});

describe('subtitle menu', () => {
  it('numbers same-language options, names the source, removes duplicates, preferred language first', async () => {
    const { subtitleMenu } = await import('../../src/playback/tracks');
    const sub = (id: string, lang: string, url: string, addonName = 'OpenSubtitles') => ({ id, lang, url, addonId: 'os', addonName });
    const menu = subtitleMenu(
      [sub('1', 'eng', 'https://s/1.srt'), sub('2', 'ell', 'https://s/2.srt'), sub('3', 'gre', 'https://s/3.srt'), sub('2b', 'ell', 'https://s/2.srt'), sub('4', 'ell', 'https://v/emb.vtt', 'Torrentio')],
      { preferred: 'el', appLocale: 'el', embeddedUrls: new Set(['https://v/emb.vtt']), inVideo: 'in the video', languageName: (c) => (c.startsWith('e') && c !== 'eng' ? 'Greek' : c === 'gre' ? 'Greek' : 'English') },
    );
    assert.deepEqual(
      menu.map((m) => `${m.label} · ${m.source}`),
      ['Greek 1 · OpenSubtitles', 'Greek 2 · OpenSubtitles', 'Greek 3 · in the video', 'English · OpenSubtitles'],
    );
  });
});
