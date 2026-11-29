import { useEffect, useMemo, useState } from 'react';
import { Screen } from '../../app/AppShell';
import { navigate, paths } from '../../app/router';
import { Button, Chip } from '../../components/buttons/Button';
import { PosterCard } from '../../components/cards/Cards';
import { Row } from '../../components/carousels/Row';
import { EmptyState, ErrorState, ProgressBar } from '../../components/feedback/Feedback';
import { Icon } from '../../components/icons';
import { Modal } from '../../components/overlays/Modal';
import { genreOptions, listCatalogs } from '../../integrations/stremio/catalogs/catalogs';
import { userMessage } from '../../integrations/stremio/client/errors';
import { seasonsOf } from '../../integrations/stremio/metadata/normalize';
import type { MetaDetail, Video } from '../../integrations/stremio/types';
import { useActiveAddons, useCatalogRow, useMeta } from '../../hooks/useCatalog';
import { isDemoAddonId } from '../../stores/addons';
import { libraryActions, libraryStore, progressFraction } from '../../stores/library';
import { toast } from '../../stores/ui';
import { qualitySummary, SourcesLoader, useRankedStreams } from '../playback/SourcesPanel';
import { resolvePlayTarget, type PlayTarget } from './playTarget';
import { TrailerPlayer } from '../trailers/TrailerPlayer';
import { preconnectYouTube } from '../trailers/trailers';
import { genreLabel, useT } from '../../i18n';
import { experienceStore, selectIsAdvanced } from '../../stores/experience';
import { preferencesStore } from '../../stores/preferences';
import { friendlyMessage } from '../../integrations/stremio/client/errors';
import { sizedImageUrl } from '../../performance/images';
import { artWidth } from '../../stores/performance';

function Facts({ meta, quality }: { meta: MetaDetail; quality: string | null }) {
  const { t } = useT();
  const typeName = meta.type === 'series' ? t('details.typeSeries') : meta.type === 'movie' ? t('details.typeFilm') : meta.type;
  return (
    <div className="details__facts">
      <span className="fact fact--strong">{typeName}</span>
      {meta.releaseInfo ?? meta.year ? <span className="fact">{meta.releaseInfo ?? meta.year}</span> : null}
      {meta.runtime ? <span className="fact">{meta.runtime.replace('min', t('common.minutesShort'))}</span> : null}
      {meta.imdbRating ? (
        <span className="fact fact--rating">
          <Icon name="star" size="0.95em" /> {meta.imdbRating.toFixed(1)}
        </span>
      ) : null}
      {quality ? <span className="fact fact--quality">{quality}</span> : null}
      {isDemoAddonId(meta.sourceAddonId) ? <span className="fact fact--demo">{t('demo.title')}</span> : null}
    </div>
  );
}

