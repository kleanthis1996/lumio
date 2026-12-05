import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEMO_ADDON_ID, isSubSense, subSenseOnly } from '../../src/playback/subtitles/subsense';

const mk = (id: string, transportUrl = 'https://x.example/manifest.json') => ({ transportUrl, manifest: { id } });

describe('the built-in demo add-on and subtitles', () => {
  it('is accepted, other add-ons are still not', () => {
    assert.equal(isSubSense(mk(DEMO_ADDON_ID)), true);
    assert.equal(isSubSense(mk('com.example.other')), false);
    const list = [mk('com.example.other'), mk(DEMO_ADDON_ID)];
    assert.deepEqual(subSenseOnly(list).map((a) => a.manifest.id), [DEMO_ADDON_ID]);
  });
});
