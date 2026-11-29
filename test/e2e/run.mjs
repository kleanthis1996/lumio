// End-to-end tests: drive the built app (dist/) in headless Chrome with the keyboard only,
// the way a TV remote would.   npm run test:e2e   (CHROME_PATH=/path/to/chrome to override)
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { serveStatic } from '../../scripts/serve.mjs';
import { startTestAddon } from '../../scripts/test-addon.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
let server, addonServer, browser, page, base, addonUrl;
const consoleErrors = [];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const press = async (key, times = 1) => {
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(key);
    await wait(150);
  }
};
const focusedId = () => page.evaluate(() => document.activeElement?.getAttribute('data-nav-id') ?? document.activeElement?.tagName ?? null);
const waitForFocus = async (predicate, timeout = 5000) => {
  const start = Date.now();
  let id;
  while (Date.now() - start < timeout) {
    id = await focusedId();
    if (predicate(id)) return id;
    await wait(80);
  }
  throw new Error(`focus condition not met; focused: ${id}`);
};
const pressUntil = async (key, predicate, max = 10) => {
  for (let i = 0; i < max; i++) {
    if (predicate(await focusedId())) return;
    await press(key);
  }
  assert.ok(predicate(await focusedId()), `could not reach target with ${key}; focused ${await focusedId()}`);
};
const goto = async (path, ms = 900) => {
  await page.evaluate((p) => {
    location.hash = p;
  }, path);
  await wait(ms);
};
/** Shows the player controls (as moving the remote would), then opens "Subtitles & audio". */
const openTracks = async () => {
  await page.mouse.move(400 + Math.random() * 50, 300);
  await page.waitForSelector('[data-nav-id="player:tracks"]', { timeout: 3000 });
  await page.evaluate(() => document.querySelector('[data-nav-id="player:tracks"]').click());
  await page.waitForSelector('.modal', { timeout: 3000 });
};
const introGone = (p = page) => p.waitForSelector('[data-testid="startup-intro"]', { state: 'detached', timeout: 16000 });
const debug = (fn) => page.evaluate((f) => window.__lumioDebug[f](), fn);
const shot = (name) => page.screenshot({ path: join(root, 'test/e2e/artifacts', `${name}.png`) }).catch(() => undefined);

before(async () => {
  await mkdir(join(root, 'test/e2e/artifacts'), { recursive: true });
  server = await serveStatic(join(root, 'dist'), 0);
  base = `http://127.0.0.1:${server.address().port}`;
  addonServer = await startTestAddon(0);
  addonUrl = `http://127.0.0.1:${addonServer.address().port}/manifest.json`;
  const args = process.getuid?.() === 0 ? ['--no-sandbox'] : [];
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, args } : { channel: 'chrome', args });
  page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, locale: 'en-US' });
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && consoleErrors.push(m.text()));
  page.on('pageerror', (e) => consoleErrors.push(e.message));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await page.goto(base);
});

after(async () => {
  await browser?.close();
  server?.close();
  addonServer?.close();
});

