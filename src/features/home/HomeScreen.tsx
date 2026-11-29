import { useMemo, useRef, useState } from 'react';
import { navigate, paths } from '../../app/router';
import { Screen } from '../../app/AppShell';
import { Button } from '../../components/buttons/Button';
import { LandscapeCard, PosterCard } from '../../components/cards/Cards';
import { Row } from '../../components/carousels/Row';
import { Modal } from '../../components/overlays/Modal';
import { EmptyState, ErrorState } from '../../components/feedback/Feedback';
import { Icon } from '../../components/icons';
import { genreOptions, isBrowsable, listCatalogs } from '../../integrations/stremio/catalogs/catalogs';
import type { AddonDescriptor, CatalogExtraArgs, CatalogRef, MetaPreview } from '../../integrations/stremio/types';
import { useActiveAddons, useCatalogRow, useMergedCatalogs } from '../../hooks/useCatalog';
import { libraryActions, libraryStore, progressFraction } from '../../stores/library';
import { toast } from '../../stores/ui';
import { genreLabel, useT, type MessageKey, type Translator } from '../../i18n';
import { catalogTitle } from '../../i18n/content';
import { experienceStore, selectIsAdvanced } from '../../stores/experience';
import { perfStore, selectBudget, useArtWidth } from '../../stores/performance';
import { sizedImageUrl } from '../../performance/images';
import { useNearScreen } from '../../hooks/useNearScreen';
import { focusManager } from '../../navigation/focusManager';
import { routerStore } from '../../app/router';

const GENRE_ROWS: { title: MessageKey; genres: string[] }[] = [
  { title: 'home.row.actionAdventure', genres: ['Action', 'Adventure'] },
  { title: 'genre.drama', genres: ['Drama'] },
  { title: 'genre.comedy', genres: ['Comedy'] },
  { title: 'genre.animation', genres: ['Animation'] },
];

const MAX_CATALOG_ROWS = 6;

type RowPlan =
  | { kind: 'catalog'; id: string; title: string; ref: CatalogRef }
  | { kind: 'merged'; id: string; title: string; subtitle?: string; sources: { ref: CatalogRef; extra: CatalogExtraArgs }[]; exclude?: Set<string> };

function genreSources(addons: AddonDescriptor[], genres: string[]) {
  const sources: { ref: CatalogRef; extra: CatalogExtraArgs }[] = [];
  const usedTypes = new Set<string>();
  for (const ref of listCatalogs(addons, { browsable: true })) {
    if (usedTypes.has(ref.catalog.type)) continue;
    const options = genreOptions(ref.catalog);
    const matches = genres.filter((g) => options.includes(g));
    if (matches.length === 0) continue;
    usedTypes.add(ref.catalog.type);
    for (const genre of matches) sources.push({ ref, extra: { genre } });
  }
  return sources;
}

function planRows(addons: AddonDescriptor[], topGenre: string | null, savedIds: Set<string>, tr: Translator): RowPlan[] {
  const catalogs = listCatalogs(addons, { browsable: true }).filter((r) => r.catalog.extra.every((e) => !e.isRequired) && isBrowsable(r.catalog));
  const plan: RowPlan[] = catalogs.slice(0, MAX_CATALOG_ROWS).map((ref) => ({ kind: 'catalog', id: `cat:${ref.key}`, title: catalogTitle(ref, tr), ref }));

  if (topGenre) {
    const sources = genreSources(addons, [topGenre]);
    if (sources.length) {
      plan.splice(Math.min(2, plan.length), 0, {
        kind: 'merged',
        id: `rec:${topGenre}`,
        title: tr.t('home.row.recommended'),
        subtitle: tr.t('home.row.recommendedBecause', { genre: genreLabel(topGenre, tr) }),
        sources,
        exclude: savedIds,
      });
    }
  }
  for (const g of GENRE_ROWS) {
    const sources = genreSources(addons, g.genres);
    if (sources.length) plan.push({ kind: 'merged', id: `genre:${g.title}`, title: tr.t(g.title), sources });
  }
  return plan;
}

