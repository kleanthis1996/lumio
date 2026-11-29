/**
 * Source-selection benchmark (Node, simulated engine): how long ranking takes for many sources,
 * and how long Smart Play takes from Play to a started source, with addons answering after a
 * realistic delay. Run with `node scripts/bench-selection.mjs`. Numbers are machine-specific:
 * compare runs on the same machine only.
 */
import type { AddonDescriptor, AddonStreams, RawStream } from '../../src/integrations/stremio/types';
import { fetchStreams, fetchStreamsEarly } from '../../src/integrations/stremio/streams/streams';
import { MockPlaybackEngine } from '../../src/playback/engines/mockEngine';
import { normalizeCandidates } from '../../src/playback/normalize';
import { InMemoryFailureHistory, PlaybackOrchestrator } from '../../src/playback/orchestrator';
import { rankCandidates } from '../../src/playback/ranking';
import { NATIVE_CAPS } from '../fixtures/caps';

const RES = ['2160p', '1080p', '720p'];
const EXTRA = ['', 'HDR10', 'DV', 'x265', 'x264', 'TrueHD Atmos', 'DDP5.1', 'AAC', 'Commentary', 'Featurette', 'ITA ENG'];
function streams(n: number): RawStream[] {
  return Array.from({ length: n }, (_, i) => ({
    url: `https://cdn${i % 7}.example/file${i}.mkv`,
    name: `Provider ${i % 5}\n${RES[i % 3]}`,
    description: `Movie.Title.2021.${RES[i % 3]}.${EXTRA[i % EXTRA.length]}.WEB-DL\n💾 ${(2 + (i % 30)).toFixed(1)} GB`,
    behaviorHints: { filename: `Movie.Title.2021.${RES[i % 3]}.${EXTRA[i % EXTRA.length].replace(/ /g, '.')}.mkv`, videoSize: (2 + (i % 30)) * 1024 ** 3 },
  }));
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

export async function run() {
  const out: Record<string, number> = {};
  const addonStreams: AddonStreams[] = [{ addonId: 'a', addonName: 'A', streams: streams(150) }];
  const candidates = normalizeCandidates(addonStreams);
  const times: number[] = [];
  for (let i = 0; i < 300; i++) {
    const t0 = performance.now();
    rankCandidates(candidates, NATIVE_CAPS, { maxResolution: 2160, preferHdr: true, hideNotWebReady: true, preferredAudio: 'en' });
    times.push(performance.now() - t0);
  }
  out.rank150Ms = Math.round(median(times) * 1000) / 1000;

  const startTimes: number[] = [];
  for (let i = 0; i < 20; i++) {
    const engine = new MockPlaybackEngine();
    const orch = new PlaybackOrchestrator({
      engine,
      history: new InMemoryFailureHistory(),
      fetchStreams: () => new Promise((r) => setTimeout(() => r([{ addonId: 'demo', addonName: 'Demo', streams: [{ url: 'mock://lumio-demo/x?duration=6000&q=2160', name: '2160p' }, ...streams(60)] }]), 300)),
      preferences: () => ({ maxResolution: 2160, preferHdr: true, hideNotWebReady: true, maxAttempts: 3 }),
    });
    const t0 = performance.now();
    await orch.start({ type: 'movie', metaId: 'm', videoId: 'm' });
    startTimes.push(performance.now() - t0);
    orch.dispose();
    engine.destroy();
  }
  out.playToStartedMs = Math.round(median(startTimes));
  out.selectionOverheadMs = Math.round((median(startTimes) - 300) * 10) / 10;

  // Addons answering at 300 ms and 6 s: waiting for all (previous behaviour) vs early start.
  const manifest = (id: string) => ({ id, name: id, version: '1', resources: [{ name: 'stream' }], types: ['movie'], catalogs: [] });
  const addons = [
    { transportUrl: 'https://fast.example/manifest.json', manifest: manifest('fast') },
    { transportUrl: 'https://slow.example/manifest.json', manifest: manifest('slow') },
  ] as unknown as AddonDescriptor[];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    await new Promise((r) => setTimeout(r, String(url).includes('slow') ? 6000 : 300));
    return new Response(JSON.stringify({ streams: streams(20) }), { headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    let t0 = performance.now();
    await fetchStreams(addons, 'movie', 'tt1', { cacheTtlMs: 0 });
    out.sourcesReadyWaitAllMs = Math.round(performance.now() - t0);
    t0 = performance.now();
    await fetchStreamsEarly(addons, 'movie', 'tt1', { cacheTtlMs: 0 });
    out.sourcesReadyEarlyMs = Math.round(performance.now() - t0);
  } finally {
    globalThis.fetch = realFetch;
  }
  return out;
}
