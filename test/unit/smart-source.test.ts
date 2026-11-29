import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AddonDescriptor, AddonStreams, RawStream } from '../../src/integrations/stremio/types';
import { INITIAL_ENGINE_STATE } from '../../src/playback/engines/base';
import { expectedContent, originalLanguageOf, runtimeSecondsOf } from '../../src/playback/content';
import { normalizeCandidates } from '../../src/playback/normalize';
import { InMemoryFailureHistory, PlaybackOrchestrator, type StabilityHistory } from '../../src/playback/orchestrator';
import { checkContent, declaredEpisodes, estimatedBitrate, rankCandidates } from '../../src/playback/ranking';
import { chooseAudioTrack } from '../../src/playback/tracks';
import type { AudioTrack, EngineState, PlaybackEngine, PlaybackSource } from '../../src/playback/types';
import { NATIVE_CAPS } from '../fixtures/caps';
import { SCENARIOS, runScenarios } from '../perf/selection-scenarios';

const c = (file: string, label = 'x') => ({ label, detail: '', filename: file });

describe('smart source selection: content verification', () => {
  it('bonus material is excluded; the film with a commentary *track* is not', () => {
    assert.equal(checkContent(c('Arrival.2016.Making.Of.1080p.mkv')).exclude?.code, 'not-main-content');
    assert.equal(checkContent(c('Arrival.2016.Deleted.Scenes.mkv')).exclude?.code, 'not-main-content');
    assert.equal(checkContent(c('Arrival.2016.Interview.with.the.cast.mkv')).exclude?.code, 'not-main-content');
    assert.equal(checkContent(c('Arrival.2016.2160p.REMUX.+.Commentary.mkv')).commentary, undefined);
    assert.equal(checkContent({ label: '4K', detail: 'Audio: English | English (Commentary)', filename: 'Arrival.2016.2160p.mkv' }).commentary, undefined);
    assert.equal(checkContent(c("Arrival.2016.Director's.Commentary.1080p.mkv")).commentary, true);
  });

  it('a film whose title is a bonus word is not mistaken for bonus material', () => {
    assert.equal(checkContent(c('The.Interview.2014.1080p.BluRay.mkv'), { title: 'The Interview', year: 2014 }).exclude, undefined);
    assert.equal(checkContent(c('Extras.S01E02.720p.mkv'), { title: 'Extras', season: 1, episode: 2 }).exclude, undefined);
  });

  it('a "sample" is excluded only when the size says it is a clip', () => {
    assert.equal(checkContent({ ...c('Movie.Sample.mkv'), quality: { sizeBytes: 40 * 1024 ** 2 } }).exclude?.code, 'not-main-content');
    assert.equal(checkContent({ ...c('Movie.Sample.Group.1080p.mkv'), quality: { sizeBytes: 8 * 1024 ** 3 } }).exclude, undefined);
  });

  it('episodes: other episodes and seasons are excluded; season packs of the right season are kept', () => {
    assert.deepEqual(declaredEpisodes('Show.S01E02E03.1080p'), { season: 1, episodes: [2, 3] });
    assert.deepEqual(declaredEpisodes('Show 1x05 720p'), { season: 1, episodes: [5] });
    const exp = { title: 'Show', season: 1, episode: 3 };
    assert.equal(checkContent(c('Show.S01E02E03.1080p.mkv'), exp).exclude, undefined);
    assert.equal(checkContent(c('Show.S01E04.1080p.mkv'), exp).exclude?.code, 'wrong-episode');
    assert.equal(checkContent(c('Show.S02.Complete.1080p'), exp).exclude?.code, 'wrong-episode');
    assert.equal(checkContent(c('Show.S01.Complete.1080p'), exp).exclude, undefined);
  });

  it('another year is a different film (±1 tolerated, e.g. festival vs release year)', () => {
    assert.equal(checkContent(c('Dune.1984.1080p.mkv'), { title: 'Dune', year: 2021 }).yearMismatch, true);
    assert.equal(checkContent(c('Dune.2020.1080p.mkv'), { title: 'Dune', year: 2021 }).yearMismatch, undefined);
    assert.equal(checkContent(c('Blade.Runner.2049.2017.1080p.mkv'), { title: 'Blade Runner 2049', year: 2017 }).yearMismatch, undefined);
  });
});

