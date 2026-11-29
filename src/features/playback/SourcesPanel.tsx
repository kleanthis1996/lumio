import { fetchStreams } from '../../integrations/stremio/streams/streams';
import type { AddonStreams } from '../../integrations/stremio/types';
import { normalizeCandidates } from '../../playback/normalize';
import { rankCandidates } from '../../playback/ranking';
import type { RankedCandidate } from '../../playback/types';
import { useResource } from '../../services/resource';
import { addonStore } from '../../stores/addons';
import { failureSnapshot, getPlayback } from '../../stores/playback';
import { preferencesStore } from '../../stores/preferences';
import { Button } from '../../components/buttons/Button';
import { ErrorState, Spinner } from '../../components/feedback/Feedback';
import { Icon } from '../../components/icons';
import { formatBytes } from '../../utils/format';
import { userMessage } from '../../integrations/stremio/client/errors';
import { languageLabel, t as tGlobal, useT, type Translator } from '../../i18n';
import type { IneligibleReason } from '../../playback/types';
import { preferredAudioLanguage } from '../../playback/tracks';

export interface RankedStreams {
  ranked: RankedCandidate[];
  results: AddonStreams[];
}

export function rankStreams(results: AddonStreams[]): RankedCandidate[] {
  const { engine } = getPlayback();
  const prefs = preferencesStore.getState();
  const p = prefs.playback;
  return rankCandidates(
    normalizeCandidates(results),
    (c) => engine.capabilitiesFor(c.source.kind) ?? engine.capabilities,
    { maxResolution: p.maxResolution, preferHdr: p.preferHdr, hideNotWebReady: p.hideNotWebReady, preferredAudio: preferredAudioLanguage(prefs.audio.language) },
    failureSnapshot(),
  );
}

export function useRankedStreams(type: string, videoId: string | null, enabled = true) {
  const addons = addonStore.use((s) => s.active);
  const key = enabled && videoId && addons.length ? `streams:${type}|${videoId}|${addons.map((a) => a.manifest.id).join(',')}` : null;
  return useResource<RankedStreams>(
    key,
    async (signal) => {
      const results = await fetchStreams(addons, type, videoId!, { signal });
      return { results, ranked: rankStreams(results) };
    },
    { staleMs: 60_000 },
  );
}

