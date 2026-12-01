import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import vm from 'node:vm';

/**
 * The iOS app runs dist-core/lumio-core.js in JavaScriptCore: no window, no document, no fetch,
 * no timers. This builds it and runs it in an empty context, as JavaScriptCore would.
 */
describe('LUMIO core bundle (for iOS, JavaScriptCore)', () => {
  // Read the iOS app's copy before the build below refreshes it.
  const iosCopy = readFileSync('ios/LUMIO/Core/lumio-core.js', 'utf8');
  execFileSync(process.execPath, ['scripts/build-core.mjs'], { stdio: 'pipe' });
  const code = readFileSync('dist-core/lumio-core.js', 'utf8');
  const sandbox: Record<string, unknown> = {};
  vm.runInNewContext(code, sandbox);
  const core = sandbox.LumioCore as Record<string, (...a: unknown[]) => unknown> & { CORE_VERSION: number };

  it('the copy inside the iOS app is the current build', () => {
    assert.equal(iosCopy, code, 'run npm run build:core and commit ios/LUMIO/Core/lumio-core.js');
  });

  it('loads with no browser globals and exposes the shared rules', () => {
    assert.equal(core.CORE_VERSION, 1);
    for (const name of ['rankCandidates', 'chooseAudioTrack', 'parseSubtitles', 'assessTiming', 'checkContent', 'expectedContent', 'parseIntent', 'mergeNewest', 'CloudClient']) {
      assert.equal(typeof core[name], 'function', name);
    }
  });

  it('gives the same answers as the TV apps (audio: English original, not the commentary)', () => {
    const d = core.chooseAudioTrack(
      [
        { id: 'c', language: 'eng', label: 'Commentary', selected: true, isDefault: true },
        { id: 'o', language: 'eng', channels: 6, selected: false },
      ],
      { preferred: 'en', appLocale: 'el' },
    ) as { track: { id: string } };
    assert.equal(d.track.id, 'o');
    const cues = core.parseSubtitles('1\n00:00:01,000 --> 00:00:02,000\n<i>Hi</i>\n') as { text: string }[];
    assert.equal(cues[0].text, 'Hi');
    assert.equal((core.checkContent({ label: 'x', detail: '', filename: 'Movie.2020.Making.Of.mkv' }) as { exclude?: { code: string } }).exclude?.code, 'not-main-content');
  });
  it('plans iPhone/iPad sources: only what Apple\'s player opens, the right film first', () => {
    const raw = {
      streams: [
        { url: 'magnet:?xt=urn:btih:' + 'a'.repeat(40), name: 'Torrent 4K' },
        { url: 'https://cdn.example/Film.2020.2160p.HEVC.mkv', name: '4K', behaviorHints: { filename: 'Film.2020.2160p.HEVC.mkv' } },
        { url: 'https://cdn.example/Film.2020.Commentary.1080p.mp4', name: 'Commentary 1080p' },
        { url: 'https://cdn.example/Film.2020.720p.mp4', name: '720p' },
        { url: 'https://cdn.example/Film.2020.1080p.x264.mp4', name: '1080p' },
        { name: 'nothing playable' },
      ],
    };
    const out = JSON.parse(core.planSources(JSON.stringify({ results: [{ addonId: 'a', addonName: 'Addon', raw }], meta: { name: 'Film', year: 2020, type: 'movie' }, video: null, preferredAudio: 'en', now: 1 })) as string) as {
      order: { url: string; resolution: number | null }[];
      total: number;
      skipped: Record<string, number>;
    };
    assert.equal(out.order[0].url, 'https://cdn.example/Film.2020.1080p.x264.mp4');
    assert.ok(!out.order.some((o) => /mkv|magnet/.test(o.url)), 'no MKV or torrent for Apple\'s player');
    assert.ok(out.order.findIndex((o) => /Commentary/.test(o.url)) > out.order.findIndex((o) => /720p/.test(o.url)), 'commentary last');
    assert.equal(out.total, 5);
    assert.equal(JSON.parse(core.planSources('not json') as string).order.length, 0);
  });
  it('chooses and checks subtitles for iPhone/iPad like the TVs', () => {
    const plan = JSON.parse(
      core.planSubtitles(
        JSON.stringify({
          subtitles: [
            { id: 'os1', url: 'https://subs/1.srt', lang: 'ell' },
            { id: 'os2', url: 'https://subs/Film.2020.1080p.WEB.srt', lang: 'gre' },
            { id: 'os3', url: 'https://subs/3.srt', lang: 'eng' },
            { id: 'bad', url: 'http://plain/x.srt', lang: 'eng' },
            { id: 'fr', url: 'https://subs/fr.srt', lang: 'fre' },
          ],
          embedded: [],
          preference: 'auto',
          appLanguage: 'el',
          declaredAudio: ['en'],
          filename: 'Film.2020.1080p.WEB.mkv',
        }),
      ) as string,
    ) as { wanted: string; languages: string[]; ranked: Record<string, { url: string }[]> };
    assert.equal(plan.wanted, 'el', 'Greek interface, English audio → Greek subtitles');
    assert.deepEqual(plan.languages, ['el', 'en', 'fr']);
    assert.equal(plan.ranked.el[0].url, 'https://subs/Film.2020.1080p.WEB.srt', 'release-name match first');
    assert.equal(plan.ranked.en.length, 1, 'plain http dropped');

    const srt = Array.from({ length: 40 }, (_, i) => `${i + 1}\n00:${String(i).padStart(2, '0')}:01,000 --> 00:${String(i).padStart(2, '0')}:03,000\nLine ${i}\n`).join('\n');
    const fit = JSON.parse(core.prepareSubtitle(srt, 2500) as string) as { ok: boolean; cues: [number, number, string][] };
    assert.equal(fit.ok, true);
    assert.deepEqual(fit.cues[0], [1, 3, 'Line 0']);
    assert.equal((JSON.parse(core.prepareSubtitle(srt, 20000) as string) as { ok: boolean }).ok, false, 'another cut: too short for the video');
  });
});
