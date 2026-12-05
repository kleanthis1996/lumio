/**
 * SubSense is LUMIO's only subtitle provider (founder decision, 5 Dec 2026).
 * Subtitles inside the video file are not a provider and are not affected.
 *
 * This file only recognises the add-on. Which add-on is LUMIO's SubSense on this device is
 * known by the service manager: see src/services/subSenseSubtitleService.ts.
 */

/** The part of an installed add-on needed to recognise it. */
export interface AddonLike {
  transportUrl: string;
  manifest: { id: string; name?: string };
}

/** What the service manager recorded for the SubSense service on this device. */
export interface SubSenseRef {
  manifestId?: string;
  transportUrl?: string;
}

const NAMED = /subsense/i;
const HOST = /^https?:\/\/subsense\./i;

/** LUMIO's own built-in sample add-on (only present when the viewer chose the demo). It is not a
 *  third-party provider, and it lets the demo and the automatic tests show subtitles. */
export const DEMO_ADDON_ID = 'app.lumio.demo';

/** True when the add-on is SubSense: the recorded one, or one that calls itself SubSense. */
export function isSubSense(addon: AddonLike, ref: SubSenseRef = {}): boolean {
  if (ref.transportUrl && addon.transportUrl === ref.transportUrl) return true;
  if (ref.manifestId && addon.manifest.id === ref.manifestId) return true;
  if (addon.manifest.id === DEMO_ADDON_ID) return true;
  return NAMED.test(addon.manifest.id) || NAMED.test(addon.manifest.name ?? '') || HOST.test(addon.transportUrl);
}

/** Only the SubSense add-ons, in their original order. */
export function subSenseOnly<T extends AddonLike>(addons: readonly T[], ref: SubSenseRef = {}): T[] {
  return addons.filter((a) => isSubSense(a, ref));
}
