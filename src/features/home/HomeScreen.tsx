import { useMemo, useRef, useState } from 'react';
import { navigate, paths } from '../../app/router';
import { Screen } from '../../app/AppShell';
import { Button } from '../../components/buttons/Button';
import { Artwork, LandscapeCard, PosterCard, useLongPress } from '../../components/cards/Cards';
import { ProgressBar } from '../../components/feedback/Feedback';
import { Row } from '../../components/carousels/Row';
import { Modal } from '../../components/overlays/Modal';
import { EmptyState, ErrorState } from '../../components/feedback/Feedback';
import { Icon } from '../../components/icons';
import type { CatalogRef, MetaPreview } from '../../integrations/stremio/types';
import { planRows, type RowPlan } from './homePlan';
import { useActiveAddons, useCatalogRow } from '../../hooks/useCatalog';
import { libraryActions, libraryStore, progressFraction } from '../../stores/library';
import { toast } from '../../stores/ui';
import { genreLabel, useT } from '../../i18n';
import { experienceStore, selectIsAdvanced } from '../../stores/experience';
import { perfStore, selectBudget, useArtWidth } from '../../stores/performance';
import { sizedImageUrl } from '../../performance/images';
import { useNearScreen } from '../../hooks/useNearScreen';
import { focusManager } from '../../navigation/focusManager';
import { routerStore } from '../../app/router';
import { availableMoods } from '../discover/moods';
import { TrailerStage } from '../trailers/TrailerStage';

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
  const hasContinue = libraryStore.use((s) => s.continueWatching.length > 0);
  if (status === 'error') {
    return (
      <div className="hero hero--empty">
        <ErrorState title={t('home.featuredFailed')} message={t('error.friendly.generic')} onRetry={refetch} />
      </div>
    );
  }
  if (!item) return <div className="hero hero--loading skeleton" aria-hidden="true" />;
  return (
    <section className={`hero ${hasContinue ? 'hero--has-continue' : ''}`} aria-label={`Featured: ${item.name}`} data-meta-type={item.type} data-meta-id={item.id} data-trailer-hero="">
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
        <HeroContinue />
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

function CatalogRow({ plan, index }: { plan: RowPlan; index: number }) {
  const { ref, near } = useDeferredRow(plan.id, index);
  const { data, status, error, refetch } = useCatalogRow(plan.ref, {}, { enabled: near, priority: -index });
  const rowStatus = status === 'success' ? (data && data.length ? 'success' : 'empty') : status === 'error' ? 'error' : 'loading';
  return (
    <Row sectionRef={ref} rowId={plan.id} title={plan.title} status={rowStatus} error={error} onRetry={refetch}>
      {data ? <PosterItems rowId={plan.id} items={data} /> : null}
    </Row>
  );
}


type ContinueEntry = ReturnType<typeof libraryStore.getState>['continueWatching'][number];

/** Long-press menu for a Continue Watching title. Remove only takes it off Continue Watching. */
function useContinueMenu(navPrefix: string) {
  const { t } = useT();
  const entries = libraryStore.use((s) => s.continueWatching);
  const [menuFor, setMenuFor] = useState<ContinueEntry | null>(null);

  const remove = (c: ContinueEntry) => {
    const i = entries.findIndex((e) => e.metaId === c.metaId);
    const next = entries[i + 1] ?? entries[i - 1];
    setMenuFor(null);
    libraryActions.removeFromContinue(c.metaId);
    toast(t('continue.removed', { title: c.name }), 'success');
    setTimeout(() => {
      if (!(next && focusManager.focusById(`${navPrefix}:${next.metaId}`))) focusManager.ensureFocus();
    }, 80);
  };

  const menu = menuFor ? (
    <Modal title={menuFor.name} onClose={() => setMenuFor(null)}>
      <div className="context-menu">
        <Button variant="primary" icon="play" autoFocus navId="continue-menu:resume" onClick={() => (setMenuFor(null), navigate(paths.player(menuFor.type, menuFor.metaId, menuFor.videoId)))}>
          {t('continue.menu.resume')}
        </Button>
        <Button icon="restart" navId="continue-menu:start-over" onClick={() => (setMenuFor(null), navigate(paths.playerFresh(menuFor.type, menuFor.metaId, menuFor.videoId)))}>
          {t('action.startOver')}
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
  ) : null;
  return { entries, remove, open: setMenuFor, menu };
}

/**
 * The most recent Continue Watching title, as one slim "resume" strip under the hero buttons:
 * picture with progress, the title, episode and time left. Down from the buttons reaches it;
 * OK resumes; holding OK opens the menu; "All" opens the full list in My List.
 */
export function minutesLeft(p: { position: number; duration: number } | undefined): number | null {
  if (!p || !(p.duration > 0) || !(p.position >= 0)) return null;
  const left = Math.ceil((p.duration - p.position) / 60);
  return left > 0 ? left : null;
}

function HeroContinue() {
  const tr = useT();
  const { t } = tr;
  const progress = libraryStore.use((s) => s.progress);
  const { entries, open, menu } = useContinueMenu('hero-continue');
  const latest = entries[0];
  const ref = useLongPress(latest ? () => open(latest) : undefined);
  if (!latest) return menu;
  const ep = latest.season != null && latest.episode != null ? t('episode.short', { season: latest.season, episode: latest.episode }) : '';
  const left = minutesLeft(progress[latest.videoId]);
  const meta = [ep, left ? t('home.continue.left', { min: left }) : ''].filter(Boolean).join(' · ');
  return (
    <div className="hero-continue" data-nav-row="hero-continue">
      <button
        ref={ref}
        type="button"
        className="hero-continue__card"
        data-nav=""
        data-nav-id={`hero-continue:${latest.metaId}`}
        data-long-press=""
        onClick={() => navigate(paths.player(latest.type, latest.metaId, latest.videoId))}
        aria-label={`${t('home.continue.label')}: ${latest.name}${meta ? `, ${meta}` : ''}. ${t('continue.longPressHint')}`}
      >
        <span className="hero-continue__thumb">
          <Artwork src={latest.thumbnail ?? latest.background ?? latest.poster} alt="" shape="landscape" />
          <span className="hero-continue__play" aria-hidden="true">
            <Icon name="play" size="1.4rem" />
          </span>
          <ProgressBar value={progressFraction(progress[latest.videoId])} className="hero-continue__progress" />
        </span>
        <span className="hero-continue__text">
          <span className="hero-continue__title">
            <span className="hero-continue__label">{t('home.continue.short')}</span> {latest.name}
          </span>
          {meta ? <span className="hero-continue__meta">{meta}</span> : null}
        </span>
      </button>
      {entries.length > 1 ? (
        <button type="button" className="hero-continue__all" data-nav="" data-nav-id="hero-continue:all" onClick={() => navigate(paths.library('continue'))}>
          {t('home.continue.all', { count: entries.length })}
        </button>
      ) : null}
      {menu}
    </div>
  );
}

/** Full Continue Watching row (used in My List). */
export function ContinueWatchingRow({ editable = false }: { editable?: boolean }) {
  const { t } = useT();
  const progress = libraryStore.use((s) => s.progress);
  const { entries, remove, open, menu } = useContinueMenu('continue');
  if (entries.length === 0) return null;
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
            onLongPress={editable ? undefined : () => open(c)}
            onSelect={() => {
              if (editable) remove(c);
              else navigate(paths.player(c.type, c.metaId, c.videoId));
            }}
          />
        ))}
      </Row>
      {menu}
    </>
  );
}

