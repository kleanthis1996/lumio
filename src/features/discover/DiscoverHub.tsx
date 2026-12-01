import { useMemo, useState } from 'react';
import { Screen } from '../../app/AppShell';
import { navigate, paths } from '../../app/router';
import { Button, Chip } from '../../components/buttons/Button';
import { Artwork, PosterCard } from '../../components/cards/Cards';
import { Icon, type IconName } from '../../components/icons';
import { Row } from '../../components/carousels/Row';
import { EmptyState, ErrorState, SkeletonGrid } from '../../components/feedback/Feedback';
import { useActiveAddons, useCatalogRow, useMergedCatalogs } from '../../hooks/useCatalog';
import { genreLabel, useT } from '../../i18n';
import type { MetaPreview } from '../../integrations/stremio/types';
import { experienceStore, selectIsAdvanced } from '../../stores/experience';
import { libraryStore } from '../../stores/library';
import { availableMoods, bestFirst, genreSources, MOODS, newestFirst, pickSurprise, rowSources, typesFor, type DiscoverType, type Mood } from './moods';

/**
 * Discover, for when you don't know what to watch: one question ("What are you in the mood
 * for?"), big mood tiles, a Surprise me button and two ready-made rows. A mood opens its best
 * matches, highest rated first. Full catalog filters live in Movies and Series.
 */
/** The "Suggest something" list, opened like a mood. */
const FOR_YOU = 'for-you';

export function DiscoverHub({ type: routeType, genre, mood: moodId }: { type?: string; genre?: string; mood?: string }) {
  const addons = useActiveAddons();
  const type: DiscoverType = routeType === 'movie' || routeType === 'series' ? routeType : 'all';
  const mood = useMemo<Mood | null>(() => {
    const known = MOODS.find((m) => m.id === moodId);
    if (known) return known;
    // A single genre (e.g. from Search) behaves like a mood.
    return genre ? { id: `genre:${genre}`, emoji: '🎬', icon: 'clapper', short: 'nav.discover', label: 'nav.discover', genres: [genre] } : null;
  }, [moodId, genre]);

  if (addons.length === 0) return <NoSources />;
  if (moodId === FOR_YOU) return <ForYou type={type} />;
  return mood ? <MoodResults mood={mood} genre={genre} type={type} /> : <Moods type={type} />;
}

function NoSources() {
  const { t } = useT();
  const advanced = experienceStore.use(selectIsAdvanced);
  return (
    <Screen title={t('nav.discover')}>
      <EmptyState
        icon="addons"
        title={t('home.empty.title')}
        message={advanced ? t('home.empty.advanced') : t('home.empty.standard')}
        action={
          <Button variant="primary" autoFocus icon="link" onClick={() => navigate(paths.settings('account'))}>
            {t('account.connect')}
          </Button>
        }
      />
    </Screen>
  );
}

function TypeChips({ type, onChange }: { type: DiscoverType; onChange: (t: DiscoverType) => void }) {
  const { t } = useT();
  const options: { key: DiscoverType; label: string }[] = [
    { key: 'all', label: t('discover.all') },
    { key: 'movie', label: t('type.movies') },
    { key: 'series', label: t('type.series') },
  ];
  return (
    <>
      {options.map((o) => (
        <Chip key={o.key} selected={o.key === type} navId={`discover-type:${o.key}`} onClick={() => onChange(o.key)}>
          {o.label}
        </Chip>
      ))}
    </>
  );
}

function useExcluded() {
  const watched = libraryStore.use((s) => s.watched);
  const cont = libraryStore.use((s) => s.continueWatching);
  return useMemo(() => new Set([...Object.keys(watched), ...cont.map((c) => c.metaId)]), [watched, cont]);
}

function Cards({ rowId, items, firstAutoFocus = false }: { rowId: string; items: MetaPreview[]; firstAutoFocus?: boolean }) {
  const saved = libraryStore.use((s) => s.list);
  const savedIds = useMemo(() => new Set(saved.map((i) => i.id)), [saved]);
  return (
    <>
      {items.map((m, i) => (
        <PosterCard key={m.id} meta={m} navId={`${rowId}:${m.id}`} saved={savedIds.has(m.id)} autoFocus={firstAutoFocus && i === 0} onSelect={() => navigate(paths.details(m.type, m.id))} />
      ))}
    </>
  );
}

