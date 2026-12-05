/**
 * The only subtitle provider: SubSense (founder decision, 5 Dec 2026).
 * The player asks these add-ons for subtitles and no others. Subtitles embedded in the video
 * file are still offered. If SubSense is not installed there are no add-on subtitles and the
 * film plays as usual.
 */
import { subSenseOnly, type AddonLike } from '../playback/subtitles/subsense';
import { servicesStore } from './serviceManager';

/** Key of the SubSense service in src/config/LUMIO_DEFAULT_SERVICES.json. */
export const SUBTITLE_SERVICE_KEY = 'subsense';

/** The add-ons the player may ask for subtitles. */
export function subtitleAddons<T extends AddonLike>(addons: readonly T[]): T[] {
  const status = servicesStore.getState().statuses[SUBTITLE_SERVICE_KEY];
  return subSenseOnly(addons, { manifestId: status?.manifestId, transportUrl: status?.transportUrl });
}
