import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BUDGETS, effectiveTier, lowerTier } from '../../src/performance/budget';
import { sizedImageUrl, targetWidthPx } from '../../src/performance/images';
import { JankTracker, summarizeFrames } from '../../src/performance/jank';
import { Limiter } from '../../src/performance/limiter';
import { browserSignals, classifyDevice, parseNativeProfile, snapRefresh } from '../../src/performance/profile';
import { resourceCache } from '../../src/services/resource';

describe('performance: device classification', () => {
  it('puts weak hardware in the low tier and says why', () => {
    assert.equal(classifyDevice({ source: 'native', lowRamDevice: true, memoryGb: 2, cores: 4 }).tier, 'low');
    assert.equal(classifyDevice({ source: 'native', memoryGb: 1, cores: 4 }).tier, 'low');
    assert.equal(classifyDevice({ source: 'native', memoryGb: 2, cores: 4, memoryClassMb: 96 }).tier, 'low');
    const d = classifyDevice({ source: 'browser', memoryGb: 4, cores: 2 });
    assert.equal(d.tier, 'low');
    assert.ok(d.reasons.some((r) => r.includes('2 CPU cores')));
  });

  it('typical 2 GB quad-core box is mid; fast boxes are high', () => {
    assert.equal(classifyDevice({ source: 'native', memoryGb: 2, cores: 4, memoryClassMb: 192 }).tier, 'mid');
    assert.equal(classifyDevice({ source: 'native', memoryGb: 4, cores: 8, memoryClassMb: 256 }).tier, 'high');
    assert.equal(classifyDevice({ source: 'native', memoryGb: 4, cores: 8, memoryClassMb: 192 }).tier, 'mid', 'small heap budget keeps it mid');
  });

  it('no information never downgrades a device', () => {
    assert.equal(classifyDevice({ source: 'browser' }).tier, 'mid');
  });

  it('validates the native profile and ignores garbage', () => {
    const s = parseNativeProfile(JSON.stringify({ totalRamMb: 2048, lowRamDevice: false, memoryClassMb: 192, cpuCores: 4, refreshRates: [50, 60, 'x', 9999], maxHwDecodeHeight: 2160, sdkInt: 28, model: 'TV' }));
    assert.deepEqual(s && [s.memoryGb, s.cores, s.refreshHz, s.maxHwDecodeHeight, s.sdkInt], [2, 4, 60, 2160, 28]);
    assert.equal(parseNativeProfile('nope'), null);
    assert.equal(parseNativeProfile('[1,2]'), null);
    assert.equal(parseNativeProfile(JSON.stringify({ cpuCores: -1 }))?.cores, undefined);
  });

  it('reads browser signals defensively', () => {
    assert.deepEqual(browserSignals({ deviceMemory: 2, hardwareConcurrency: 4, connection: { saveData: true } } as never), { source: 'browser', memoryGb: 2, cores: 4, saveData: true });
    assert.deepEqual(browserSignals({} as never), { source: 'browser', memoryGb: undefined, cores: undefined, saveData: false });
  });

  it('snaps measured refresh rates', () => {
    assert.equal(snapRefresh(59.2), 60);
    assert.equal(snapRefresh(49.7), 50);
    assert.equal(snapRefresh(118), 120);
  });
});

describe('performance: budgets and effective tier', () => {
  it('every tier keeps every feature; only quantities differ', () => {
    for (const b of Object.values(BUDGETS)) {
      assert.ok(b.rowWindow >= 10 && b.catalogConcurrency >= 1 && b.eagerRows >= 1);
    }
    assert.ok(BUDGETS.low.maxPosterPx < BUDGETS.mid.maxPosterPx && BUDGETS.mid.maxPosterPx < BUDGETS.high.maxPosterPx);
  });

  it('combines detection, user choice, jank and memory pressure', () => {
    assert.equal(effectiveTier('high', 'auto', null, null), 'high');
    assert.equal(effectiveTier('high', 'auto', 'mid', null), 'mid', 'sustained jank lowers auto');
    assert.equal(effectiveTier('low', 'rich', 'low', null), 'high', 'explicit choice wins over jank');
    assert.equal(effectiveTier('high', 'rich', null, 'low'), 'low', 'memory pressure always wins');
    assert.equal(effectiveTier('high', 'light', null, null), 'low');
    assert.equal(lowerTier('low'), 'low');
  });
});

