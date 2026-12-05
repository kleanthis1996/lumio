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

type DetailsTab = 'episodes' | 'about' | 'cast' | 'similar';

function Facts({ meta, quality }: { meta: MetaDetail; quality: string | null }) {
  const { t } = useT();
  const isSeries = meta.videos.length > 0 && meta.type !== 'movie';
  const advanced = experienceStore.use(selectIsAdvanced); // type and quality labels: Advanced only
  const seasons = isSeries ? seasonsOf(meta.videos).filter((s) => s > 0).length : 0;
  const typeName = meta.type === 'series' ? t('details.typeSeries') : meta.type === 'movie' ? t('details.typeFilm') : meta.type;
  return (
    <div className="details__facts">
      {advanced ? <span className="fact">{typeName}</span> : null}
      {meta.releaseInfo ?? meta.year ? <span className="fact">{meta.releaseInfo ?? meta.year}</span> : null}
      {seasons > 0 ? <span className="fact">{seasons === 1 ? t('details.oneSeason') : t('details.seasonsCount', { n: seasons })}</span> : null}
      {!isSeries && meta.runtime ? <span className="fact">{meta.runtime.replace('min', t('common.minutesShort'))}</span> : null}
      {meta.imdbRating ? (
        <span className="fact fact--rating">
          <Icon name="star" size="0.95em" /> {meta.imdbRating.toFixed(1)}
        </span>
      ) : null}
      {advanced && quality ? <span className="fact">{quality}</span> : null}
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
  const [choosing, setChoosing] = useState(false);
  const episodes = meta.videos.filter((v) => (seasons.length ? v.season === season : true));

  if (meta.videos.length === 0) return <EmptyState icon="series" title={t('details.noEpisodes')} message={t('details.noEpisodesHint')} />;

  const seasonName = (s: number | undefined) => (s === 0 ? t('details.specials') : t('details.seasonN', { n: s ?? 1 }));
  const play = (v: Video) => navigate(paths.player(meta.type, meta.id, v.id));
  return (
    <section className="episodes" aria-label={t('details.episodes')}>
      <div className="episodes__bar" data-nav-row="seasons">
        {seasons.length > 1 ? (
          <button type="button" className="season-pick" onClick={() => setChoosing(true)} data-nav="" data-nav-id="details:season" aria-haspopup="dialog">
            <span>{seasonName(season)}</span>
            <Icon name="up" size="1.1em" className="season-pick__arrow" />
          </button>
        ) : null}
        <span className="episodes__count">{episodes.length === 1 ? t('details.oneEpisode') : t('details.episodesCount', { n: episodes.length })}</span>
      </div>
      <ol className="episode-list">
        {episodes.map((v) => {
          const p = progress[v.id];
          const isWatched = !!watched[v.id];
          const fraction = progressFraction(p);
          const inProgress = !!p && fraction > 0 && !isWatched;
          return (
            <li key={v.id} className={`episode ${isWatched ? 'is-watched' : ''} ${cont?.videoId === v.id ? 'is-next' : ''}`} data-nav-row={`ep:${v.id}`}>
              <button type="button" className="episode__main" onClick={() => play(v)} data-nav="" data-nav-id={`ep:${v.id}`} aria-label={t('details.playEpisode', { episode: v.episode ?? '', title: v.title })}>
                <span className="episode__thumb">
                  {v.thumbnail ? <img src={sizedImageUrl(v.thumbnail, artWidth('landscape'), 'landscape')} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" /> : <span className="episode__thumb-fallback">{v.episode ?? '•'}</span>}
                  <span className="episode__play">
                    <Icon name="play" size="1.5rem" />
                  </span>
                </span>
                <span className="episode__text">
                  <span className="episode__title">
                    {v.episode != null ? `${v.episode}. ` : null}
                    {v.title}
                  </span>
                  <span className="episode__meta">
                    {[meta.runtime ? meta.runtime.replace('min', t('common.minutesShort')) : tr.date(v.released), isWatched ? t('details.watched') : null, cont?.videoId === v.id && !inProgress ? t('details.upNext') : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  {inProgress ? (
                    <span className="episode__progress-line">
                      <ProgressBar value={fraction} />
                      <span>{t('time.minutesLeft', { minutes: Math.max(1, Math.round((p.duration - p.position) / 60)) })}</span>
                    </span>
                  ) : v.overview ? (
                    <span className="episode__overview">{v.overview}</span>
                  ) : null}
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
      {choosing ? (
        <Modal title={t('details.chooseSeason')} side onClose={() => setChoosing(false)}>
          <div className="season-list" data-nav-row="season-list">
            {seasons.map((s) => (
              <Chip
                key={s}
                selected={s === season}
                navId={`season:${s}`}
                onClick={() => {
                  setSeason(s);
                  setChoosing(false);
                }}
              >
                {seasonName(s)}
              </Chip>
            ))}
          </div>
        </Modal>
      ) : null}
    </section>
  );
}

function About({ meta }: { meta: MetaDetail }) {
  const tr = useT();
  const { t } = tr;
  const rows: [string, string][] = [];
  if (meta.genres.length) rows.push([t('details.genres'), meta.genres.map((g) => genreLabel(g, tr)).join(', ')]);
  if (meta.releaseInfo ?? meta.year) rows.push([t('details.released'), String(meta.releaseInfo ?? meta.year)]);
  if (meta.runtime) rows.push([t('details.runtime'), meta.runtime.replace('min', t('common.minutesShort'))]);
  if (meta.directors.length) rows.push([meta.directors.length > 1 ? t('details.directors') : t('details.director'), meta.directors.join(', ')]);
  if (meta.writers.length) rows.push([t('details.writers'), meta.writers.slice(0, 4).join(', ')]);
  if (meta.country) rows.push([t('details.country'), meta.country]);
  if (meta.awards) rows.push([t('details.awards'), meta.awards]);
  return (
    <section className="title-about">
      {meta.description ? <p className="title-about__text">{meta.description}</p> : null}
      {rows.length ? (
        <dl className="title-about__facts">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}

function CastList({ meta }: { meta: MetaDetail }) {
  const { t } = useT();
  if (!meta.cast.length) return <p className="title-about__text">{t('details.noCast')}</p>;
  return (
    <ul className="cast-list">
      {meta.cast.slice(0, 18).map((name) => (
        <li key={name} className="cast-person">
          <span className="cast-person__face" aria-hidden="true">
            {name
              .split(/\s+/)
              .filter(Boolean)
              .slice(0, 2)
              .map((w) => w[0])
              .join('')}
          </span>
          <span className="cast-person__name">{name}</span>
        </li>
      ))}
    </ul>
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
  if (!ref) return <p className="title-about__text">{tr.t('details.noSimilar')}</p>;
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
  const [moreOpen, setMoreOpen] = useState(false);
  const [trailer, setTrailer] = useState<string | null>(null);
  const [tab, setTab] = useState<DetailsTab | null>(null);
  // Tabs already opened stay built (just hidden), so moving between them is instant.
  const [opened, setOpened] = useState<DetailsTab[]>([]);
  // A title with a trailer: connect to YouTube now, so pressing "Trailer" starts it sooner.
  const hasTrailer = (meta.data?.trailerYtIds.length ?? 0) > 0;
  useEffect(() => {
    if (hasTrailer) preconnectYouTube();
  }, [hasTrailer]);

  const target = meta.data ? resolvePlayTarget(meta.data, cont, progress, watched) : null;
  const streams = useRankedStreams(type, target?.videoId ?? null, !!target);
  const quality = qualitySummary(streams.data?.ranked);

  useEffect(() => {
    setShowSources(false);
    setMoreOpen(false);
    setTab(null);
    setOpened([]);
  }, [id]);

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
  const hasStartOver = !!(resumeProgress || target.verb === 'resume');
  const hasMore = hasStartOver || advanced;
  const tabs: DetailsTab[] = isSeries ? ['episodes', 'about', 'similar'] : ['similar', 'about']; // Cast is shown under About
  const current = tab ?? tabs[0];
  const built = opened.includes(current) ? opened : [...opened, current];
  const pick = (k: DetailsTab) => {
    if (k === current) return;
    setTab(k);
    setOpened((o) => (o.includes(k) ? o : [...o, k]));
  };
  const tabName: Record<DetailsTab, string> = { episodes: t('details.episodes'), about: t('details.about'), cast: t('details.cast'), similar: t('details.moreLikeThis') };
  // The second line of the big button: which episode, and how much is left.
  const ep = target.video?.season != null && target.video?.episode != null ? t('episode.short', { season: target.video.season, episode: target.video.episode }) : '';
  const left = resumeProgress ? t('time.minutesLeft', { minutes: Math.max(1, Math.round((resumeProgress.duration - resumeProgress.position) / 60)) }) : '';
  const playSub = [ep, left].filter(Boolean).join(' · ');
  const playVerb = target.verb === 'resume' ? (isSeries ? t('action.continueWatching') : t('action.resume')) : target.verb === 'continue' ? t('action.continue') : t('action.play');

  return (
    <Screen className="screen--details" back>
      <div className="details__backdrop" aria-hidden="true">
        {m.background ? <img src={sizedImageUrl(m.background, artWidth('backdrop'), 'backdrop')} alt="" decoding="async" fetchPriority="high" referrerPolicy="no-referrer" /> : null}
        <div className="details__shade" />
      </div>
      <div className="details" data-nav-top="">
        <div className="details__info">
          {m.logo ? <img className="details__logo" src={m.logo} alt={m.name} referrerPolicy="no-referrer" /> : <h1 className="details__title">{m.name}</h1>}
          <Facts meta={m} quality={quality} />
          {m.genres.length ? (
            <div className="details__genres">
              {m.genres.slice(0, 3).map((g) => (
                <span key={g} className="genre-pill">
                  {genreLabel(g, tr)}
                </span>
              ))}
            </div>
          ) : null}
          {m.description ? <p className="details__synopsis">{m.description}</p> : null}
          <div className="details__actions" data-nav-row="details-actions">
            <button
              type="button"
              className="play-big"
              data-nav=""
              data-nav-id={`details:play:${m.id}`}
              data-nav-autofocus=""
              aria-label={playSub ? `${playVerb}, ${playSub}` : playVerb}
              onClick={() => (advanced && manualSources ? setShowSources(true) : navigate(paths.player(m.type, m.id, target.videoId)))}
            >
              <Icon name="play" size="1.6rem" />
              <span className="play-big__text">
                <span className="play-big__verb">{playVerb}</span>
                {playSub ? <span className="play-big__sub">{playSub}</span> : null}
              </span>
            </button>
            <Button
              size="lg"
              variant="ghost"
              className="btn--outline"
              icon={saved ? 'check' : 'plus'}
              pressed={saved}
              navId={`details:list:${m.id}`}
              onClick={() => toast(libraryActions.toggle(m) ? t('list.added', { title: m.name }) : t('list.removed', { title: m.name }), 'success')}
            >
              {saved ? t('list.inList') : t('list.add')}
            </Button>
            {m.trailerYtIds.length ? (
              <Button size="lg" variant="ghost" className="btn--outline" icon="movie" navId={`details:trailer:${m.id}`} onClick={() => setTrailer(m.trailerYtIds[0])}>
                {t('details.trailer')}
              </Button>
            ) : null}
            {hasMore ? (
              <Button size="lg" variant="ghost" className="btn--outline" pressed={moreOpen} navId={`details:more:${m.id}`} onClick={() => setMoreOpen((o) => !o)}>
                {t('action.more')}
              </Button>
            ) : null}
            {moreOpen && hasStartOver ? (
              <Button size="lg" variant="ghost" className="btn--outline" icon="restart" navId={`details:start-over:${m.id}`} onClick={() => navigate(paths.playerFresh(m.type, m.id, target.videoId))}>
                {t('action.startOver')}
              </Button>
            ) : null}
            {moreOpen && advanced ? (
              <Button size="lg" variant="ghost" className="btn--outline" icon="sources" navId={`details:sources:${m.id}`} onClick={() => setShowSources(true)}>
                {t('sources.button')}
              </Button>
            ) : null}
          </div>
          {streams.status === 'success' && streams.data && !streams.data.ranked.some((r) => r.eligibility.eligible) ? (
            <p className="notice notice--warn">
              <Icon name="alert" /> {t('details.notPlayable')}
            </p>
          ) : null}
        </div>
      </div>
      {trailer ? <TrailerPlayer ytId={trailer} title={m.name} onClose={() => setTrailer(null)} /> : null}
      <div className="details__below">
        <div className="details-tabs" role="tablist" data-nav-row="details-tabs">
          {tabs.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={k === current}
              className={`details-tab ${k === current ? 'is-active' : ''}`}
              data-nav=""
              data-nav-id={`details:tab:${k}`}
              onClick={() => pick(k)}
              onFocus={() => pick(k)}
            >
              {tabName[k]}
            </button>
          ))}
        </div>
        <div className={`details-panel ${current === 'episodes' && m.poster ? 'details-panel--with-art' : ''}`} role="tabpanel">
          <div className="details-panel__main">
            {tabs
              .filter((k) => built.includes(k))
              .map((k) => (
                <div key={k} hidden={k !== current}>
                  {k === 'episodes' ? (
                    <Episodes meta={m} />
                  ) : k === 'about' ? (
                    <>
                      <About meta={m} />
                      {m.cast.length ? (
                        <>
                          <h3 className="details-cast__title">{t('details.cast')}</h3>
                          <CastList meta={m} />
                        </>
                      ) : null}
                    </>
                  ) : (
                    <Similar meta={m} />
                  )}
                </div>
              ))}
          </div>
          {current === 'episodes' && m.poster ? (
            <div className="details-panel__art" aria-hidden="true">
              <img src={sizedImageUrl(m.poster, Math.round(artWidth('poster') * 1.6), 'poster')} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
            </div>
          ) : null}
        </div>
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
