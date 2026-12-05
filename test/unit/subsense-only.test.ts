import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isSubSense, subSenseOnly } from '../../src/playback/subtitles/subsense';

const addon = (id: string, name: string, transportUrl = `https://${id}.example/manifest.json`) => ({ transportUrl, manifest: { id, name } });

describe('SubSense is the only subtitle provider', () => {
  const subsense = addon('org.subsense', 'SubSense');
  const others = [addon('org.opensubtitles', 'OpenSubtitles v3'), addon('com.linvo.cinemeta', 'Cinemeta'), addon('com.stremio.torrentio.addon', 'Torrentio')];

  it('keeps SubSense and drops every other add-on, in the original order', () => {
    const list = [others[0], subsense, others[1], others[2]];
    assert.deepEqual(subSenseOnly(list), [subsense]);
    const two = [addon('a.subsense', 'SubSense (mine)'), others[0], subsense];
    assert.deepEqual(subSenseOnly(two).map((a) => a.manifest.id), ['a.subsense', 'org.subsense']);
  });

  it('recognises it by the address or id the service manager recorded, even under another name', () => {
    const renamed = addon('x.y', 'Subtitles', 'https://example.org/abc/manifest.json');
    assert.equal(isSubSense(renamed), false);
    assert.equal(isSubSense(renamed, { transportUrl: 'https://example.org/abc/manifest.json' }), true);
    assert.equal(isSubSense(renamed, { manifestId: 'x.y' }), true);
    assert.equal(isSubSense(others[0], { manifestId: 'x.y', transportUrl: 'https://example.org/abc/manifest.json' }), false);
  });

  it('recognises it by its address on a subsense host', () => {
    assert.equal(isSubSense(addon('x.y', 'Subtitles', 'https://subsense.nepiraw.com/abc/manifest.json')), true);
    assert.equal(isSubSense(addon('x.y', 'Subtitles', 'https://notsubsense.example/manifest.json')), false);
  });

  it('with no SubSense installed there are no add-on subtitles (subtitles inside the video are unaffected)', () => {
    assert.deepEqual(subSenseOnly(others), []);
    assert.deepEqual(subSenseOnly([]), []);
  });
});