function useFeatured(ref: CatalogRef | null) {
  // The hero is the first thing on screen: its catalog request goes first.
  const row = useCatalogRow(ref, {}, { priority: 100 });
  return { ...row, item: row.data?.find((m) => m.background) ?? row.data?.[0] };
}

function Hero({ refForHero }: { refForHero: CatalogRef | null }) {
  const tr = useT();
  const { t } = tr;
  const { item, status, refetch } = useFeatured(refForHero);
  const backdropPx = useArtWidth('backdrop');
  const saved = libraryStore.use((s) => (item ? s.list.some((i) => i.id === item.id) : false));
  if (status === 'error') {
    return (
      <div className="hero hero--empty">
        <ErrorState title={t('home.featuredFailed')} message={t('error.friendly.generic')} onRetry={refetch} />
      </div>
    );
  }
  if (!item) return <div className="hero hero--loading skeleton" aria-hidden="true" />;
  return (
    <section className="hero" aria-label={`Featured: ${item.name}`}>
      {item.background ? <img className="hero__art" src={sizedImageUrl(item.background, backdropPx, 'backdrop')} alt="" fetchPriority="high" decoding="async" referrerPolicy="no-referrer" /> : null}
      <div className="hero__shade" />
      <div className="hero__content" data-nav-top="">
        <span className="hero__eyebrow">{item.type === 'series' ? t('home.featuredSeries') : t('home.featuredFilm')}</span>
        <h1 className="hero__title">{item.name}</h1>
        <div className="hero__facts">
          {item.year ? <span>{item.releaseInfo ?? item.year}</span> : null}
          {item.genres.slice(0, 3).map((g) => (
            <span key={g}>{genreLabel(g, tr)}</span>
          ))}
          {item.imdbRating ? (
            <span className="hero__rating">
              <Icon name="star" size="0.9em" /> {item.imdbRating.toFixed(1)}
            </span>
          ) : null}
          {item.runtime && item.type === 'movie' ? <span>{item.runtime.replace('min', t('common.minutesShort'))}</span> : null}
        </div>
        {item.description ? <p className="hero__synopsis">{item.description}</p> : null}
        <div className="hero__actions">
          <Button variant="primary" size="lg" icon="play" autoFocus navId={`hero:play:${item.id}`} onClick={() => navigate(paths.player(item.type, item.id))}>
            {t('action.play')}
          </Button>
          <Button size="lg" icon="info" navId={`hero:info:${item.id}`} onClick={() => navigate(paths.details(item.type, item.id))}>
            {t('action.moreInfo')}
          </Button>
          <Button
            size="lg"
            icon={saved ? 'check' : 'plus'}
            navId={`hero:list:${item.id}`}
            pressed={saved}
            onClick={() => toast(libraryActions.toggle(item) ? t('list.added', { title: item.name }) : t('list.removed', { title: item.name }), 'success')}
          >
            {saved ? t('list.inList') : t('list.add')}
          </Button>
        </div>
      </div>
    </section>
  );
}

/** Index of the card that focus will return to in this row (Back from Details), or -1. */
function restoredIndex(rowId: string, items: MetaPreview[]): number {
  const saved = focusManager.savedFocus(routerStore.getState().path);
  if (!saved?.startsWith(`${rowId}:`)) return -1;
  const id = saved.slice(rowId.length + 1);
  return items.findIndex((m) => m.id === id);
}

/**
 * Cards of one row. Only a window of cards is rendered (size set by the device budget) and it
 * grows as focus approaches its end, so a 100-item catalog never puts 100 cards in the DOM.
 */
