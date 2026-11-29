// Performance measurements across simulated device tiers (headless Chrome + CPU throttling).
//
//   node scripts/build.mjs && CHROME_PATH=/usr/bin/google-chrome node test/perf/run.mjs
//
// What this is: a repeatable *lab* measurement of LUMIO's web layer on one machine, with the
// CPU slowed down (Chrome DevTools CPU throttling) and the device's memory / core count reported
// as a low-, mid- or high-end TV would report them. What it is not: a measurement on real
// Android TV hardware. Real-device baselines need the Android tools listed in docs/PERFORMANCE.md.
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { serveStatic } from '../../scripts/serve.mjs';
import { startLoadAddon } from './load-addon.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const PROFILES = [
  { name: 'low', label: 'Low-end (1 GB, 2 cores, CPU ÷6)', memory: 1, cores: 2, cpu: 6 },
  { name: 'mid', label: 'Mid-range (2 GB, 4 cores, CPU ÷3)', memory: 2, cores: 4, cpu: 3 },
  { name: 'high', label: 'High-end (8 GB, 8 cores, CPU ÷1)', memory: 8, cores: 8, cpu: 1 },
  // Same low-end device with adaptation overridden ("Richer"): shows what the budget saves.
  { name: 'low-forced-rich', label: 'Low-end, adaptation off (forced “Richer”)', memory: 1, cores: 2, cpu: 6, mode: 'rich' },
];

const quantile = (xs, q) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor(q * s.length))]);
};

async function measure(browser, base, addon, p) {
  const fixture = await startLoadAddon();
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'en-US' });
  await context.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await context.addInitScript(
    ({ memory, cores, url, manifest, mode }) => {
      Object.defineProperty(Navigator.prototype, 'deviceMemory', { get: () => memory });
      Object.defineProperty(Navigator.prototype, 'hardwareConcurrency', { get: () => cores });
      if (!localStorage.getItem('lumio:session')) {
        const put = (k, data) => localStorage.setItem(`lumio:${k}`, JSON.stringify({ v: 1, data }));
        put('session', { onboardingComplete: true, sourcesSetUp: true });
        put('language', { locale: 'en', chosen: true });
        put('addons', { installed: [{ transportUrl: url, manifest, enabled: true, origin: 'user', installedAt: Date.now() }] });
        if (mode) put('performance', { mode });
      }
      // Input → next frame latency, measured inside the page.
      window.__perf = { lat: [], frames: [] };
      let t0 = 0;
      addEventListener('keydown', () => (t0 = performance.now()), true);
      document.addEventListener('focusin', () => {
        if (!t0) return;
        const start = t0;
        t0 = 0;
        requestAnimationFrame(() => requestAnimationFrame(() => window.__perf.lat.push(performance.now() - start)));
      });
      window.__perfFrames = (on) => {
        if (!on) return (window.__perf.recording = false);
        window.__perf.recording = true;
        let last = 0;
        const step = (t) => {
          if (last) window.__perf.frames.push(t - last);
          last = t;
          if (window.__perf.recording) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      };
    },
    { memory: p.memory, cores: p.cores, url: fixture.url, manifest: fixture.manifest, mode: p.mode ?? null },
  );
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: p.cpu });
  await cdp.send('Performance.enable');

  const firstUsable = async () => {
    const start = Date.now();
    while (Date.now() - start < 30000) {
      const v = await page.evaluate(() => performance.getEntriesByName('lumio:first-usable')[0]?.startTime ?? null);
      if (v !== null) return Math.round(v);
      await wait(50);
    }
    return null;
  };

  await page.goto(base);
  const cold = await firstUsable();
  await wait(4000); // let the first screen settle (eager rows, posters)
  const tier = await page.evaluate(() => `${document.documentElement.dataset.perf}/${document.documentElement.dataset.effects}`);
  const afterLoad = { ...fixture.stats };
  const dom = await page.evaluate(() => ({ nodes: document.getElementsByTagName('*').length, cards: document.querySelectorAll('.card--poster').length, rows: document.querySelectorAll('.row__track').length }));

  // Remote-control navigation: along the first catalog row, then down through the rows.
  await page.evaluate(() => {
    const first = document.querySelector('.row__track .card');
    first?.focus();
    window.__perf.lat = [];
    window.__perf.frames = [];
    window.__perfFrames(true);
  });
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('ArrowRight');
    await wait(180);
  }
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('ArrowDown');
    await wait(450);
  }
  await page.evaluate(() => window.__perfFrames(false));
  const { lat, frames } = await page.evaluate(() => window.__perf);
  const metrics = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  const dom2 = await page.evaluate(() => ({ nodes: document.getElementsByTagName('*').length, cards: document.querySelectorAll('.card--poster').length }));

  // Warm start: same storage and HTTP cache, page reloaded.
  await page.reload();
  const warm = await firstUsable();

  const slow = frames.filter((d) => d > 33.4).length;
  const result = {
    profile: p.name,
    label: p.label,
    tier,
    coldFirstUsableMs: cold,
    warmFirstUsableMs: warm,
    inputLatencyMedianMs: quantile(lat, 0.5),
    inputLatencyP95Ms: quantile(lat, 0.95),
    framesSampled: frames.length,
    slowFramePct: frames.length ? Math.round((slow / frames.length) * 1000) / 10 : null,
    domNodesAfterLoad: dom.nodes,
    cardsAfterLoad: dom.cards,
    rowsAfterLoad: dom.rows,
    domNodesAfterBrowsing: dom2.nodes,
    catalogRequestsAtStart: afterLoad.catalogRequests,
    peakConcurrentCatalogRequests: fixture.stats.peakConcurrentCatalogs,
    posterRequestsAtStart: afterLoad.posterRequests,
    jsHeapMb: Math.round((metrics.JSHeapUsedSize / 1048576) * 10) / 10,
  };
  await context.close();
  fixture.server.close();
  return result;
}