describe('LUMIO end-to-end (remote / keyboard only)', () => {
  it('first launch: the full brand intro plays over the loading app, and any key skips it', async () => {
    const intro = await page.waitForSelector('[data-testid="startup-intro"]', { timeout: 3000 });
    assert.equal(await intro.getAttribute('data-mode'), 'full');
    await wait(900);
    assert.equal(await page.getAttribute('[data-testid="startup-intro"]', 'data-kind'), 'video', 'the approved intro film plays');
    assert.ok(await page.evaluate(() => document.querySelector('.startup-intro__video').currentTime > 0.2), 'the film is running');
    // TVs draw video on their own plane: the element itself must not be transformed or faded.
    assert.deepEqual(await page.evaluate(() => { const cs = getComputedStyle(document.querySelector('.startup-intro__video')); return [cs.transform, cs.opacity]; }), ['none', '1']);
    await page.keyboard.press('Escape');
    await introGone();
    assert.equal(await page.evaluate(() => location.hash.includes('onboarding') || location.hash === ''), true, 'the skip key did nothing else');
  });

  it('if the intro film cannot play, the drawn intro is used and start-up still completes', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const p = await ctx.newPage();
    await p.route(/lumio-intro\.mp4/, (r) => r.abort());
    await p.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await p.goto(base);
    await p.waitForSelector('[data-testid="startup-intro"][data-kind="drawn"]', { timeout: 4000 });
    await introGone(p);
    await p.waitForSelector('.language-choices', { timeout: 6000 });
    await ctx.close();
  });

  it('onboarding: language suggested from the device, then the Stremio account step (demo chosen here)', async () => {
    await page.waitForSelector('.language-choices', { timeout: 6000 });
    assert.equal(await waitForFocus((id) => id?.startsWith('lang:')), 'lang:en');
    await press('Enter');
    // No Stremio service in this test: the QR code cannot be created, so "New code" is offered.
    assert.ok((await waitForFocus((id) => id === 'onboarding:use-password' || id === 'onboarding:newcode'))?.startsWith('onboarding:'), 'setup opens on the account step');
    assert.ok(await page.isVisible('text=Connect your Stremio account'));
    assert.ok(await page.isVisible('text=Scan with your phone'));
    await pressUntil('ArrowDown', (id) => ['onboarding:demo', 'onboarding:skip', 'onboarding:back'].includes(id));
    await pressUntil('ArrowLeft', (id) => id === 'onboarding:demo');
    await press('Enter');
    await page.waitForSelector('.hero__title', { timeout: 6000 });
    await waitForFocus((id) => id?.startsWith('hero:play'));
    assert.ok(await page.isVisible('.demo-badge'), 'demo content is labelled');
  });

  it('Standard mode shows the simple navigation with text labels only', async () => {
    const labels = await page.locator('.topnav__item').allTextContents();
    assert.deepEqual(labels, ['Home', 'Movies', 'Series', 'Discover', 'LUMIO AI', 'My List', 'Search', 'Settings']);
    await press('ArrowUp');
    assert.equal(await focusedId(), 'nav:home', 'Up from the hero reaches the navigation on the current page');
    await press('ArrowRight', 2);
    assert.equal(await focusedId(), 'nav:series');
    await press('ArrowDown');
    assert.ok((await focusedId()).startsWith('hero:'), 'Down returns to the content');
  });

  it('carousels: predictable rows and per-row memory', async () => {
    await pressUntil('ArrowDown', (id) => id?.includes('/movie/trending:'));
    await press('ArrowRight', 3);
    const fourth = await focusedId();
    await press('ArrowDown');
    assert.ok((await focusedId()).includes('/series/popular:'));
    await press('ArrowUp');
    assert.equal(await focusedId(), fourth);
  });

  it('details: Enter opens, Back restores focus; Standard mode has no source controls', async () => {
    const card = await focusedId();
    await press('Enter');
    await waitForFocus((id) => id?.startsWith('details:play:'));
    assert.equal(await page.locator('[data-nav-id^="details:sources:"]').count(), 0);
    assert.ok(await page.isVisible('[data-nav-id="screen:back"]'), 'a visible Back button exists');
    await press('Escape');
    await waitForFocus((id) => id === card, 5000);
  });

  it('My List persists across a restart', async () => {
    await goto('/details/movie/lumiodemo%3Asignal-fire', 1500);
    await waitForFocus((id) => id?.startsWith('details:play:'));
    await press('ArrowRight');
    assert.equal(await focusedId(), 'details:list:lumiodemo:signal-fire');
    await press('Enter');
    await page.waitForSelector('text=In My List');
    await page.reload();
    await introGone();
    await page.waitForSelector('.app', { timeout: 6000 });
    await goto('/library');
    await page.waitForSelector('[data-nav-id="library:lumiodemo:signal-fire"]');
  });

  it('Smart Play: one Play button, automatic fallback when the best source fails, no technical info', async () => {
    await goto('/play/movie/lumiodemo%3Asmall-hours', 400);
    await page.waitForSelector('.player__sim-banner', { timeout: 8000 });
    assert.deepEqual(await debug('attempts'), ['failed', 'success']);
    assert.equal(await page.locator('.player__source-chip').count(), 0, 'no source info in Standard mode');
    assert.equal(await page.locator('[data-nav-id="player:sources"]').count(), 0);
    await waitForFocus((id) => id === 'player:toggle');
    await press(' ');
    assert.equal(await page.getAttribute('[data-nav-id="player:toggle"]', 'aria-label'), 'Play');
    await press(' ');
  });

  it('Smart Play: recovers automatically when the source fails during playback, keeping the position', async () => {
    // "Iron Orchard": its best demo source drops 45 s in, by design.
    await goto('/play/movie/lumiodemo%3Airon-orchard', 400);
    await page.waitForSelector('.player__sim-banner', { timeout: 8000 });
    await waitForFocus((id) => id === 'player:toggle');
    await press('ArrowUp');
    assert.equal(await focusedId(), 'player:seek');
    await press('ArrowRight', 4);
    const start = Date.now();
    while ((await debug('recoveries')) < 1 && Date.now() - start < 12000) await wait(200);
    assert.equal(await debug('recoveries'), 1);
    while ((await debug('phase')) !== 'active' && Date.now() - start < 15000) await wait(200);
    assert.equal(await debug('phase'), 'active');
    const position = await page.evaluate(() => Number(document.querySelector('.seekbar')?.getAttribute('aria-valuenow')));
    assert.ok(position >= 40, `position preserved after recovery (${position}s)`);
    await shot('recovered');
  });

  it('application lifecycle: going to the background pauses and saves the exact position', async () => {
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await wait(300);
    assert.equal(await debug('engineStatus'), 'paused');
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('lumio:library')).data.progress['lumiodemo:iron-orchard']?.position ?? 0);
    assert.ok(saved >= 40, `progress saved on hide (${saved}s)`);
    await page.evaluate(() => {
      delete document.visibilityState;
      document.dispatchEvent(new Event('visibilitychange'));
    });
  });

  it('application lifecycle: leaving the player releases the playback session', async () => {
    // Back walks the history: this player, the previous player, then the app.
    for (let i = 0; i < 3 && !(await page.isVisible('.app')); i++) {
      await press('Escape');
      await wait(600);
    }
    await page.waitForSelector('.app', { timeout: 5000 });
    assert.equal(await debug('phase'), 'cancelled');
    assert.equal(await debug('engineStatus'), 'idle');
  });

  it('audio: when the English soundtrack can’t be played, another version is used — never the commentary', async () => {
    await goto('/play/movie/lumiodemo%3Anorthbound', 400);
    await page.waitForSelector('.player__sim-banner', { timeout: 8000 });
    await page.waitForFunction(() => window.__lumioDebug.audio().replace('*', '') === 'en,el', null, { timeout: 10000 });
    await page.waitForFunction(() => /en\*/.test(window.__lumioDebug.audio()), null, { timeout: 5000 });
    assert.equal(await debug('phase'), 'active');
    await goto('/', 600);
  });

  it('Start from beginning: on the title page next to Resume; plays from 0:00', async () => {
    await goto('/details/movie/lumiodemo%3Airon-orchard', 900);
    await page.waitForSelector('[data-nav-id="details:start-over:lumiodemo:iron-orchard"]', { timeout: 5000 });
    assert.match(await page.textContent('[data-nav-id="details:play:lumiodemo:iron-orchard"]'), /Resume/);
    await page.click('[data-nav-id="details:start-over:lumiodemo:iron-orchard"]');
    await page.waitForSelector('.player__sim-banner', { timeout: 8000 });
    await page.waitForFunction(() => window.__lumioDebug.phase() === 'active', null, { timeout: 8000 });
    assert.ok((await debug('position')) < 10, `starts at the beginning (${await debug('position')}s)`);
    assert.match(await page.evaluate(() => location.hash), /fresh=1/);
    await goto('/', 600);
  });

  it('audio: English first, a hand-picked language is kept, preference changes apply live without restarting', async () => {
    // The audio column shows languages; the one playing has the check.
    const status = () => page.textContent('.tracks-panel__col:nth-of-type(1) .option.is-selected');
    await goto('/play/movie/lumiodemo%3Apaper-suns', 400);
    await page.waitForSelector('.player__sim-banner', { timeout: 8000 });
    await page.waitForFunction(() => window.__lumioDebug.audio().includes('*'), null, { timeout: 5000 });
    await page.waitForFunction(() => /en\*/.test(window.__lumioDebug.audio()), null, { timeout: 5000 });
    // The best demo source has Greek, English commentary and English: the English *original* plays.
    assert.equal(await page.evaluate(() => window.__lumioDebug.audio()), 'el,en,en*', 'English main track, not the commentary');
    await openTracks();
    assert.match(await status(), /English/);
    const audioOptions = await page.$$eval('.tracks-panel__col:nth-of-type(1) .option', (els) => els.map((e) => e.textContent));
    assert.deepEqual(audioOptions, ['English', 'Greek'], 'one row per language, no commentary, no technical labels');
    // 3 + 8: pick Greek by hand — switches in place, position kept.
    const before = await debug('position');
    await page.click('.tracks-panel__col:nth-of-type(1) .option:has-text("Greek")');
    await page.waitForFunction(() => /el\*/.test(window.__lumioDebug.audio()));
    assert.ok((await debug('position')) >= before, 'no restart, no position reset');
    assert.equal(await debug('phase'), 'active');
    // 7: reopening the title keeps the hand-picked Greek.
    await goto('/', 600);
    await goto('/play/movie/lumiodemo%3Apaper-suns', 400);
    await page.waitForFunction(() => /el\*/.test(window.__lumioDebug.audio()), null, { timeout: 8000 });
    await openTracks();
    assert.match(await status(), /Greek/);
    // 4: changing the preferred language while playing applies at once (and replaces the hand pick).
    await page.click('[data-nav-id="player:subs-look"]');
    await page.click('[data-nav-id="live-audio:el"]');
    await page.click('[data-nav-id="live-audio:en"]');
    await page.waitForFunction(() => /en\*/.test(window.__lumioDebug.audio()), null, { timeout: 3000 });
    assert.equal(await debug('phase'), 'active');
    const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('lumio:preferences')).data);
    assert.equal(prefs.audio.language, 'en', 'saved for next time');
    await press('Escape');
  });

  it('subtitles: clear gap above the bottom edge; size and position change live while playing', async () => {
    await goto('/play/movie/lumiodemo%3Apaper-suns', 400);
    await page.waitForSelector('.player__sim-banner', { timeout: 8000 });
    await openTracks();
    await page.click('.tracks-panel__col:nth-of-type(2) .option:has-text("English")');
    const gap = async () =>
      page.evaluate(() => {
        const cue = document.querySelector('[data-testid="player-cue"]').getBoundingClientRect();
        return { gap: (innerHeight - cue.bottom) / innerHeight, height: cue.height / innerHeight };
      });
    // Let the controls hide so the cue sits at its normal place.
    await page.mouse.move(5, 5);
    await page.waitForSelector('.player.is-hidden', { timeout: 8000 });
    const standard = await gap();
    assert.ok(standard.gap >= 0.06, `standard gap ${standard.gap.toFixed(3)} of the screen height`);
    await openTracks();
    await page.click('[data-nav-id="player:subs-look"]');
    await page.click('[data-nav-id="live-subpos:higher"]');
    await page.click('[data-nav-id="live-subsize:small"]');
    await press('Escape');
    await page.waitForSelector('.player.is-hidden', { timeout: 8000 });
    const higher = await gap();
    assert.ok(higher.gap > standard.gap + 0.025, 'moved up immediately');
    assert.ok(higher.height < standard.height, 'smaller immediately');
    assert.equal(await debug('phase'), 'active', 'no restart');
    const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('lumio:preferences')).data);
    assert.deepEqual([prefs.subtitles.position, prefs.subtitles.size], ['higher', 'small']);
    // Restore the defaults for the following tests.
    await openTracks();
    await page.click('[data-nav-id="player:subs-look"]');
    await page.click('[data-nav-id="live-subpos:standard"]');
    await page.click('[data-nav-id="live-subsize:large"]');
    await press('Escape');
  });

  it('Standard users cannot reach technical tools by URL', async () => {
    await goto('/addons');
    assert.ok(await page.isVisible('text=Available in Advanced mode'));
    await goto('/diagnostics');
    assert.ok(await page.isVisible('text=Available in Advanced mode'));
  });

  it('top bar: the chosen page stays selected and focus moves into it, not back to Home', async () => {
    await goto('/', 1200);
    await pressUntil('ArrowUp', (id) => id?.startsWith('nav:'));
    await pressUntil('ArrowRight', (id) => id === 'nav:movies');
    await press('Enter');
    await wait(1500);
    const after = await focusedId();
    assert.ok(after && !after.startsWith('nav:'), `focus moved into the Movies page (${after})`);
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.topnav__item.is-active')].map((e) => e.dataset.navId)), ['nav:movies']);
    await pressUntil('ArrowUp', (id) => id?.startsWith('nav:'));
    assert.equal(await focusedId(), 'nav:movies', 'Up returns to the selected tab');
  });

  it('Home holds only the hero (with a compact Continue card), Popular movies, Popular series and Categories', async () => {
    await goto('/', 1500);
    const sections = await page.evaluate(() => [...document.querySelectorAll('.screen--home .rows > section')].map((s) => s.getAttribute('aria-label')));
    assert.equal(sections.length, 3, `three rows under the hero (${sections})`);
    assert.equal(sections[2], 'Categories');
    assert.equal(await page.locator('.screen--home [data-nav-row="continue"]').count(), 0, 'no separate Continue Watching row');
    assert.equal(await page.locator('.hero .hero-continue__card').count(), 1, 'the latest title sits in the hero');
    await pressUntil('ArrowDown', (id) => id?.startsWith('category:'), 12);
    await press('Enter');
    await page.waitForSelector('.screen--discover-mood, .poster-grid', { timeout: 5000 });
    assert.match(await page.evaluate(() => location.hash), /mood=/);
  });

  it('Continue on Home: OK opens the title page (Resume / Start from beginning), it does not play', async () => {
    await goto('/', 1200);
    await page.focus('[data-nav-id^="hero:play:"]');
    await press('ArrowDown');
    const id = await focusedId();
    assert.ok(id?.startsWith('hero-continue:'), `Down from Play reaches Continue (${id})`);
    await press('Enter');
    await page.waitForSelector('.screen--details', { timeout: 5000 });
    assert.match(await page.evaluate(() => location.hash), /^#\/details\//);
    assert.equal(await page.locator('.player').count(), 0, 'nothing plays');
    await goto('/', 800);
  });

  it('Continue on Home: long press OK opens a menu; remove keeps My List and progress', async () => {
    await goto('/', 1200);
    await page.focus('[data-nav-id^="hero:play:"]');
    await press('ArrowDown');
    assert.ok((await focusedId())?.startsWith('hero-continue:'), `Down from Play reaches Continue (${await focusedId()})`);
    const id = await focusedId();
    const metaId = id.slice('hero-continue:'.length);
    const before = await page.evaluate(() => JSON.parse(localStorage.getItem('lumio:library')).data);
    // Long press: OK held down.
    await page.keyboard.down('Enter');
    await wait(900);
    await page.keyboard.up('Enter');
    await waitForFocus((f) => f === 'continue-menu:resume');
    assert.equal(await page.evaluate(() => location.hash), '#/', 'a long press does not start playback');
    await pressUntil('ArrowDown', (f) => f === 'continue-menu:remove');
    await press('Enter');
    await wait(500);
    const after = await page.evaluate(() => JSON.parse(localStorage.getItem('lumio:library')).data);
    assert.ok(!after.continueWatching.some((c) => c.metaId === metaId), 'removed from Continue Watching');
    assert.deepEqual(after.list, before.list, 'My List untouched');
    assert.deepEqual(after.progress, before.progress, 'viewing progress untouched');
    assert.equal(await page.locator(`[data-nav-id="hero-continue:${metaId}"]`).count(), 0);
  });

  it('Movies: compact genre line; the filter panel applies only with "Show results", Back discards', async () => {
    await goto('/movies', 1500);
    assert.equal(await page.locator('.filters, .filter-row').count(), 0, 'no large filter block');
    await pressUntil('ArrowRight', (id) => id === 'filters:open', 12);
    await press('Enter');
    await waitForFocus((id) => id?.startsWith('catalog:') || id?.startsWith('panel-') || id?.startsWith('sort:'));
    await page.click('[data-nav-id="sort:rating"]');
    await press('Escape');
    await waitForFocus((id) => id === 'filters:open');
    assert.equal(await page.textContent('[data-nav-id="filters:open"]'), 'Filters', 'Back closed the panel without applying');
    await press('Enter');
    await page.click('[data-nav-id="sort:rating"]');
    await page.click('[data-nav-id="filters:apply"]');
    await waitForFocus((id) => id === 'filters:open');
    assert.equal(await page.textContent('[data-nav-id="filters:open"]'), 'Filters · 1');
    const ratings = await page.evaluate(() => [...document.querySelectorAll('.poster-grid .card__rating')].slice(0, 4).map((e) => parseFloat(e.textContent)));
    assert.deepEqual(ratings, [...ratings].sort((a, b) => b - a), 'sorted by rating');
    await press('Enter');
    await page.click('[data-nav-id="filters:reset"]');
    await page.click('[data-nav-id="filters:apply"]');
    await waitForFocus((id) => id === 'filters:open');
    assert.equal(await page.textContent('[data-nav-id="filters:open"]'), 'Filters');
  });

  it('discover: pick a mood, see its best titles, Back returns to the moods', async () => {
    await goto('/discover', 1200);
    assert.ok(await page.isVisible('text=What are you in the mood for?'));
    await waitForFocus((id) => id?.startsWith('mood:'));
    const mood = await focusedId();
    await press('Enter');
    await waitForFocus((id) => id?.startsWith('discover-result:'));
    assert.match(await page.evaluate(() => location.hash), /mood=/);
    const ratings = await page.evaluate(() => [...document.querySelectorAll('.poster-grid .card__rating')].map((r) => Number.parseFloat(r.textContent)));
    assert.deepEqual(ratings, [...ratings].sort((a, b) => b - a), 'highest rated first');
    await press('Escape');
    assert.equal(await waitForFocus((id) => id === mood), mood, 'focus back on the chosen mood');
  });

  it('search groups results by type; Down from the last row stays in content', async () => {
    await goto('/search');
    await waitForFocus((id) => id === 'search-input');
    await page.keyboard.type('or', { delay: 40 });
    await page.waitForSelector('.row__title:text("Movies")', { timeout: 5000 });
    await press('ArrowDown');
    if ((await focusedId()).startsWith('suggest:')) await press('ArrowDown');
    assert.ok((await focusedId()).startsWith('search:movie:'));
    await press('ArrowDown', 2);
    assert.ok((await focusedId()).startsWith('search:series:'));
  });

  it('LUMIO AI: one-press prompts produce explained suggestions', async () => {
    await goto('/ai');
    await page.click('[data-nav-id="ai:ai.prompt.funny"]');
    await page.waitForSelector('.ai-result .card', { timeout: 6000 });
    assert.ok(await page.isVisible('.ai-result__why .tag:text("Comedy")'));
  });

  it('LUMIO AI: speaking lights the screen edge, then shows real titles for what was heard', async () => {
    await page.evaluate(() => {
      class FakeRecognition {
        start() {
          window.__recognition = this;
          setTimeout(() => this.onstart?.(), 30);
        }
        abort() {
          this.onend?.();
        }
      }
      window.SpeechRecognition = FakeRecognition;
    });
    await goto('/', 600);
    await goto('/ai');
    await waitForFocus((id) => id === 'ai:speak');
    await press('Enter');
    await page.waitForSelector('.ai-state--listening', { timeout: 3000 });
    assert.ok(await page.isVisible('text=I’m listening…'));
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.ai-edge')).opacity !== '0'), true, 'edge illumination is on');
    await page.evaluate(() => {
      const r = window.__recognition;
      r.lang === 'en-US' || (window.__wrongLang = r.lang);
      r.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: 'something funny' }], { isFinal: true })] });
      r.onend();
    });
    await page.waitForSelector('.ai-state--responding .ai-result .card', { timeout: 6000 });
    assert.equal(await page.evaluate(() => window.__wrongLang ?? null), null, 'English recognition for the English app');
    assert.ok(await page.isVisible('.ai-result__why .tag:text("Comedy")'));
    await page.evaluate(() => delete window.SpeechRecognition);
  });

  it('switches language to Greek everywhere and keeps it after a restart', async () => {
    await goto('/settings/language');
    await page.click('[data-nav-id="pref-applang:el"]');
    await wait(300);
    assert.equal(await page.textContent('[data-nav-id="nav:home"]'), 'Αρχική');
    assert.equal(await page.getAttribute('html', 'lang'), 'el');
    await page.reload();
    await introGone();
    await page.waitForSelector('.app', { timeout: 6000 });
    assert.equal(await page.textContent('[data-nav-id="nav:home"]'), 'Αρχική');
    await goto('/settings/language');
    await page.click('[data-nav-id="pref-applang:en"]');
    await wait(300);
    assert.equal(await page.textContent('[data-nav-id="nav:home"]'), 'Home');
  });

  it('audio and subtitle preferences are independent of the app language', async () => {
    await page.click('[data-nav-id="pref-audio:el"]');
    await page.click('[data-nav-id="pref-subs:en"]');
    const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('lumio:preferences')).data);
    assert.equal(prefs.audio.language, 'el');
    assert.equal(prefs.subtitles.language, 'en');
    assert.equal(await page.getAttribute('html', 'lang'), 'en');
  });

  it('larger text scales the whole interface', async () => {
    await goto('/settings/display');
    const before = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
    await page.click('[data-nav-id="pref-textsize:xlarge"]');
    await wait(200);
    const afterSize = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
    assert.ok(afterSize > before * 1.2, `${before} → ${afterSize}`);
    await page.click('[data-nav-id="pref-textsize:standard"]');
  });

  it('Advanced mode is explained before it is enabled, then reveals the advanced section', async () => {
    await goto('/settings/experience');
    await waitForFocus((id) => id === 'settings:experience');
    await press('ArrowRight');
    assert.equal(await focusedId(), 'level:standard');
    await press('ArrowRight');
    assert.equal(await focusedId(), 'level:advanced');
    await press('Enter');
    await page.waitForSelector('.modal >> text=Advanced mode adds technical tools');
    await waitForFocus((id) => id === 'experience:enable');
    await press('Enter');
    await page.waitForSelector('[data-nav-id="settings:sources"]');
    for (const id of ['sources', 'playback', 'addons', 'account', 'diagnostics', 'storage', 'security']) {
      assert.ok(await page.isVisible(`[data-nav-id="settings:${id}"]`), id);
    }
    assert.equal(await page.locator('[data-nav-id="settings:developer"]').count(), 0, 'Expert tools stay hidden');
  });

  it('Advanced: manual source selection with focus trapped in the dialog', async () => {
    await goto('/details/movie/lumiodemo%3Asignal-fire', 1500);
    await waitForFocus((id) => id?.startsWith('details:play:'));
    await press('ArrowRight', 2);
    assert.equal(await focusedId(), 'details:sources:lumiodemo:signal-fire');
    await press('Enter');
    await page.waitForSelector('.sources__list', { timeout: 5000 });
    await press('ArrowUp', 4);
    assert.ok(await page.evaluate(() => !!document.activeElement?.closest('.modal')), 'focus stays inside the dialog');
    const reasons = await page.locator('.source__reason').allTextContents();
    assert.ok(reasons.some((r) => /native streaming engine/.test(r)));
    await press('Escape');
    await waitForFocus((id) => id === 'details:sources:lumiodemo:signal-fire');
  });

  it('Advanced: installs a real addon over HTTP after validation and browses it', async () => {
    await goto('/addons');
    await waitForFocus((id) => id === 'addons:add');
    await press('Enter');
    await page.waitForSelector('.add-addon');
    await page.keyboard.type(addonUrl, { delay: 5 });
    await press('Enter');
    await page.waitForSelector('text=Install addon', { timeout: 6000 });
    for (let i = 0; i < 4 && !(await page.evaluate(() => document.activeElement?.textContent?.includes('Install addon'))); i++) await press('ArrowDown');
    await press('Enter');
    await page.waitForSelector('.addon-list >> text=LUMIO Test Addon', { timeout: 5000 });
    await goto('/movies');
    // Other collections are in the filter panel.
    await page.click('[data-nav-id="filters:open"]');
    await page.click('.modal--side >> text=Test Movies');
    await page.click('[data-nav-id="filters:apply"]');
    await page.waitForSelector('[data-nav-id="grid:lumiotest:m1"]', { timeout: 6000 });
  });

  it('Details: "Trailer" opens the title\'s trailer full screen, only LUMIO\'s cover until it plays; Back closes', async () => {
    await page.route(/youtube/, (r) => r.abort());
    await goto('/details/movie/lumiotest%3Am1', 1500);
    await waitForFocus((id) => id?.startsWith('details:play:'));
    await pressUntil('ArrowRight', (id) => id === 'details:trailer:lumiotest:m1', 6);
    await press('Enter');
    await page.waitForSelector('[data-testid="trailer-player"]', { timeout: 3000 });
    assert.equal(await focusedId(), 'trailer:toggle', 'focus stays inside the trailer');
    assert.match(await page.getAttribute('.trailer-player__frame', 'src'), /^https:\/\/www\.youtube-nocookie\.com\/embed\/lumioTest01\?/);
    assert.ok(await page.isVisible('.trailer-player.is-loading .trailer-player__cover'), 'the player is covered until it really plays');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.screen--details')).visibility), 'hidden', 'nothing behind the trailer is drawn');
    await press('Escape');
    await page.waitForSelector('[data-testid="trailer-player"]', { state: 'detached', timeout: 3000 });
    await waitForFocus((id) => id === 'details:trailer:lumiotest:m1');
    await page.unroute(/youtube/);
  });

  it('Expert: diagnostics with scores and logs, and the 4K TV preview', async () => {
    await goto('/settings/experience');
    await page.click('[data-nav-id="level:expert"]');
    await page.click('[data-nav-id="experience:enable"]');
    await page.waitForSelector('[data-nav-id="settings:developer"]');
    await goto('/play/movie/lumiodemo%3Asmall-hours', 3500);
    await press('Escape');
    await goto('/diagnostics');
    assert.ok(await page.isVisible('text=Candidates and scores'));
    assert.ok(await page.isVisible('text=Logs'));
    await goto('/settings/developer');
    await page.click('[data-nav-id="pref-tv:4k"]');
    await wait(300);
    const size = await page.evaluate(() => {
      const s = document.querySelector('.stage--fixed');
      return s ? [s.style.width, s.style.height] : null;
    });
    assert.deepEqual(size, ['3840px', '2160px']);
    await page.click('[data-nav-id="pref-tv:responsive"]');
  });

  it('settings with the long Expert list: the section list scrolls on its own, the content stays in view', async () => {
    await goto('/settings/language', 900);
    await pressUntil('ArrowDown', (id) => id === 'settings:developer', 20);
    await wait(500);
    const view = await page.evaluate(() => {
      const panel = document.querySelector('.settings__panel').getBoundingClientRect();
      const title = document.querySelector('.settings__panel-title').getBoundingClientRect();
      const focused = document.activeElement.getBoundingClientRect();
      return { titleVisible: title.top >= panel.top - 1 && title.bottom <= innerHeight, focusedVisible: focused.bottom <= innerHeight && focused.top >= 0 };
    });
    assert.deepEqual(view, { titleVisible: true, focusedVisible: true });
  });

  it('switching back to Standard keeps My List and the installed addon', async () => {
    await goto('/settings/experience');
    await page.click('[data-nav-id="level:standard"]');
    await wait(300);
    assert.equal(await page.locator('[data-nav-id="settings:sources"]').count(), 0);
    const data = await page.evaluate(() => ({
      list: JSON.parse(localStorage.getItem('lumio:library')).data.list.map((i) => i.id),
      addons: JSON.parse(localStorage.getItem('lumio:addons')).data.installed.map((a) => a.manifest.id),
    }));
    assert.ok(data.list.includes('lumiodemo:signal-fire'));
    assert.ok(data.addons.includes('dev.lumio.test-addon'));
  });

  it('settings: Down at the end of a section scrolls its content and never switches section; no option is clipped', async () => {
    await goto('/settings/subtitles', 900);
    await pressUntil('ArrowRight', (id) => id && !id.startsWith('settings:'));
    for (let i = 0; i < 15; i++) await press('ArrowDown');
    const id = await focusedId();
    assert.ok(id && !id.startsWith('settings:'), `focus stayed in the section (${id})`);
    assert.match(await page.evaluate(() => location.hash), /settings\/subtitles/);
    const clipped = await page.evaluate(() =>
      [...document.querySelectorAll('.setting-choice__options')].flatMap((row) => {
        const r = row.getBoundingClientRect();
        return [...row.children].filter((c) => c.getBoundingClientRect().right > r.right + 0.5 || c.getBoundingClientRect().left < r.left - 0.5).map((c) => c.textContent);
      }),
    );
    assert.deepEqual(clipped, []);
  });

  it('Android TV Back contract: the page handles Back, except on the Home root', async () => {
    await goto('/settings');
    assert.equal(await page.evaluate(() => window.__lumioHandleBack()), true);
    await page.evaluate(() => {
      location.hash = '#/';
    });
    await wait(400);
    for (let i = 0; i < 60 && (await page.evaluate(() => window.__lumioHandleBack())); i++) await wait(150);
    assert.equal(await page.evaluate(() => window.__lumioHandleBack()), false, 'root: host may close the app');
    assert.ok(await page.isVisible('.app'));
  });

  it('production build ships a Content-Security-Policy and nothing violated it', async () => {
    const csp = await page.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? '');
    assert.match(csp, /script-src 'self'/);
    assert.match(csp, /object-src 'none'/);
    assert.deepEqual(await page.evaluate(() => window.__cspViolations), []);
  });

  /** Fresh app with a simulated Android host that answers like Stremio; the account holds the fixture addon. */
  const accountContext = async ({ approveAfterReads = 2 } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'en-US' });
    await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await ctx.addInitScript(
      ({ manifestUrl, approveAfterReads }) => {
        window.__apiCalls = [];
        let reads = 0;
        window.LumioNative = {
          stremioApi(requestId, method, bodyJson) {
            const body = JSON.parse(bodyJson);
            window.__apiCalls.push(method);
            const reply = async () => {
              if (method === 'login') return body.password === 'correct horse' ? { result: { authKey: 'k-1', user: { email: body.email } } } : { error: { message: 'Wrong password', code: 3 } };
              if (method === 'linkCreate') return { result: { code: 'TV42', link: 'https://www.stremio.com/link?code=TV42', qrcode: '' } };
              if (method === 'linkRead') return ++reads >= approveAfterReads ? { result: { authKey: 'k-2' } } : { error: { message: 'pending', code: 1 } };
              if (method === 'addonCollectionGet') return { result: { addons: [{ transportUrl: manifestUrl, manifest: await (await fetch(manifestUrl)).json(), flags: {} }] } };
              return { result: { success: true } };
            };
            void reply().then((r) => window.__lumioNativeAppEvent(JSON.stringify({ type: 'api', requestId, status: 200, body: JSON.stringify(r) })));
          },
        };
      },
      { manifestUrl: addonUrl, approveAfterReads },
    );
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(base);
    await introGone(p);
    await p.waitForSelector('.language-choices', { timeout: 6000 });
    await p.keyboard.press('Enter');
    return { ctx, p, errors };
  };

  const expectImportedHome = async (p) => {
    await p.waitForSelector('text=Found 1 content source in your account', { timeout: 15000 });
    assert.ok(await p.isVisible('.account-review__list >> text=LUMIO Test Addon'));
    await p.waitForSelector('[data-nav-id="onboarding:confirm"]:focus', { timeout: 3000 });
    await p.keyboard.press('Enter');
    await p.waitForSelector('.row__title >> text=Test Movies', { timeout: 8000 });
    assert.equal(await p.locator('.demo-badge').count(), 0, 'no demo content after importing the account');
    const stored = await p.evaluate(() => Object.keys(localStorage).map((k) => localStorage.getItem(k)).join(' '));
    assert.ok(!/correct horse|k-1|k-2/.test(stored), 'no password or session key stored');
  };

  it('setup with Stremio from the phone: QR code, approval on the phone, then straight to real catalogs', async () => {
    const { ctx, p, errors } = await accountContext({ approveAfterReads: 2 });
    await p.waitForSelector('svg.qr', { timeout: 6000 });
    assert.ok(await p.isVisible('text=TV42'), 'the code is also shown for typing');
    assert.ok(await p.isVisible('text=Waiting for your phone'));
    await expectImportedHome(p);
    const calls = await p.evaluate(() => window.__apiCalls);
    assert.deepEqual(calls.slice(0, 1), ['linkCreate']);
    assert.deepEqual(calls.slice(-2), ['addonCollectionGet', 'logout'], 'session is signed out right after the import');
    assert.ok(!calls.includes('login'), 'no password involved');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('setup with Stremio e-mail and password on the TV (alternative)', async () => {
    const { ctx, p, errors } = await accountContext({ approveAfterReads: 1e9 });
    await p.waitForSelector('[data-nav-id="onboarding:use-password"]:focus', { timeout: 5000 });
    await p.keyboard.press('Enter');
    await p.waitForSelector('[data-nav-id="onboarding:email"]:focus', { timeout: 5000 });
    await p.keyboard.type('viewer@example.com');
    await p.keyboard.press('ArrowDown');
    await p.keyboard.type('wrong');
    await p.keyboard.press('Enter');
    await p.waitForSelector('text=The e-mail or password is not correct.', { timeout: 5000 });
    assert.equal(await p.inputValue('[data-nav-id="onboarding:password"]'), '', 'password field is cleared after an attempt');
    await p.focus('[data-nav-id="onboarding:password"]');
    await p.keyboard.type('correct horse');
    await p.keyboard.press('Enter');
    await expectImportedHome(p);
    const calls = await p.evaluate(() => window.__apiCalls.filter((m) => m !== 'linkCreate' && m !== 'linkRead'));
    assert.deepEqual(calls, ['login', 'login', 'addonCollectionGet', 'logout']);
    const stored = await p.evaluate(() => Object.keys(localStorage).map((k) => localStorage.getItem(k)).join(' '));
    assert.ok(stored.includes('viewer@example.com'), 'the linked e-mail is remembered');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('LG webOS build: starts from the TV file system, LG Back key goes back then closes the app, Magic Remote pointing focuses', async () => {
    const { execFileSync } = await import('node:child_process');
    execFileSync(process.execPath, [join(root, 'scripts/build-webos.mjs')], { stdio: 'ignore' });
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0 Safari/537.36 WebAppManager', locale: 'en-US' });
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await p.addInitScript(() => {
      window.__closed = false;
      window.webOSSystem = { close: () => (window.__closed = true) };
      window.__csp = [];
      document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
    await p.goto(`file://${join(root, 'dist-webos/index.html')}`);
    // On LG the intro is the film as an animated image (+ its sound), not the TV's video player.
    assert.equal(await (await p.waitForSelector('[data-testid="startup-intro"]', { timeout: 4000 })).getAttribute('data-kind'), 'image');
    await p.waitForSelector('img.startup-intro__video', { timeout: 4000 });
    await introGone(p);
    await p.waitForSelector('.language-choices', { timeout: 6000 });
    await p.keyboard.press('Enter');
    await p.waitForSelector('[data-nav-id="onboarding:demo"]');
    await p.click('[data-nav-id="onboarding:demo"]');
    await p.waitForSelector('.hero__title', { timeout: 8000 });
    const lgKey = (code) =>
      p.evaluate((c) => {
        const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true });
        Object.defineProperty(e, 'keyCode', { get: () => c });
        window.dispatchEvent(e);
      }, code);
    await p.evaluate(() => (location.hash = '/movies'));
    await p.waitForTimeout(800);
    await lgKey(461);
    await p.waitForTimeout(600);
    assert.equal(await p.evaluate(() => location.hash), '#/', 'Back returns to Home');
    assert.equal(await p.evaluate(() => window.__closed), false);
    await lgKey(461);
    await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => window.__closed), true, 'Back on the Home root closes the app');
    const box = await p.locator('[data-nav-id="nav:series"]').boundingBox();
    await p.mouse.move(box.x + 4, box.y + 4);
    await p.mouse.move(box.x + 10, box.y + 8);
    assert.equal(await p.evaluate(() => document.activeElement?.dataset.navId), 'nav:series', 'pointing focuses');
    assert.deepEqual(await p.evaluate(() => window.__csp), []);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('logged no runtime errors', () => {
    assert.deepEqual(consoleErrors, []);
  });
});