function PosterItems({ rowId, items, exclude }: { rowId: string; items: MetaPreview[]; exclude?: Set<string> }) {
  const saved = libraryStore.use((s) => s.list);
  const savedIds = useMemo(() => new Set(saved.map((i) => i.id)), [saved]);
  const budget = perfStore.use(selectBudget);
  const visible = useMemo(() => (exclude ? items.filter((m) => !exclude.has(m.id)) : items), [items, exclude]);
  const [limit, setLimit] = useState(() => Math.max(budget.rowWindow, restoredIndex(rowId, visible) + 6));
  const shown = visible.slice(0, limit);
  return (
    <>
      {shown.map((m, i) => (
        <PosterCard
          key={m.id}
          meta={m}
          navId={`${rowId}:${m.id}`}
          saved={savedIds.has(m.id)}
          eager={i < budget.eagerCards}
          onFocus={i >= limit - 4 && limit < visible.length ? () => setLimit((l) => l + budget.rowWindow) : undefined}
          onSelect={() => navigate(paths.details(m.type, m.id))}
        />
      ))}
    </>
  );
}

/** Rows below the first few start loading only as they approach the screen. */
function useDeferredRow(rowId: string, index: number) {
  const ref = useRef<HTMLElement | null>(null);
  const eagerRows = perfStore.getState().budget.eagerRows;
  const saved = focusManager.savedFocus(routerStore.getState().path);
  const near = useNearScreen(ref, index < eagerRows || !!saved?.startsWith(`${rowId}:`));
  return { ref, near };
}

function CatalogRow({ plan, index }: { plan: Extract<RowPlan, { kind: 'catalog' }>; index: number }) {
  const { ref, near } = useDeferredRow(plan.id, index);
  const { data, status, error, refetch } = useCatalogRow(plan.ref, {}, { enabled: near, priority: -index });
  const rowStatus = status === 'success' ? (data && data.length ? 'success' : 'empty') : status === 'error' ? 'error' : 'loading';
  return (
    <Row sectionRef={ref} rowId={plan.id} title={plan.title} status={rowStatus} error={error} onRetry={refetch}>
      {data ? <PosterItems rowId={plan.id} items={data} /> : null}
    </Row>
  );
}

function MergedRow({ plan, index }: { plan: Extract<RowPlan, { kind: 'merged' }>; index: number }) {
  const { ref, near } = useDeferredRow(plan.id, index);
  const { data, status, error, refetch } = useMergedCatalogs(plan.sources, 24, { enabled: near, priority: -index });
  const items = useMemo(() => (data ?? []).filter((m) => !plan.exclude?.has(m.id)), [data, plan.exclude]);
  const rowStatus = status === 'success' ? (items.length ? 'success' : 'empty') : status === 'error' ? 'error' : 'loading';
  return (
    <Row sectionRef={ref} rowId={plan.id} title={plan.title} subtitle={plan.subtitle} status={rowStatus} error={error} onRetry={refetch}>
      <PosterItems rowId={plan.id} items={items} />
    </Row>
  );
}