const server = await serveStatic(join(root, 'dist'), 0);
const base = `http://127.0.0.1:${server.address().port}`;
const args = process.getuid?.() === 0 ? ['--no-sandbox'] : [];
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, args } : { channel: 'chrome', args });
// Each profile runs RUNS times in a fresh context; every numeric metric reports the median.
const RUNS = Number(process.env.PERF_RUNS ?? 3);
const median = (xs) => {
  const s = xs.filter((x) => typeof x === 'number').sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};
const results = [];
for (const p of PROFILES) {
  const runs = [];
  for (let i = 0; i < RUNS; i++) runs.push(await measure(browser, base, null, p));
  const r = { ...runs[0], runs: RUNS };
  for (const k of Object.keys(r)) if (typeof r[k] === 'number' && k !== 'runs') r[k] = median(runs.map((x) => x[k]));
  results.push(r);
  console.info(JSON.stringify(r));
}
await browser.close();
server.close();

const out = join(root, 'test/perf/results.json');
await writeFile(out, JSON.stringify({ measuredAt: new Date().toISOString(), environment: 'headless Chrome on a cloud server, CPU throttling via DevTools; not real TV hardware', runsPerProfile: RUNS, statistic: 'median', results }, null, 2));

const cols = [
  ['Profile', 'label'],
  ['Tier / effects', 'tier'],
  ['Cold start → usable (ms)', 'coldFirstUsableMs'],
  ['Warm start (ms)', 'warmFirstUsableMs'],
  ['Input → frame median / p95 (ms)', (r) => `${r.inputLatencyMedianMs} / ${r.inputLatencyP95Ms}`],
  ['Slow frames (>33 ms)', (r) => `${r.slowFramePct}%`],
  ['DOM nodes (start → after browsing)', (r) => `${r.domNodesAfterLoad} → ${r.domNodesAfterBrowsing}`],
  ['Catalog requests at start (peak parallel)', (r) => `${r.catalogRequestsAtStart} (${r.peakConcurrentCatalogRequests})`],
  ['Posters fetched at start', 'posterRequestsAtStart'],
  ['JS heap (MB)', 'jsHeapMb'],
];
console.info(`\n| ${cols.map((c) => c[0]).join(' | ')} |\n| ${cols.map(() => '---').join(' | ')} |`);
for (const r of results) console.info(`| ${cols.map(([, k]) => (typeof k === 'function' ? k(r) : r[k])).join(' | ')} |`);

// Regression guards: adaptation must actually lighten the load on weak devices.
const by = Object.fromEntries(results.map((r) => [r.profile, r]));
const failures = [];
const check = (ok, msg) => ok || failures.push(msg);
check(by.low.tier === 'low/minimal', `low-end device detected as ${by.low.tier}`);
check(by.mid.tier === 'mid/standard', `mid-range device detected as ${by.mid.tier}`);
check(by.high.tier === 'high/rich', `high-end device detected as ${by.high.tier}`);
check(by.low.peakConcurrentCatalogRequests <= 2, `low-end ran ${by.low.peakConcurrentCatalogRequests} catalog requests at once (budget 2)`);
check(by.low.domNodesAfterLoad < by['low-forced-rich'].domNodesAfterLoad * 0.6, 'low-end budget did not reduce the DOM');
check(by.low.slowFramePct < by['low-forced-rich'].slowFramePct, 'adaptive low-end browsing was not smoother than forced rich');
check(by.low.inputLatencyMedianMs < by['low-forced-rich'].inputLatencyMedianMs, 'adaptive low-end input latency was not lower than forced rich');
check(results.every((r) => r.coldFirstUsableMs !== null && r.coldFirstUsableMs < 3000), 'a profile took over 3 s to the first usable screen');
if (failures.length) {
  console.error(`\nPerformance guards failed:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.info('\nPerformance guards passed.');
