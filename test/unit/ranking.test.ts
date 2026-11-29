import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AddonStreams, RawStream } from '../../src/integrations/stremio/types';
import { normalizeCandidates, parseAudio, parseCodec, parseContainer, parseHdr, parseResolution, parseSize, sourceOf } from '../../src/playback/normalize';
import { attemptOrder, checkEligibility, rankCandidates, type RankingPreferences } from '../../src/playback/ranking';
import { NATIVE_CAPS, WEB_CAPS } from '../fixtures/caps';

const PREFS: RankingPreferences = { maxResolution: 2160, preferHdr: true, hideNotWebReady: true };
const addon = (streams: RawStream[], addonId = 'a', addonName = 'Addon A'): AddonStreams => ({ addonId, addonName, streams });

describe('declared-quality parsing', () => {
  it('parses resolution, HDR, codec, audio, container and size', () => {
    assert.equal(parseResolution('Movie.2160p.WEB'), 2160);
    assert.equal(parseResolution('4K HDR'), 2160);
    assert.equal(parseResolution('1080p'), 1080);
    assert.equal(parseResolution('no info'), null);
    assert.equal(parseHdr('2160p DV HDR10'), 'dv');
    assert.equal(parseHdr('HDR10+'), 'hdr10plus');
    assert.equal(parseHdr('SDR'), null);
    assert.equal(parseCodec('x265 10bit'), 'hevc');
    assert.equal(parseCodec('H.264'), 'h264');
    assert.equal(parseAudio('TrueHD Atmos 7.1'), 'atmos');
    assert.equal(parseAudio('DDP5.1'), 'eac3');
    assert.equal(parseContainer('', 'https://cdn.example/file.mkv?token=1'), 'mkv');
    assert.equal(parseContainer('Movie.mp4'), 'mp4');
    assert.equal(parseSize('💾 1.5 GB'), Math.round(1.5 * 1024 ** 3));
    assert.equal(parseSize('size unknown'), null);
  });

  it('classifies source kinds', () => {
    assert.equal(sourceOf({ url: 'https://a/b.mp4' })?.kind, 'http');
    assert.equal(sourceOf({ url: 'https://a/b.m3u8' })?.kind, 'hls');
    assert.equal(sourceOf({ infoHash: 'a'.repeat(40) })?.kind, 'torrent');
    assert.equal(sourceOf({ url: `magnet:?xt=urn:btih:${'b'.repeat(40)}` })?.kind, 'torrent');
    assert.equal(sourceOf({ ytId: 'abc' })?.kind, 'youtube');
    assert.equal(sourceOf({ externalUrl: 'https://x' })?.kind, 'external');
    assert.equal(sourceOf({ url: 'ftp://x/y.mp4' }), null);
  });
});

describe('candidate normalisation', () => {
  it('drops invalid streams and duplicate sources across addons (first wins)', () => {
    const c = normalizeCandidates([
      addon([{ url: 'https://cdn/a.mp4', name: 'A 1080p' }, { name: 'no source' }, { infoHash: 'c'.repeat(40), fileIdx: 1 }]),
      addon([{ url: 'https://cdn/a.mp4', name: 'dup' }, { infoHash: 'c'.repeat(40), fileIdx: 1 }, { infoHash: 'c'.repeat(40), fileIdx: 2 }], 'b', 'Addon B'),
    ]);
    assert.deepEqual(
      c.map((x) => [x.addonId, x.label]),
      [
        ['a', 'A 1080p'],
        ['a', 'Addon A'],
        ['b', 'Addon B'],
      ],
    );
    assert.equal(c[0].quality.resolution, 1080);
  });

  it('uses behaviorHints for size, filename and web-readiness', () => {
    const [c] = normalizeCandidates([addon([{ url: 'https://x/y', name: 'X', behaviorHints: { videoSize: 123, filename: 'Show.S01E01.2160p.HEVC.mkv', notWebReady: true, bingeGroup: 'g1' } }])]);
    assert.equal(c.quality.sizeBytes, 123);
    assert.equal(c.quality.container, 'mkv');
    assert.equal(c.quality.codec, 'hevc');
    assert.equal(c.notWebReady, true);
    assert.equal(c.bingeGroup, 'g1');
  });
});

