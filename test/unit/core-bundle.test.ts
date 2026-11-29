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
  execFileSync(process.execPath, ['scripts/build-core.mjs'], { stdio: 'pipe' });
  const code = readFileSync('dist-core/lumio-core.js', 'utf8');
  const sandbox: Record<string, unknown> = {};
  vm.runInNewContext(code, sandbox);
  const core = sandbox.LumioCore as Record<string, (...a: unknown[]) => unknown> & { CORE_VERSION: number };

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
});
