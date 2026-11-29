import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { detectPlatform, lunaCall, remoteKey, setPlatformForTests } from '../../src/platform/platform';
import { openTrailerExternally, WEBOS_YOUTUBE_APP } from '../../src/features/trailers/trailers';

describe('LG webOS platform', () => {
  it('detects webOS from the TV user agent or its system objects; the Android host wins', () => {
    assert.equal(detectPlatform({ userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV) Chrome/94' }), 'webos');
    assert.equal(detectPlatform({ userAgent: 'x', webOSSystem: {} }), 'webos');
    assert.equal(detectPlatform({ userAgent: 'Web0S', LumioNative: {} }), 'android');
    assert.equal(detectPlatform({ userAgent: 'Mozilla/5.0 (Macintosh) Chrome/130' }), 'browser');
  });

  it('names the LG remote keys (Back 461, media keys) and keeps standard names', () => {
    assert.equal(remoteKey({ key: 'Unidentified', keyCode: 461 }), 'GoBack');
    assert.equal(remoteKey({ key: 'GoBack', keyCode: 461 }), 'GoBack');
    assert.equal(remoteKey({ keyCode: 415 }), 'MediaPlay');
    assert.equal(remoteKey({ key: 'Unidentified', keyCode: 19 }), 'MediaPause');
    assert.equal(remoteKey({ keyCode: 412 }), 'MediaRewind');
    assert.equal(remoteKey({ keyCode: 417 }), 'MediaFastForward');
    assert.equal(remoteKey({ key: 'ArrowLeft', keyCode: 37 }), 'ArrowLeft');
    assert.equal(remoteKey({ key: 'Pause', keyCode: 19 }), 'Pause', 'a named key is not renamed');
  });

  it('calls webOS system services through PalmServiceBridge, only with well-formed luna URIs', async () => {
    const g = globalThis as Record<string, unknown>;
    const calls: [string, unknown][] = [];
    g.PalmServiceBridge = class {
      onservicecallback: ((m: string) => void) | null = null;
      call(uri: string, params: string) {
        calls.push([uri, JSON.parse(params)]);
        setTimeout(() => this.onservicecallback?.(JSON.stringify({ returnValue: true })), 1);
      }
    };
    try {
      assert.deepEqual(await lunaCall('luna://com.webos.service.x/method', { a: 1 }), { returnValue: true });
      assert.equal(await lunaCall('http://evil/x', {}), null);
      setPlatformForTests('webos');
      assert.equal(await openTrailerExternally('dQw4w9WgXcQ'), true);
      assert.deepEqual(calls.at(-1), ['luna://com.webos.applicationManager/launch', { id: WEBOS_YOUTUBE_APP, params: { contentTarget: 'v=dQw4w9WgXcQ' } }]);
      assert.equal(await openTrailerExternally('bad id!'), false);
    } finally {
      delete g.PalmServiceBridge;
      setPlatformForTests(null);
    }
  });

  it('without the TV bridge, nothing is launched and the page plays the trailer itself', async () => {
    setPlatformForTests('webos');
    try {
      assert.equal(await openTrailerExternally('dQw4w9WgXcQ'), false);
    } finally {
      setPlatformForTests(null);
    }
  });
});