describe('eligibility', () => {
  const [torrent, nwr, mkv, mp4] = normalizeCandidates([
    addon([
      { infoHash: 'd'.repeat(40), name: '4K' },
      { url: 'https://x/a.mp4', name: '1080p', behaviorHints: { notWebReady: true } },
      { url: 'https://x/b.mkv', name: '1080p' },
      { url: 'https://x/c.mp4', name: '720p H264' },
    ]),
  ]);
  it('marks torrents ineligible without a native engine, with a reason', () => {
    const e = checkEligibility(torrent, WEB_CAPS, PREFS);
    assert.equal(e.eligible, false);
    assert.equal(e.reasons[0].code, 'needs-native-torrent');
    assert.equal(checkEligibility(torrent, NATIVE_CAPS, PREFS).eligible, true);
  });
  it('honours notWebReady only for engines that require web-ready sources', () => {
    assert.equal(checkEligibility(nwr, WEB_CAPS, PREFS).eligible, false);
    assert.equal(checkEligibility(nwr, WEB_CAPS, { ...PREFS, hideNotWebReady: false }).eligible, true);
    assert.equal(checkEligibility(nwr, NATIVE_CAPS, PREFS).eligible, true);
  });
  it('marks uncertain containers as eligible-but-uncertain', () => {
    const e = checkEligibility(mkv, WEB_CAPS, PREFS);
    assert.deepEqual([e.eligible, e.uncertain], [true, true]);
    assert.deepEqual(checkEligibility(mp4, WEB_CAPS, PREFS), { eligible: true, reasons: [], uncertain: false });
  });
});

describe('ranking', () => {
  const streams = addon([
    { url: 'https://x/720.mp4', name: '720p' },
    { url: 'https://x/2160.mp4', name: '2160p HDR10 HEVC Atmos' },
    { url: 'https://x/1080.mp4', name: '1080p x264' },
    { url: 'https://x/cam.mp4', name: '1080p CAM' },
    { infoHash: 'e'.repeat(40), name: '2160p' },
  ]);

  it('prefers higher declared quality the engine supports; torrents need a native engine', () => {
    const native = rankCandidates(normalizeCandidates([streams]), NATIVE_CAPS, PREFS);
    assert.equal(native[0].candidate.quality.resolution, 2160);
    assert.equal(native[0].candidate.source.kind, 'http');
    const web = rankCandidates(normalizeCandidates([streams]), WEB_CAPS, PREFS);
    assert.equal(web[web.length - 1].candidate.source.kind, 'torrent');
    assert.equal(web[web.length - 1].eligibility.eligible, false);
  });

  it('penalises CAM releases below honest lower resolutions', () => {
    const r = rankCandidates(normalizeCandidates([streams]), NATIVE_CAPS, PREFS);
    const idx = (name: string) => r.findIndex((x) => x.candidate.label === name);
    assert.ok(idx('1080p CAM') > idx('720p'));
  });

  it('respects the maximum resolution preference', () => {
    const r = rankCandidates(normalizeCandidates([streams]), NATIVE_CAPS, { ...PREFS, maxResolution: 1080 });
    assert.equal(r[0].candidate.label, '1080p x264');
  });

  it('keeps continuity with the previous episode’s bingeGroup', () => {
    const s = addon([
      { url: 'https://x/a.mp4', name: '1080p', behaviorHints: { bingeGroup: 'other' } },
      { url: 'https://x/b.mp4', name: '720p', behaviorHints: { bingeGroup: 'same' } },
    ]);
    const r = rankCandidates(normalizeCandidates([s]), NATIVE_CAPS, { ...PREFS, previousBingeGroup: 'same' });
    assert.equal(r[0].candidate.label, '720p');
  });

  it('demotes candidates that failed recently, with decay over time', () => {
    const cands = normalizeCandidates([streams]);
    const best = rankCandidates(cands, NATIVE_CAPS, PREFS)[0].candidate.id;
    const now = 10_000_000;
    const failedNow = rankCandidates(cands, NATIVE_CAPS, PREFS, { [best]: { count: 2, lastAt: now } }, undefined, now);
    assert.notEqual(failedNow[0].candidate.id, best);
    const longAgo = rankCandidates(cands, NATIVE_CAPS, PREFS, { [best]: { count: 2, lastAt: now - 100 * 3600_000 } }, undefined, now);
    assert.equal(longAgo[0].candidate.id, best);
  });

  it('is deterministic for ties (keeps addon order)', () => {
    const s = [addon([{ url: 'https://x/1.mp4', name: 'A' }], 'a', 'A'), addon([{ url: 'https://x/2.mp4', name: 'B' }], 'b', 'B')];
    const r = rankCandidates(normalizeCandidates(s), NATIVE_CAPS, PREFS);
    assert.deepEqual(
      r.map((x) => x.candidate.label),
      ['A', 'B'],
    );
  });

  it('builds a bounded attempt order of eligible candidates, or a single forced one', () => {
    const r = rankCandidates(normalizeCandidates([streams]), WEB_CAPS, PREFS);
    const order = attemptOrder(r, 2);
    assert.equal(order.length, 2);
    assert.ok(order.every((o) => o.eligibility.eligible));
    const forced = attemptOrder(r, 3, r[2].candidate.id);
    assert.deepEqual(
      forced.map((f) => f.candidate.id),
      [r[2].candidate.id],
    );
  });
});