export function ContinueWatchingRow({ editable = false }: { editable?: boolean }) {
  const { t } = useT();
  const entries = libraryStore.use((s) => s.continueWatching);
  const progress = libraryStore.use((s) => s.progress);
  const [menuFor, setMenuFor] = useState<(typeof entries)[number] | null>(null);
  if (entries.length === 0) return null;

  // Removing only takes the title off this row: My List, progress and watched state stay.
  const remove = (c: (typeof entries)[number]) => {
    const i = entries.findIndex((e) => e.metaId === c.metaId);
    const next = entries[i + 1] ?? entries[i - 1];
    setMenuFor(null);
    libraryActions.removeFromContinue(c.metaId);
    toast(t('continue.removed', { title: c.name }), 'success');
    setTimeout(() => {
      if (!(next && focusManager.focusById(`continue:${next.metaId}`))) focusManager.ensureFocus();
    }, 80);
  };

  return (
    <>
      <Row rowId="continue" title={t('home.row.continue')} subtitle={editable ? undefined : t('continue.longPressHint')} shape="landscape" status="success">
        {entries.map((c) => (
          <LandscapeCard
            key={c.metaId}
            navId={`continue:${c.metaId}`}
            title={c.name}
            subtitle={c.episodeTitle}
            season={c.season}
            episode={c.episode}
            image={c.thumbnail ?? c.background ?? c.poster}
            progress={progressFraction(progress[c.videoId])}
            removable={editable}
            onLongPress={editable ? undefined : () => setMenuFor(c)}
            onSelect={() => {
              if (editable) remove(c);
              else navigate(paths.player(c.type, c.metaId, c.videoId));
            }}
          />
        ))}
      </Row>
      {menuFor ? (
        <Modal title={menuFor.name} onClose={() => setMenuFor(null)}>
          <div className="context-menu">
            <Button variant="primary" icon="play" autoFocus navId="continue-menu:resume" onClick={() => (setMenuFor(null), navigate(paths.player(menuFor.type, menuFor.metaId, menuFor.videoId)))}>
              {t('continue.menu.resume')}
            </Button>
            <Button icon="info" navId="continue-menu:details" onClick={() => (setMenuFor(null), navigate(paths.details(menuFor.type, menuFor.metaId)))}>
              {t('action.moreInfo')}
            </Button>
            <Button icon="trash" navId="continue-menu:remove" onClick={() => remove(menuFor)}>
              {t('continue.menu.remove')}
            </Button>
            <Button navId="continue-menu:cancel" onClick={() => setMenuFor(null)}>
              {t('common.cancel')}
            </Button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

function MyFavoritesRow() {
  const { t } = useT();
  const list = libraryStore.use((s) => s.list);
  if (list.length === 0) return null;
  return (
    <Row rowId="favorites" title={t('home.row.favorites')} status="success" trailing={<span className="row__count">{list.length}</span>}>
      {list.map((i) => (
        <PosterCard key={i.id} meta={i} navId={`favorites:${i.id}`} saved onSelect={() => navigate(paths.details(i.type, i.id))} />
      ))}
    </Row>
  );
}

function topGenreOf(list: { genres: string[] }[]): string | null {
  const counts = new Map<string, number>();
  for (const item of list) for (const g of item.genres) counts.set(g, (counts.get(g) ?? 0) + 1);
  let best: string | null = null;
  let max = 0;
  for (const [g, n] of counts) if (n > max) [best, max] = [g, n];
  return best;
}

export function HomeScreen() {
  const tr = useT();
  const advanced = experienceStore.use(selectIsAdvanced);
  const addons = useActiveAddons();
  const list = libraryStore.use((s) => s.list);
  const topGenre = useMemo(() => topGenreOf(list), [list]);
  const savedIds = useMemo(() => new Set(list.map((i) => i.id)), [list]);
  const plan = useMemo(() => planRows(addons, topGenre, savedIds, tr), [addons, topGenre, savedIds, tr]);
  const heroRef = useMemo(() => listCatalogs(addons, { browsable: true }).find((r) => r.catalog.extra.every((e) => !e.isRequired)) ?? null, [addons]);

  if (addons.length === 0 || !heroRef) {
    // Standard users never manage addons: explain plainly; Advanced users get the shortcut.
    return (
      <Screen className="screen--home screen--padded">
        <EmptyState
          icon="sparkle"
          title={tr.t('home.empty.title')}
          message={advanced ? tr.t('home.empty.advanced') : tr.t('home.empty.standard')}
          action={
            advanced ? (
              <Button variant="primary" icon="addons" autoFocus onClick={() => navigate(paths.addons())}>
                {tr.t('addons.manage')}
              </Button>
            ) : (
              <Button variant="primary" icon="settings" autoFocus onClick={() => navigate(paths.settings())}>
                {tr.t('nav.settings')}
              </Button>
            )
          }
        />
      </Screen>
    );
  }

  return (
    <Screen className="screen--home">
      <Hero refForHero={heroRef} />
      <div className="rows">
        <ContinueWatchingRow />
        {plan.map((p, i) => (p.kind === 'catalog' ? <CatalogRow key={p.id} plan={p} index={i} /> : <MergedRow key={p.id} plan={p} index={i} />))}
        <MyFavoritesRow />
      </div>
    </Screen>
  );
}