/* ------------------------------------------------------------------ moods (start) */

function Moods({ type }: { type: DiscoverType }) {
  const tr = useT();
  const { t } = tr;
  const addons = useActiveAddons();
  const types = typesFor(type);
  const moods = useMemo(() => availableMoods(addons, types), [addons, types.join()]);
  const top = useMergedCatalogs(rowSources(addons, types, 'imdbRating'), 30);
  const fresh = useMergedCatalogs(rowSources(addons, types, 'year'), 30);
  const topItems = useMemo(() => bestFirst(top.data ?? []), [top.data]);
  const freshItems = useMemo(() => newestFirst(fresh.data ?? []), [fresh.data]);
  const excluded = useExcluded();
  const canPick = topItems.length > 0 || freshItems.length > 0;
  const surprise = () => {
    const pick = pickSurprise([...topItems, ...freshItems], excluded);
    if (pick) navigate(paths.details(pick.type, pick.id));
  };

  const actions: { id: string; icon: IconName; title: string; hint: string; run: () => void; disabled?: boolean }[] = [
    { id: 'suggest', icon: 'sparkle', title: t('discover.suggest'), hint: t('discover.suggestHint'), run: () => navigate(paths.discover(type === 'all' ? undefined : type, undefined, FOR_YOU)) },
    { id: 'surprise', icon: 'dice', title: t('discover.surpriseTitle'), hint: t('discover.surpriseHint'), run: surprise, disabled: !canPick },
    { id: 'genres', icon: 'sliders', title: t('discover.byGenre'), hint: t('discover.byGenreHint'), run: () => navigate(type === 'series' ? paths.series() : paths.movies()) },
  ];

  return (
    <Screen className="screen--discover-hub screen--discover-new">
      <header className="discover-hero">
        <h1 className="discover-hero__title">{t('nav.discover')}</h1>
        <p className="discover-hero__lead">{t('discover.lead')}</p>
      </header>
      <div className="discover-actions" data-nav-row="discover-actions">
        {actions.map((a, i) => (
          <button
            key={a.id}
            type="button"
            className="discover-action"
            data-nav=""
            data-nav-id={`discover:${a.id}`}
            data-nav-autofocus={i === 0 ? '' : undefined}
            disabled={a.disabled}
            onClick={a.run}
          >
            <Icon name={a.icon} size="3rem" />
            <span className="discover-action__title">{a.title}</span>
            <span className="discover-action__hint">{a.hint}</span>
          </button>
        ))}
      </div>

      {moods.length ? (
        <section className="row discover-collections" aria-label={t('discover.collections')}>
          <header className="row__header">
            <h2 className="row__title">{t('discover.collections')}</h2>
          </header>
          <div className="row__track collection-track" data-nav-row="discover-collections" data-nav-scroll="x">
            {moods.map((m) => (
              <CollectionTile key={m.id} mood={m} type={type} />
            ))}
          </div>
        </section>
      ) : null}

      <div className="rows">
        <Row rowId="discover-top" title={t('discover.row.topRated')} status={top.status === 'error' ? 'error' : topItems.length ? 'success' : top.isLoading ? 'loading' : 'empty'} error={top.error} onRetry={top.refetch}>
          <Cards rowId="discover-top" items={topItems} />
        </Row>
        <Row rowId="discover-new" title={t('discover.row.newest')} status={fresh.status === 'error' ? 'error' : freshItems.length ? 'success' : fresh.isLoading ? 'loading' : 'empty'} error={fresh.error} onRetry={fresh.refetch}>
          <Cards rowId="discover-new" items={freshItems} />
        </Row>
      </div>
    </Screen>
  );
}

