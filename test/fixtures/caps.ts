import type { PlaybackCapabilities } from '../../src/playback/types';

export const NATIVE_CAPS: PlaybackCapabilities = {
  engineId: 'native-test',
  displayName: 'Native test player',
  simulated: false,
  sourceKinds: ['http', 'hls', 'torrent'],
  containers: ['mp4', 'mkv', 'webm', 'ts', 'm3u8'],
  uncertainContainers: [],
  videoCodecs: ['h264', 'hevc', 'av1', 'vp9'],
  hdr: true,
  requiresWebReady: false,
  subtitles: true,
};

export const WEB_CAPS: PlaybackCapabilities = {
  ...NATIVE_CAPS,
  engineId: 'web-test',
  displayName: 'Browser',
  sourceKinds: ['http'],
  containers: ['mp4', 'webm'],
  uncertainContainers: ['mkv'],
  videoCodecs: ['h264', 'vp9', 'av1'],
  hdr: false,
  requiresWebReady: true,
};