/** Human summary of the best eligible candidate's declared quality ("4K · HDR10 · Atmos"). */
export function qualitySummary(ranked: RankedCandidate[] | undefined): string | null {
  const best = ranked?.find((r) => r.eligibility.eligible);
  if (!best) return null;
  const q = best.candidate.quality;
  const res = q.resolution ? (q.resolution >= 2160 ? '4K' : `${q.resolution}p`) : null;
  const hdr = q.hdr ? { dv: 'Dolby Vision', hdr10plus: 'HDR10+', hdr10: 'HDR10', hdr: 'HDR', hlg: 'HLG' }[q.hdr] : null;
  const audio = q.audio === 'atmos' ? 'Dolby Atmos' : q.audio === 'dts-hd' ? 'DTS-HD' : null;
  const parts = [res, hdr, audio].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

export function reasonText(reason: IneligibleReason, tr: Pick<Translator, 't'> = { t: tGlobal }): string {
  switch (reason.code) {
    case 'needs-native-torrent':
      return tr.t('reason.torrent');
    case 'external':
      return tr.t('reason.external');
    case 'youtube':
      return tr.t('reason.youtube');
    case 'usenet':
      return tr.t('reason.usenet');
    case 'not-web-ready':
      return tr.t('reason.notWebReady');
    case 'unsupported-container':
      return tr.t('reason.container', { value: (reason.value ?? '').toUpperCase() });
    case 'unsupported-codec':
      return tr.t('reason.codec', { value: (reason.value ?? '').toUpperCase() });
    case 'not-main-content':
      return tr.t('reason.notMainContent');
    case 'wrong-episode':
      return tr.t('reason.wrongEpisode', { value: reason.value ?? '' });
    case 'beyond-decoder':
      return tr.t('reason.beyondDecoder', { value: reason.value ?? '' });
    default:
      return tr.t('reason.kind', { value: (reason.value ?? '').toUpperCase() });
  }
}

function qualityTags(r: RankedCandidate, tr: Translator): string[] {
  const q = r.candidate.quality;
  return [
    ...q.languages.map((l) => (l === 'multi' ? tr.t('sources.multiAudio') : languageLabel(l, tr))),
    q.resolution ? (q.resolution >= 2160 ? '4K' : `${q.resolution}p`) : null,
    q.hdr?.toUpperCase().replace('HDR10PLUS', 'HDR10+') ?? null,
    q.codec?.toUpperCase() ?? null,
    q.audio?.toUpperCase() ?? null,
    q.container?.toUpperCase() ?? null,
    q.sizeBytes ? formatBytes(q.sizeBytes) : null,
    r.candidate.source.kind === 'torrent' ? 'P2P' : r.candidate.source.kind === 'mock' ? tr.t('sources.simulated') : null,
  ].filter((x): x is string => !!x);
}

/** Advanced Sources: every candidate, its ranking, and why ineligible ones are skipped. */
export function SourcesList({
  ranked,
  results,
  onPick,
  activeId,
  failedIds,
}: {
  ranked: RankedCandidate[];
  results: AddonStreams[];
  onPick: (candidateId: string) => void;
  activeId?: string;
  failedIds?: Set<string>;
}) {
  const tr = useT();
  const { t } = tr;
  const failures = results.filter((r) => r.error);
  return (
    <div className="sources">
      <p className="sources__intro">
        {t('sources.intro')}
      </p>
      {failures.map((f) => (
        <p key={f.addonId} className="notice">
          <Icon name="alert" /> {f.addonName}: {f.error}
        </p>
      ))}
      {ranked.length === 0 ? <p className="sources__empty">{t('sources.none')}</p> : null}
      <ol className="sources__list">
        {ranked.map((r, i) => (
          <li key={r.candidate.id} className={`source ${r.eligibility.eligible ? '' : 'is-ineligible'} ${activeId === r.candidate.id ? 'is-active' : ''}`}>
            <button type="button" className="source__btn" data-nav="" data-nav-id={`source:${r.candidate.id}`} data-nav-autofocus={i === 0 ? '' : undefined} disabled={!r.eligibility.eligible} onClick={() => onPick(r.candidate.id)}>
              <span className="source__rank">{r.eligibility.eligible ? i + 1 : '—'}</span>
              <span className="source__main">
                <span className="source__label">
                  {r.candidate.label}
                  {activeId === r.candidate.id ? <span className="source__now">{t('sources.playing')}</span> : null}
                  {failedIds?.has(r.candidate.id) ? <span className="source__failed">{t('sources.failed')}</span> : null}
                </span>
                {r.candidate.detail ? <span className="source__detail">{r.candidate.detail}</span> : null}
                <span className="source__tags">
                  {qualityTags(r, tr).map((tag) => (
                    <span key={tag} className="tag">
                      {tag}
                    </span>
                  ))}
                  <span className="tag tag--muted">{r.candidate.addonName}</span>
                </span>
                {r.eligibility.reasons.map((reason) => (
                  <span key={reason.code} className="source__reason">
                    {reasonText(reason, tr)}
                  </span>
                ))}
                {r.eligibility.eligible && r.eligibility.uncertain ? <span className="source__reason source__reason--soft">{t('reason.uncertain')}</span> : null}
              </span>
              <span className="source__score" title={Object.entries(r.breakdown).map(([k, v]) => `${k}: ${v}`).join('\n')}>
                {r.score}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function SourcesLoader({ type, videoId, onPick }: { type: string; videoId: string; onPick: (id: string) => void }) {
  const { t } = useT();
  const streams = useRankedStreams(type, videoId);
  if (streams.status === 'error') return <ErrorState title={t('sources.loadFailed')} message={userMessage(streams.error)} onRetry={streams.refetch} />;
  if (!streams.data)
    return (
      <div className="state">
        <Spinner />
        <p className="state__message">{t('sources.loading')}</p>
        <Button navId="sources:wait" onClick={streams.refetch}>
          {t('common.refresh')}
        </Button>
      </div>
    );
  return <SourcesList ranked={streams.data.ranked} results={streams.data.results} onPick={onPick} />;
}