describe('smart source selection: metadata helpers', () => {
  it('original language only when stated; runtime parsing', () => {
    assert.equal(originalLanguageOf({ language: 'Spanish, English' }), 'es');
    assert.equal(originalLanguageOf({ language: 'en' }), 'en');
    assert.equal(originalLanguageOf({ language: undefined }), undefined);
    assert.equal(originalLanguageOf({ language: 'Klingon' }), undefined);
    assert.equal(runtimeSecondsOf('116 min'), 6960);
    assert.equal(runtimeSecondsOf('2h 10min'), 7800);
    assert.equal(runtimeSecondsOf('N/A'), undefined);
    const e = expectedContent({ name: 'Arrival', year: 2016, runtime: '116 min', language: 'English', type: 'movie' }, null);
    assert.deepEqual(e, { title: 'Arrival', year: 2016, season: undefined, episode: undefined, runtimeSec: 6960, originalLanguage: 'en' });
  });

  it('bitrate from size ÷ runtime, never guessed', () => {
    assert.equal(estimatedBitrate({ quality: { sizeBytes: 60 * 1024 ** 3 } as never }, 6960)! > 70e6, true);
    assert.equal(estimatedBitrate({ quality: { sizeBytes: null } as never }, 6960), null);
    assert.equal(estimatedBitrate({ quality: { sizeBytes: 10 } as never }, undefined), null);
  });
});

describe('smart source selection: audio (scenarios 4–6)', () => {
  const tr = (id: string, language: string, extra: Partial<AudioTrack> = {}): AudioTrack => ({ id, language, selected: false, ...extra });
  it('5. English film: English original, never the English commentary', () => {
    const d = chooseAudioTrack([tr('c', 'eng', { label: 'Commentary', selected: true, isDefault: true }), tr('o', 'eng', { channels: 6 }), tr('d', 'ger')], { preferred: 'en', appLocale: 'el', original: 'en' });
    assert.equal(d.track?.id, 'o');
  });
  it('6. Non-English film: the original language when the metadata states it; English otherwise', () => {
    const tracks = [tr('en', 'eng', { selected: true }), tr('es', 'spa', { isDefault: true })];
    assert.deepEqual([chooseAudioTrack(tracks, { preferred: 'en', appLocale: 'el', original: 'es' }).track?.id, chooseAudioTrack(tracks, { preferred: 'en', appLocale: 'el', original: 'es' }).reason], ['es', 'original']);
    assert.equal(chooseAudioTrack(tracks, { preferred: 'en', appLocale: 'el' }).track?.id, 'en');
    // A hand pick always wins.
    assert.equal(chooseAudioTrack(tracks, { preferred: 'en', appLocale: 'el', original: 'es', manual: 'en' }).track?.id, 'en');
  });
});

describe('smart source selection: ranking scenarios (1, 2, 3, 7, 8, 11, 12)', () => {
  for (const r of runScenarios()) {
    it(`${r.id}. ${r.scenario} → ${r.expected}`, () => assert.equal(r.chosen, r.expected));
  }
  it('every scenario is covered', () => assert.ok(SCENARIOS.length >= 12));

  it('a commentary version never wins on resolution or bitrate', () => {
    const streams: RawStream[] = [
      { url: 'https://x/a', name: '2160p HDR DV Atmos', behaviorHints: { filename: "Movie.2020.Director's.Commentary.2160p.DV.HDR10.REMUX.mkv", videoSize: 80 * 1024 ** 3 } },
      { url: 'https://x/b', name: '480p', behaviorHints: { filename: 'Movie.2020.480p.x264.mkv', videoSize: 1024 ** 3 } },
    ];
    const ranked = rankCandidates(normalizeCandidates([{ addonId: 'a', addonName: 'A', streams }]), NATIVE_CAPS, { maxResolution: 2160, preferHdr: true, hideNotWebReady: true, expected: { title: 'Movie', year: 2020 } });
    assert.equal(ranked[0].candidate.quality.resolution, 480);
  });
});

/* ------------------------------------------------------------------ playback health (9, 10) */

class FakeEngine implements PlaybackEngine {
  readonly capabilities = { ...NATIVE_CAPS, sourceKinds: ['http' as const] };
  loads: string[] = [];
  private listeners = new Set<(s: EngineState) => void>();
  state: EngineState = { ...INITIAL_ENGINE_STATE };
  async load(source: PlaybackSource) {
    this.loads.push(source.url!);
  }
  emit(patch: Partial<EngineState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l(this.state));
  }
  play() {}
  pause() {}
  seek() {}
  setVolume() {}
  setMuted() {}
  setSubtitleTrack() {}
  getState() {
    return this.state;
  }
  subscribe(l: (s: EngineState) => void) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  attach() {}
  unload() {}
  destroy() {}
}