describe('performance: artwork sizing', () => {
  it('rewrites TMDB to the smallest sharp variant', () => {
    assert.equal(sizedImageUrl('https://image.tmdb.org/t/p/original/abc.jpg', 300, 'poster'), 'https://image.tmdb.org/t/p/w342/abc.jpg');
    assert.equal(sizedImageUrl('https://image.tmdb.org/t/p/w500/abc.jpg', 150, 'poster'), 'https://image.tmdb.org/t/p/w154/abc.jpg');
    assert.equal(sizedImageUrl('https://image.tmdb.org/t/p/w780/b.jpg', 1920, 'backdrop'), 'https://image.tmdb.org/t/p/original/b.jpg');
  });

  it('rewrites Metahub size variants', () => {
    assert.equal(sizedImageUrl('https://images.metahub.space/poster/large/tt1/img', 185, 'poster'), 'https://images.metahub.space/poster/small/tt1/img');
    assert.equal(sizedImageUrl('https://images.metahub.space/background/medium/tt1/img', 1920, 'backdrop'), 'https://images.metahub.space/background/large/tt1/img');
  });

  it('leaves unknown hosts, data URLs and bad input untouched', () => {
    for (const u of ['https://example.com/p.jpg?w=500', 'data:image/png;base64,AAAA', 'not a url', undefined]) assert.equal(sizedImageUrl(u, 200, 'poster'), u);
  });

  it('computes on-screen device pixels, capped by the budget', () => {
    assert.equal(targetWidthPx(13.5, 16, 1, 1, 500), 216);
    assert.equal(targetWidthPx(13.5, 16, 2, 1, 342), 342, '4K output capped');
    assert.equal(targetWidthPx(13.5, 16, 1, 0.5, 500), 108, 'scaled-down preview');
  });
});

describe('performance: request limiter', () => {
  const deferred = () => {
    let resolve!: () => void;
    const p = new Promise<void>((r) => (resolve = r));
    return { p, resolve };
  };

  it('never exceeds the concurrency and serves higher priority first', async () => {
    const lim = new Limiter(2);
    const gates = [deferred(), deferred(), deferred(), deferred()];
    const order: number[] = [];
    let peak = 0;
    let running = 0;
    const job = (i: number) => async () => {
      running++;
      peak = Math.max(peak, running);
      order.push(i);
      await gates[i].p;
      running--;
    };
    const all = [lim.run(job(0)), lim.run(job(1)), lim.run(job(2), { priority: -5 }), lim.run(job(3), { priority: 5 })];
    await Promise.resolve();
    assert.deepEqual(order, [0, 1]);
    gates[0].resolve();
    await new Promise((r) => setTimeout(r, 1));
    assert.deepEqual(order, [0, 1, 3], 'priority 5 jumps ahead of -5');
    gates.forEach((g) => g.resolve());
    await Promise.all(all);
    assert.equal(peak, 2);
  });

  it('a request cancelled while queued never runs', async () => {
    const lim = new Limiter(1);
    const gate = deferred();
    const first = lim.run(() => gate.p);
    const ac = new AbortController();
    let ran = false;
    const second = lim.run(
      async () => {
        ran = true;
      },
      { signal: ac.signal },
    );
    ac.abort();
    await assert.rejects(second);
    gate.resolve();
    await first;
    assert.equal(ran, false);
    assert.equal(lim.stats.queued, 0);
  });
});

describe('performance: smoothness tracking', () => {
  it('flags sustained slow frames, not a single hiccup', () => {
    const t = new JankTracker(5, 3);
    const smooth = summarizeFrames(Array(60).fill(16.7), 16.7);
    const janky = summarizeFrames([...Array(30).fill(16.7), ...Array(30).fill(50)], 16.7);
    assert.equal(janky.slowFrames, 30);
    assert.equal(t.add(janky), false);
    assert.equal(t.add(smooth), false);
    assert.equal(t.add(janky), false);
    assert.equal(t.add(janky), true, 'third janky burst in the window');
    assert.equal(t.add(summarizeFrames([100, 100], 16.7)), false, 'too short to judge');
  });
});

describe('performance: cache trimming', () => {
  it('drops the oldest unused entries but keeps those on screen', async () => {
    resourceCache.clear();
    const unsub: (() => void)[] = [];
    for (let i = 0; i < 5; i++) {
      unsub.push(resourceCache.subscribe(`k${i}`, () => undefined));
      await resourceCache.fetch(`k${i}`, async () => i);
    }
    unsub[4] = () => undefined; // k4 stays subscribed ("on screen")
    unsub.slice(0, 4).forEach((u) => u());
    resourceCache.trim(1);
    assert.equal(resourceCache.get('k4').status, 'success', 'in use: kept');
    assert.equal(resourceCache.get('k3').status, 'success', 'newest unused: kept');
    assert.equal(resourceCache.get('k0').status, 'idle', 'oldest unused: dropped');
    resourceCache.clear();
  });
});