/** Main categories: the Discover moods the installed catalogs can serve. */
function CategoriesRow() {
  const { t } = useT();
  const addons = useActiveAddons();
  const moods = useMemo(() => availableMoods(addons, ['movie', 'series']), [addons]);
  if (moods.length === 0) return null;
  return (
    <section className="row row--categories" data-nav-row-section="" aria-label={t('home.row.categories')}>
      <header className="row__header">
        <h2 className="row__title">{t('home.row.categories')}</h2>
      </header>
      <div className="row__track category-track" data-nav-row="home-categories" data-nav-scroll="x">
        {moods.map((m) => (
          <button key={m.id} type="button" className="mood-tile mood-tile--compact" data-nav="" data-nav-id={`category:${m.id}`} onClick={() => navigate(paths.discover(undefined, undefined, m.id))}>
            <span className="mood-tile__emoji" aria-hidden="true">
              {m.emoji}
            </span>
            <span className="mood-tile__label">{t(m.label)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}


export function HomeScreen() {
  const tr = useT();
  const advanced = experienceStore.use(selectIsAdvanced);
  const addons = useActiveAddons();
  const plan = useMemo(() => planRows(addons, tr), [addons, tr]);
  const heroRef = plan[0]?.ref ?? null;
  const scope = useRef<HTMLDivElement | null>(null);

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
      <TrailerStage scope={scope} />
      <div className="home" ref={scope}>
        <Hero refForHero={heroRef} />
        <div className="rows">
          {plan.map((p, i) => (
            <CatalogRow key={p.id} plan={p} index={i} />
          ))}
          <CategoriesRow />
        </div>
      </div>
    </Screen>
  );
}