function healthSetup() {
  let now = 1_000_000;
  const engine = new FakeEngine();
  const records: Record<string, { rebuffers: number; bufferingMs: number; playedMs: number }[]> = {};
  const stability: StabilityHistory = { snapshot: () => ({}), record: (id, s) => (records[id] ??= []).push(s) };
  const streams: AddonStreams[] = [{ addonId: 'a', addonName: 'A', streams: [
    { url: 'https://x/4k.mkv', name: '2160p', behaviorHints: { filename: 'M.2160p.HEVC.mkv', videoSize: 40 * 1024 ** 3 } },
    { url: 'https://x/1080.mkv', name: '1080p', behaviorHints: { filename: 'M.1080p.x264.mkv', videoSize: 8 * 1024 ** 3 } },
  ] }];
  const orch = new PlaybackOrchestrator({
    engine,
    history: new InMemoryFailureHistory(),
    stability,
    fetchStreams: async () => streams,
    preferences: () => ({ maxResolution: 2160, preferHdr: true, hideNotWebReady: true, maxAttempts: 3 }),
    now: () => now,
  });
  const advance = (ms: number) => (now += ms);
  /** Plays for `playMs`, then buffers for `bufMs` (position keeps pace with play time). */
  let pos = 0;
  const cycle = (playMs: number, bufMs: number) => {
    for (let t = 0; t < playMs; t += 1000) {
      advance(1000);
      pos += 1;
      engine.emit({ status: 'playing', position: pos });
    }
    engine.emit({ status: 'buffering', position: pos });
    advance(bufMs);
    engine.emit({ status: 'playing', position: pos });
  };
  return { engine, orch, cycle, records, advance };
}

describe('playback health: measured rebuffering', () => {
  it('9. starts fast but keeps buffering → moves to a lighter version, keeps the position, records it', async () => {
    const { engine, orch, cycle, records } = healthSetup();
    await orch.start({ type: 'movie', metaId: 'm', videoId: 'm' });
    assert.equal(engine.loads[0], 'https://x/4k.mkv');
    cycle(20_000, 3000);
    cycle(20_000, 3000);
    assert.equal(engine.loads.length, 1, 'two stops are not yet "unstable"');
    cycle(20_000, 3000);
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(engine.loads, ['https://x/4k.mkv', 'https://x/1080.mkv']);
    const st = orch.getState();
    assert.equal(st.attempts.some((a) => a.error?.kind === 'unstable'), true);
    assert.equal(records[st.attempts[0].candidateId][0].rebuffers, 3, 'the stops are remembered for this source');
    orch.dispose();
  });

  it('a stop to buffer right after a seek is not counted', async () => {
    const { engine, orch, advance } = healthSetup();
    await orch.start({ type: 'movie', metaId: 'm', videoId: 'm' });
    let pos = 10;
    for (let i = 0; i < 6; i++) {
      advance(10_000);
      engine.emit({ status: 'playing', position: pos });
      pos += 600; // jump ahead
      engine.emit({ status: 'buffering', position: pos });
      advance(2000);
      engine.emit({ status: 'playing', position: pos });
    }
    assert.equal(engine.loads.length, 1);
    orch.dispose();
  });

  it('stable playback is never interrupted for a higher resolution', async () => {
    const { engine, orch, cycle } = healthSetup();
    await orch.start({ type: 'movie', metaId: 'm', videoId: 'm' });
    for (let i = 0; i < 10; i++) cycle(60_000, 0);
    assert.equal(engine.loads.length, 1);
    orch.dispose();
  });
});

describe('fast start: not waiting for the slowest addon', () => {
  it('starts once an addon has sources + grace; late answers arrive as fallbacks', async () => {
    const { fetchStreamsEarly } = await import('../../src/integrations/stremio/streams/streams');
    const manifest = (id: string) => ({ id, name: id, version: '1', resources: [{ name: 'stream' }], types: ['movie'], catalogs: [] });
    const addons = [
      { transportUrl: 'https://fast.example/manifest.json', manifest: manifest('fast') },
      { transportUrl: 'https://slow.example/manifest.json', manifest: manifest('slow') },
    ] as unknown as AddonDescriptor[];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      const slow = String(url).includes('slow');
      await new Promise((r) => setTimeout(r, slow ? 1500 : 20));
      return new Response(JSON.stringify({ streams: [{ url: `https://${slow ? 'slow' : 'fast'}.example/v.mp4`, name: '1080p' }] }), { headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    try {
      const t0 = Date.now();
      const r = await fetchStreamsEarly(addons, 'movie', 'tt1', { graceMs: 100, cacheTtlMs: 0 });
      assert.ok(Date.now() - t0 < 1000, 'did not wait for the slow addon');
      assert.deepEqual(r.results.map((x) => x.addonId), ['fast']);
      const late = await r.late!;
      assert.deepEqual(late.map((x) => x.addonId), ['fast', 'slow']);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