/** A collection: the category's name over a picture from one of its own top titles. */
function CollectionTile({ mood, type }: { mood: Mood; type: DiscoverType }) {
  const { t } = useT();
  const addons = useActiveAddons();
  const source = useMemo(() => genreSources(addons, mood.genres, typesFor(type))[0] ?? null, [addons, mood, type]);
  const row = useCatalogRow(source?.ref ?? null, source?.extra ?? {});
  const picture = useMemo(() => (row.data ?? []).find((m) => m.background)?.background, [row.data]);
  return (
    <button type="button" className="collection-tile" data-nav="" data-nav-id={`mood:${mood.id}`} onClick={() => navigate(paths.discover(type === 'all' ? undefined : type, undefined, mood.id))}>
      <span className="collection-tile__art">{picture ? <Artwork src={picture} alt="" shape="landscape" /> : null}</span>
      <span className="collection-tile__shade" />
      <span className="collection-tile__label">{t(mood.short)}</span>
    </button>
  );
}

/** "Suggest something": highly rated and new titles you haven't watched or started, best first. */
function ForYou({ type }: { type: DiscoverType }) {
  const { t } = useT();
  const addons = useActiveAddons();
  const types = typesFor(type);
  const top = useMergedCatalogs(rowSources(addons, types, 'imdbRating'), 60);
  const fresh = useMergedCatalogs(rowSources(addons, types, 'year'), 60);
  const excluded = useExcluded();
  const items = useMemo(() => {
    const seen = new Set<string>();
    return bestFirst([...(top.data ?? []), ...(fresh.data ?? [])]).filter((m) => !excluded.has(m.id) && !seen.has(m.id) && (seen.add(m.id), true));
  }, [top.data, fresh.data, excluded]);
  const loading = !top.data && !fresh.data && (top.isLoading || fresh.isLoading);
  return (
    <Screen title={t('discover.forYou')} back className="screen--discover-hub">
      {top.status === 'error' && fresh.status === 'error' ? (
        <ErrorState title={t('discover.loadFailed')} message={t('error.friendly.generic')} onRetry={() => (top.refetch(), fresh.refetch())} />
      ) : loading ? (
        <SkeletonGrid />
      ) : items.length === 0 ? (
        <EmptyState icon="discover" title={t('discover.nothing')} message={t('discover.moodEmpty')} />
      ) : (
        <div className="poster-grid">
          <Cards rowId="discover-result" items={items} firstAutoFocus />
        </div>
      )}
    </Screen>
  );
}

/* ------------------------------------------------------------------ one mood */

function MoodResults({ mood, genre, type }: { mood: Mood; genre?: string; type: DiscoverType }) {
  const tr = useT();
  const { t } = tr;
  const addons = useActiveAddons();
  const [order, setOrder] = useState<'best' | 'new'>('best');
  const sources = useMemo(() => genreSources(addons, mood.genres, typesFor(type)), [addons, mood, type]);
  const results = useMergedCatalogs(sources, 80);
  const items = useMemo(() => (order === 'best' ? bestFirst(results.data ?? []) : newestFirst(results.data ?? [])), [results.data, order]);
  const title = mood.id.startsWith('genre:') ? genreLabel(mood.genres[0], tr) : t(mood.label);
  const setType = (next: DiscoverType) => navigate(paths.discover(next === 'all' ? undefined : next, genre, genre ? undefined : mood.id), { replace: true });

  return (
    <Screen title={`${mood.emoji} ${title}`} back className="screen--discover-hub">
      <div className="discover-refine">
        <div className="discover-refine__group" data-nav-row="discover-refine">
          <TypeChips type={type} onChange={setType} />
          <span className="discover-refine__divider" aria-hidden="true" />
          <Chip selected={order === 'best'} navId="discover-order:best" onClick={() => setOrder('best')}>
            {t('discover.bestFirst')}
          </Chip>
          <Chip selected={order === 'new'} navId="discover-order:new" onClick={() => setOrder('new')}>
            {t('discover.newestFirst')}
          </Chip>
        </div>
      </div>
      {results.status === 'error' && !results.data ? (
        <ErrorState title={t('discover.loadFailed')} message={t('error.friendly.generic')} onRetry={results.refetch} />
      ) : !sources.length || (results.data && items.length === 0) ? (
        <EmptyState icon="discover" title={t('discover.nothing')} message={t('discover.moodEmpty')} />
      ) : !results.data ? (
        <SkeletonGrid />
      ) : (
        <div className="poster-grid">
          <Cards rowId="discover-result" items={items} firstAutoFocus />
        </div>
      )}
    </Screen>
  );
}
