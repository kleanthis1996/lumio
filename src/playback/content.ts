import type { MetaDetail, Video } from '../integrations/stremio/types';
import type { ExpectedContent } from './types';

/** English language names (as metadata addons write them) → ISO 639-1. */
const NAMES: Record<string, string> = {
  english: 'en', greek: 'el', spanish: 'es', castilian: 'es', french: 'fr', german: 'de', italian: 'it', portuguese: 'pt',
  russian: 'ru', turkish: 'tr', japanese: 'ja', korean: 'ko', chinese: 'zh', mandarin: 'zh', cantonese: 'zh', hindi: 'hi',
  tamil: 'ta', telugu: 'te', arabic: 'ar', hebrew: 'he', persian: 'fa', farsi: 'fa', swedish: 'sv', danish: 'da',
  norwegian: 'no', finnish: 'fi', icelandic: 'is', dutch: 'nl', polish: 'pl', czech: 'cs', hungarian: 'hu',
  romanian: 'ro', bulgarian: 'bg', serbian: 'sr', croatian: 'hr', ukrainian: 'uk', thai: 'th', vietnamese: 'vi',
  indonesian: 'id', malay: 'ms', tagalog: 'tl', filipino: 'tl',
};

/**
 * The film's original language, only when the metadata states it: the first language listed
 * (addons list the original language first). Nothing is guessed from the country or title.
 */
export function originalLanguageOf(meta: Pick<MetaDetail, 'language'>): string | undefined {
  const first = meta.language?.split(/[,|/;]/)[0]?.trim().toLowerCase();
  if (!first) return undefined;
  if (/^[a-z]{2}$/.test(first)) return first;
  return NAMES[first];
}

/** "116 min", "2h 10min", "1h56m", "PT116M" → seconds; undefined when it can't be read. */
export function runtimeSecondsOf(runtime: string | undefined): number | undefined {
  if (!runtime) return undefined;
  const t = runtime.toLowerCase();
  const h = Number(t.match(/(\d+)\s*h/)?.[1] ?? 0);
  const m = Number(t.match(/(\d+)\s*m(?!s)/)?.[1] ?? (h ? 0 : t.match(/^\s*(\d+)\s*$/)?.[1] ?? 0));
  const total = h * 3600 + m * 60;
  return total >= 600 && total <= 6 * 3600 ? total : undefined;
}

/**
 * A video far too short to be what was asked for: the "being downloaded to debrid" notice a
 * debrid service plays while it fetches a version it doesn't have yet (or a broken file).
 * Under 2 minutes always; for a film with a known runtime, under a quarter of it (max 15 min).
 */
export function isPlaceholderVideo(durationSec: number, expected?: { runtimeSec?: number; season?: number }): boolean {
  if (!(durationSec > 0) || !Number.isFinite(durationSec)) return false;
  if (durationSec < 120) return true;
  const runtime = expected?.season === undefined ? expected?.runtimeSec : undefined;
  return !!runtime && durationSec < runtime * 0.25 && durationSec < 15 * 60;
}

/** What Smart Play checks each source against. */
export function expectedContent(meta: Pick<MetaDetail, 'name' | 'year' | 'runtime' | 'language' | 'type'>, video: Pick<Video, 'season' | 'episode'> | null): ExpectedContent {
  const episode = video && video.season != null && video.episode != null;
  return {
    title: meta.name,
    year: episode ? undefined : meta.year,
    season: episode ? video!.season : undefined,
    episode: episode ? video!.episode : undefined,
    runtimeSec: episode ? undefined : runtimeSecondsOf(meta.runtime),
    originalLanguage: originalLanguageOf(meta),
  };
}