function Episodes({ meta }: { meta: MetaDetail }) {
  const tr = useT();
  const { t } = tr;
  const seasons = useMemo(() => seasonsOf(meta.videos), [meta.videos]);
  const cont = libraryStore.use((s) => s.continueWatching.find((c) => c.metaId === meta.id));
  const progress = libraryStore.use((s) => s.progress);
  const watched = libraryStore.use((s) => s.watched);
  const contSeason = cont?.season;
  const [season, setSeason] = useState<number | undefined>(contSeason ?? seasons.find((s) => s > 0) ?? seasons[0]);
  const episodes = meta.videos.filter((v) => (seasons.length ? v.season === season : true));

  if (meta.videos.length === 0) return <EmptyState icon="series" title={t('details.noEpisodes')} message={t('details.noEpisodesHint')} />;

  const play = (v: Video) => navigate(paths.player(meta.type, meta.id, v.id));
  return (
    <section className="episodes" aria-label={t('details.episodes')}>
      {seasons.length > 1 ? (
        <div className="filter-row">
          <span className="filter-row__label">{t('details.season')}</span>
          <div className="filter-row__chips" data-nav-row="seasons" data-nav-scroll="x">
            {seasons.map((s) => (
              <Chip key={s} selected={s === season} navId={`season:${s}`} onClick={() => setSeason(s)}>
                {s === 0 ? t('details.specials') : t('details.seasonN', { n: s })}
              </Chip>
            ))}
          </div>
        </div>
      ) : null}
      <ol className="episode-list">
        {episodes.map((v) => {
          const p = progress[v.id];
          const isWatched = !!watched[v.id];
          const fraction = progressFraction(p);
          return (
            <li key={v.id} className={`episode ${isWatched ? 'is-watched' : ''} ${cont?.videoId === v.id ? 'is-next' : ''}`} data-nav-row={`ep:${v.id}`}>
              <button type="button" className="episode__main" onClick={() => play(v)} data-nav="" data-nav-id={`ep:${v.id}`} aria-label={t('details.playEpisode', { episode: v.episode ?? '', title: v.title })}>
                <span className="episode__thumb">
                  {v.thumbnail ? <img src={sizedImageUrl(v.thumbnail, artWidth('landscape'), 'landscape')} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" /> : <span className="episode__thumb-fallback">{v.episode ?? '•'}</span>}
                  <span className="episode__play">
                    <Icon name="play" size="1.5rem" />
                  </span>
                  {fraction > 0 && !isWatched ? <ProgressBar value={fraction} className="episode__progress" /> : null}
                </span>
                <span className="episode__text">
                  <span className="episode__title">
                    {v.episode != null ? <span className="episode__num">{v.episode}.</span> : null} {v.title}
                  </span>
                  <span className="episode__meta">
                    {tr.date(v.released)}
                    {p && fraction > 0 && !isWatched ? ` · ${t('time.minutesLeft', { minutes: Math.max(1, Math.round((p.duration - p.position) / 60)) })}` : null}
                    {isWatched ? ` · ${t('details.watched')}` : null}
                    {cont?.videoId === v.id ? ` · ${t('details.upNext')}` : null}
                  </span>
                  {v.overview ? <span className="episode__overview">{v.overview}</span> : null}
                </span>
              </button>
              <button
                type="button"
                className={`episode__watched ${isWatched ? 'is-on' : ''}`}
                aria-pressed={isWatched}
                aria-label={isWatched ? t('details.markUnwatched') : t('details.markWatched')}
                data-caption={isWatched ? t('details.watched') : t('details.markWatched')}
                onClick={() => libraryActions.setWatched(v.id, !isWatched)}
                data-nav=""
                data-nav-id={`ep-watched:${v.id}`}
              >
                <Icon name="check" size="1.5rem" />
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Similar({ meta }: { meta: MetaDetail }) {
  const tr = useT();
  const addons = useActiveAddons();
  const ref = useMemo(() => {
    const refs = listCatalogs(addons, { type: meta.type, browsable: true });
    return refs.find((r) => meta.genres.some((g) => genreOptions(r.catalog).includes(g))) ?? refs[0] ?? null;
  }, [addons, meta.type, meta.genres]);
  const genre = ref ? meta.genres.find((g) => genreOptions(ref.catalog).includes(g)) : undefined;
  const { data, status, error, refetch } = useCatalogRow(ref, genre ? { genre } : {});
  const items = (data ?? []).filter((m) => m.id !== meta.id);
  if (!ref) return null;
  const rowStatus = status === 'success' ? (items.length ? 'success' : 'empty') : status === 'error' ? 'error' : 'loading';
  return (
    <Row rowId="similar" title={genre ? tr.t('details.moreGenre', { genre: genreLabel(genre, tr) }) : tr.t('details.moreLikeThis')} status={rowStatus} error={error} onRetry={refetch}>
      {items.map((m) => (
        <PosterCard key={m.id} meta={m} navId={`similar:${m.id}`} onSelect={() => navigate(paths.details(m.type, m.id))} />
      ))}
    </Row>
  );
}

export function DetailsScreen({ type, id }: { type: string; id: string }) {
  const tr = useT();
  const { t } = tr;
  const advanced = experienceStore.use(selectIsAdvanced);
  const manualSources = preferencesStore.use((s) => s.playback.manualSourceSelection);
  const addons = useActiveAddons();
  const meta = useMeta(type, id);
  const saved = libraryStore.use((s) => s.list.some((i) => i.id === id));
  const cont = libraryStore.use((s) => s.continueWatching.find((c) => c.metaId === id));
  const progress = libraryStore.use((s) => s.progress);
  const watched = libraryStore.use((s) => s.watched);
  const [showSources, setShowSources] = useState(false);
  const [trailer, setTrailer] = useState<string | null>(null);
  // A title with a trailer: connect to YouTube now, so pressing "Trailer" starts it sooner.
  const hasTrailer = (meta.data?.trailerYtIds.length ?? 0) > 0;
  useEffect(() => {
    if (hasTrailer) preconnectYouTube();
  }, [hasTrailer]);

  const target = meta.data ? resolvePlayTarget(meta.data, cont, progress, watched) : null;
  const streams = useRankedStreams(type, target?.videoId ?? null, !!target);
  const quality = qualitySummary(streams.data?.ranked);

  useEffect(() => setShowSources(false), [id]);

  if (addons.length === 0) {
    return (
      <Screen>
        <EmptyState icon="sparkle" title={t('home.empty.title')} message={advanced ? t('home.empty.advanced') : t('home.empty.standard')} />
      </Screen>
    );
  }
  if (meta.status === 'error') {
    return (
      <Screen back>
        <ErrorState title={t('details.loadFailed')} message={advanced ? userMessage(meta.error) : friendlyMessage(meta.error)} onRetry={meta.refetch} />
      </Screen>
    );
  }
  if (!meta.data || !target) {
    return (
      <Screen className="screen--details" back>
        <div className="details details--loading" aria-busy="true">
          <div className="skeleton skeleton--title" />
          <div className="skeleton skeleton--line" />
          <div className="skeleton skeleton--line skeleton--short" />
        </div>
      </Screen>
    );
  }

  const m = meta.data;
  const isSeries = m.videos.length > 0 && m.type !== 'movie';
  const resumeProgress = target.resumeAt ? progress[target.videoId] : undefined;

  return (
    <Screen className="screen--details" back>
      <div className="details__backdrop" aria-hidden="true">
        {m.background ? <img src={sizedImageUrl(m.background, artWidth('backdrop'), 'backdrop')} alt="" decoding="async" fetchPriority="high" referrerPolicy="no-referrer" /> : null}
        <div className="details__shade" />
      </div>
      <div className="details" data-nav-top="">
        <div className="details__poster">{m.poster ? <img src={sizedImageUrl(m.poster, Math.round(artWidth('poster') * 1.6), 'poster')} alt="" decoding="async" referrerPolicy="no-referrer" /> : null}</div>
        <div className="details__info">
          {m.logo ? <img className="details__logo" src={m.logo} alt={m.name} referrerPolicy="no-referrer" /> : <h1 className="details__title">{m.name}</h1>}
          <Facts meta={m} quality={quality} />
          {m.genres.length ? <div className="details__genres">{m.genres.map((g) => genreLabel(g, tr)).join(' · ')}</div> : null}
          {m.description ? <p className="details__synopsis">{m.description}</p> : null}
          <dl className="details__credits">
            {m.directors.length ? (
              <>
                <dt>{m.directors.length > 1 ? t('details.directors') : t('details.director')}</dt>
                <dd>{m.directors.join(', ')}</dd>
              </>
            ) : null}
            {m.cast.length ? (
              <>
                <dt>{t('details.cast')}</dt>
                <dd>{m.cast.slice(0, 6).join(', ')}</dd>
              </>
            ) : null}
          </dl>
          <div className="details__actions" data-nav-row="details-actions">
            <Button
              variant="primary"
              size="lg"
              icon="play"
              autoFocus
              navId={`details:play:${m.id}`}
              onClick={() => (advanced && manualSources ? setShowSources(true) : navigate(paths.player(m.type, m.id, target.videoId)))}
            >
              {playLabel(target, tr)}
            </Button>
            {resumeProgress || target.verb === 'resume' ? (
              <Button size="lg" icon="restart" navId={`details:start-over:${m.id}`} onClick={() => navigate(paths.playerFresh(m.type, m.id, target.videoId))}>
                {t('action.startOver')}
              </Button>
            ) : null}
            <Button
              size="lg"
              icon={saved ? 'check' : 'plus'}
              pressed={saved}
              navId={`details:list:${m.id}`}
              onClick={() => toast(libraryActions.toggle(m) ? t('list.added', { title: m.name }) : t('list.removed', { title: m.name }), 'success')}
            >
              {saved ? t('list.inList') : t('list.addLong')}
            </Button>
            {m.trailerYtIds.length ? (
              <Button size="lg" icon="movie" navId={`details:trailer:${m.id}`} onClick={() => setTrailer(m.trailerYtIds[0])}>
                {t('details.trailer')}
              </Button>
            ) : null}
            {advanced ? (
              <Button size="lg" icon="sources" navId={`details:sources:${m.id}`} onClick={() => setShowSources(true)}>
                {t('sources.button')}
              </Button>
            ) : null}
          </div>
          {resumeProgress ? (
            <div className="details__resume">
              <ProgressBar value={progressFraction(resumeProgress)} />
              <span>{t('time.minutesLeft', { minutes: Math.max(1, Math.round((resumeProgress.duration - resumeProgress.position) / 60)) })}</span>
            </div>
          ) : null}
          {streams.status === 'success' && streams.data && !streams.data.ranked.some((r) => r.eligibility.eligible) ? (
            <p className="notice notice--warn">
              <Icon name="alert" /> {t('details.notPlayable')}
            </p>
          ) : null}
        </div>
      </div>
      {trailer ? <TrailerPlayer ytId={trailer} title={m.name} onClose={() => setTrailer(null)} /> : null}
      <div className="details__below">
        {isSeries ? <Episodes meta={m} /> : null}
        <Similar meta={m} />
      </div>
      {showSources ? (
        <Modal title={t('sources.title')} wide onClose={() => setShowSources(false)}>
          <SourcesLoader
            type={m.type}
            videoId={target.videoId}
            onPick={(candidateId) => {
              setShowSources(false);
              navigate(paths.player(m.type, m.id, target.videoId, candidateId));
            }}
          />
        </Modal>
      ) : null}
    </Screen>
  );
}

/** "Play", "Resume", "Continue S1 E2" — localised. */
export function playLabel(target: PlayTarget, tr: ReturnType<typeof useT>): string {
  const ep = target.video?.season != null && target.video?.episode != null ? tr.t('episode.short', { season: target.video.season, episode: target.video.episode }) : '';
  const verb = target.verb === 'resume' ? tr.t('action.resume') : target.verb === 'continue' ? tr.t('action.continue') : tr.t('action.play');
  return ep ? `${verb} · ${ep}` : verb;
}
