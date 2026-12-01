/**
 * LUMIO core: the decision rules every LUMIO app shares, with no UI and no DOM.
 * The TV apps import these modules directly; the iOS app runs this file, bundled as
 * `dist-core/lumio-core.js` (global `LumioCore`), in JavaScriptCore, so a rule is written and
 * tested once (scripts/build-core.mjs, test/unit/core-bundle.test.ts).
 * Everything here is pure or takes its I/O (fetch, storage) as a parameter.
 */
export { normalizeCandidates } from '../playback/normalize';
export { attemptOrder, cacheStatusOf, checkContent, estimatedBitrate, rankCandidates } from '../playback/ranking';
export { audioCodecName, audioRoleOf, chooseAudioTrack, isRegularAudio, playingTrack, unplayableMainTrack } from '../playback/tracks';
export { expectedContent, isPlaceholderVideo, originalLanguageOf, runtimeSecondsOf } from '../playback/content';
export { cueAt, parseSubtitles } from '../playback/subtitles/cues';
export { assessTiming, rankSubtitles, scaleCues } from '../playback/subtitles/discovery';
export { parseIntent } from '../services/ai/intent';
export { languageName, toIso1 } from '../i18n/languages';
export { changedSince, mergeNewest } from '../cloud/sync';
export { CloudClient, CloudError } from '../cloud/client';

/** Bumped when a rule changes in a way another app must know about. */
export const CORE_VERSION = 1;
export { IOS_AVPLAYER_CAPS, planSources, planSubtitles, prepareSubtitle } from './ios';
