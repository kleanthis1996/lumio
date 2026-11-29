import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Screen } from '../../app/AppShell';
import { navigate, paths } from '../../app/router';
import { Button, Chip } from '../../components/buttons/Button';
import { PosterCard } from '../../components/cards/Cards';
import { EmptyState, ErrorState, SkeletonGrid, Spinner } from '../../components/feedback/Feedback';
import { Modal } from '../../components/overlays/Modal';
import { hiddenFilterCount, QUICK_COUNT, quickGenres } from './filters';
import { catalogTypes, genreOptions, isBrowsable, listCatalogs, supportsExtra } from '../../integrations/stremio/catalogs/catalogs';
import { userMessage } from '../../integrations/stremio/client/errors';
import type { MetaPreview } from '../../integrations/stremio/types';
import { useActiveAddons, usePagedCatalog } from '../../hooks/useCatalog';
import { libraryStore } from '../../stores/library';
import { genreLabel, typeLabel, useT, type MessageKey } from '../../i18n';
import { catalogTitle } from '../../i18n/content';
import { experienceStore, selectIsAdvanced } from '../../stores/experience';
import { friendlyMessage } from '../../integrations/stremio/client/errors';


type SortKey = 'default' | 'title' | 'newest' | 'rating';
const SORTS: { key: SortKey; label: MessageKey }[] = [
  { key: 'default', label: 'discover.sort.default' },
  { key: 'newest', label: 'discover.sort.newest' },
  { key: 'rating', label: 'discover.sort.rating' },
  { key: 'title', label: 'discover.sort.title' },
];

function sortItems(items: MetaPreview[], sort: SortKey) {
  if (sort === 'default') return items;
  const copy = [...items];
  if (sort === 'title') copy.sort((a, b) => a.name.localeCompare(b.name));
  if (sort === 'newest') copy.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
  if (sort === 'rating') copy.sort((a, b) => (b.imdbRating ?? 0) - (a.imdbRating ?? 0));
  return copy;
}

function ChipGroup({ rowId, label, children }: { rowId: string; label: string; children: ReactNode }) {
  return (
    <div className="filter-group">
      <span className="filter-group__label">{label}</span>
      <div className="filter-group__chips" data-nav-row={rowId}>
        {children}
      </div>
    </div>
  );
}

interface Filters {
  type: string;
  catalogKey: string | null;
  genre?: string;
  sort: SortKey;
  text: string;
}

/**
 * Movies / Series: posters fill the screen. One compact line holds the genre choice and a
 * "Filters" button; collection, sort, type and text filtering open in a side panel and apply
 * only with "Show results" (Reset restores the defaults; Back closes without changes).
 */
export function DiscoverScreen({ fixedType, title, initialType, initialGenre, header }: { fixedType?: string; title: string; initialType?: string; initialGenre?: string; header?: ReactNode }) {
  const tr = useT();
  const { t } = tr;
  const advanced = experienceStore.use(selectIsAdvanced);
  const addons = useActiveAddons();
  const types = useMemo(() => catalogTypes(addons), [addons]);
  const defaultType = fixedType ?? initialType ?? types[0] ?? 'movie';
  const [filters, setFilters] = useState<Filters>({ type: defaultType, catalogKey: null, genre: initialGenre, sort: 'default', text: '' });
  const [panelOpen, setPanelOpen] = useState(false);
  const { type, catalogKey, genre, sort } = filters;
  useEffect(() => {
    if (!fixedType && !types.includes(type) && types[0]) setFilters((f) => ({ ...f, type: types[0] }));
  }, [types, type, fixedType]);

  const catalogs = useMemo(() => listCatalogs(addons, { type, browsable: true }), [addons, type]);
  const ref = catalogs.find((c) => c.key === catalogKey) ?? catalogs[0] ?? null;
  const genres = ref ? genreOptions(ref.catalog) : [];
  const genreRequired = !!ref?.catalog.extra.find((e) => e.name === 'genre')?.isRequired;
  const effectiveGenre = genre && genres.includes(genre) ? genre : genreRequired ? genres[0] : undefined;
  const filter = filters.text;
  const [query, setQuery] = useState('');

  const canServerSearch = !!ref && supportsExtra(ref.catalog, 'search');
  const paged = usePagedCatalog(ref && isBrowsable(ref.catalog) ? ref : null, { genre: effectiveGenre, search: canServerSearch && query ? query : undefined });
  const saved = libraryStore.use((s) => s.list);
  const savedIds = useMemo(() => new Set(saved.map((i) => i.id)), [saved]);

  const items = useMemo(() => {
    let list = paged.data?.items ?? [];
    if (!canServerSearch && filter.trim()) {
      const q = filter.trim().toLowerCase();
      list = list.filter((m) => m.name.toLowerCase().includes(q));
    }
    return sortItems(list, sort);
  }, [paged.data, filter, canServerSearch, sort]);

  useEffect(() => {
    setQuery(canServerSearch ? filter.trim() : '');
  }, [filter, canServerSearch]);

  const data = paged.data;
  const onCardFocus = (index: number) => {
    if (data && !data.done && !data.loadingMore && index >= items.length - 8) void paged.loadMore();
  };
  const hidden = hiddenFilterCount(filters, catalogs[0]?.key ?? null, !fixedType && type !== defaultType);
  const quick = quickGenres(genres, effectiveGenre);

  if (addons.length === 0) {
    return (
      <Screen title={title}>
        <EmptyState
          icon="addons"
          title={t('home.empty.title')}
          message={advanced ? t('home.empty.advanced') : t('home.empty.standard')}
          action={
            advanced ? (
              <Button variant="primary" autoFocus icon="addons" onClick={() => navigate(paths.addons())}>
                {t('addons.manage')}
              </Button>
            ) : undefined
          }
        />
      </Screen>
    );
  }

  return (
    <Screen title={title} className="screen--discover">
      {header}
      <div className="quick-filters" data-nav-row="quick-filters" data-nav-scroll="x">
        {genres.length > 0 && !genreRequired ? (
          <Chip selected={!effectiveGenre} navId="genre:all" onClick={() => setFilters((f) => ({ ...f, genre: undefined }))}>
            {t('discover.allGenres')}
          </Chip>
        ) : null}
        {quick.map((g) => (
          <Chip key={g} selected={g === effectiveGenre} navId={`genre:${g}`} onClick={() => setFilters((f) => ({ ...f, genre: g }))}>
            {genreLabel(g, tr)}
          </Chip>
        ))}
        <Button icon="filter" navId="filters:open" pressed={hidden > 0} onClick={() => setPanelOpen(true)}>
          {hidden > 0 ? t('discover.filtersCount', { count: hidden }) : t('discover.filters')}
        </Button>
      </div>
      {panelOpen ? (
        <FilterPanel
          initial={filters}
          fixedType={fixedType}
          types={types}
          addonsCount={addons.length}
          advanced={advanced}
          onApply={(f) => {
            setFilters(f);
            setPanelOpen(false);
          }}
          onClose={() => setPanelOpen(false)}
          defaults={{ type: defaultType, catalogKey: null, genre: undefined, sort: 'default', text: '' }}
        />
      ) : null}

      {!ref ? (
        <EmptyState icon="discover" title={t('discover.noCatalogs', { type: typeLabel(type, tr) })} message={t('discover.noCatalogsHint')} />
      ) : paged.status === 'error' && !data ? (
        <ErrorState title={t('discover.loadFailed')} message={advanced ? userMessage(paged.error) : friendlyMessage(paged.error)} onRetry={paged.refetch} />
      ) : !data ? (
        <SkeletonGrid />
      ) : items.length === 0 ? (
        <EmptyState icon="search" title={t('discover.nothing')} message={filter ? t('discover.noMatch') : t('discover.emptyCatalog')} />
      ) : (
        <>
          <div className="poster-grid" role="list">
            {items.map((m, i) => (
              <div role="listitem" key={m.id} onFocus={() => onCardFocus(i)}>
                <PosterCard meta={m} navId={`grid:${m.id}`} saved={savedIds.has(m.id)} onSelect={() => navigate(paths.details(m.type, m.id))} />
              </div>
            ))}
          </div>
          <div className="grid-footer">
            {data.loadingMore ? <Spinner label={t('discover.loadingMore')} /> : null}
            {!data.done && !data.loadingMore ? (
              <Button icon="chevronDown" navId="grid:more" onClick={() => void paged.loadMore()}>
                {t('discover.loadMore')}
              </Button>
            ) : null}
            {data.done ? <span className="grid-footer__end">{t('discover.end')}</span> : null}
            {data.error ? <span className="grid-footer__error">{advanced ? userMessage(data.error) : friendlyMessage(data.error)}</span> : null}
          </div>
        </>
      )}
    </Screen>
  );
}

function FilterPanel({
  initial,
  defaults,
  fixedType,
  types,
  addonsCount,
  advanced,
  onApply,
  onClose,
}: {
  initial: Filters;
  defaults: Filters;
  fixedType?: string;
  types: string[];
  addonsCount: number;
  advanced: boolean;
  onApply: (f: Filters) => void;
  onClose: () => void;
}) {
  const tr = useT();
  const { t } = tr;
  const addons = useActiveAddons();
  const [draft, setDraft] = useState<Filters>(initial);
  const catalogs = useMemo(() => listCatalogs(addons, { type: draft.type, browsable: true }), [addons, draft.type]);
  const ref = catalogs.find((c) => c.key === draft.catalogKey) ?? catalogs[0] ?? null;
  const genres = ref ? genreOptions(ref.catalog) : [];
  const set = (changes: Partial<Filters>) => setDraft((d) => ({ ...d, ...changes }));
  return (
    <Modal title={t('discover.filters')} side onClose={onClose}>
      {!fixedType && types.length > 1 ? (
        <ChipGroup rowId="panel-types" label={t('discover.type')}>
          {types.map((ty) => (
            <Chip key={ty} selected={ty === draft.type} navId={`panel-type:${ty}`} onClick={() => set({ type: ty, catalogKey: null, genre: undefined })}>
              {typeLabel(ty, tr)}
            </Chip>
          ))}
        </ChipGroup>
      ) : null}
      {catalogs.length > 1 ? (
        <ChipGroup rowId="panel-catalogs" label={t('discover.catalog')}>
          {catalogs.map((c) => (
            <Chip key={c.key} selected={c.key === ref?.key} navId={`catalog:${c.key}`} onClick={() => set({ catalogKey: c.key, genre: undefined })}>
              {catalogTitle(c, tr)}
              {advanced && addonsCount > 1 ? <span className="chip__hint"> · {c.addon.manifest.name}</span> : null}
            </Chip>
          ))}
        </ChipGroup>
      ) : null}
      {genres.length > QUICK_COUNT ? (
        <ChipGroup rowId="panel-genres" label={t('discover.genre')}>
          {genres.map((g) => (
            <Chip key={g} selected={g === draft.genre} navId={`panel-genre:${g}`} onClick={() => set({ genre: draft.genre === g ? undefined : g })}>
              {genreLabel(g, tr)}
            </Chip>
          ))}
        </ChipGroup>
      ) : null}
      <ChipGroup rowId="panel-sort" label={t('discover.sort')}>
        {SORTS.map((so) => (
          <Chip key={so.key} selected={so.key === draft.sort} navId={`sort:${so.key}`} onClick={() => set({ sort: so.key })}>
            {t(so.label)}
          </Chip>
        ))}
      </ChipGroup>
      <label className="filter-group">
        <span className="filter-group__label">{t('discover.filterLabel')}</span>
        <input className="field__input" type="search" value={draft.text} placeholder={t('discover.filterPlaceholder')} onChange={(e) => set({ text: e.target.value })} data-nav="" data-nav-id="discover-filter" />
      </label>
      {draft.sort !== 'default' ? <p className="filters__note">{t('discover.sortNote')}</p> : null}
      <div className="modal__actions modal__actions--end" data-nav-row="panel-actions">
        <Button variant="primary" icon="check" navId="filters:apply" onClick={() => onApply(draft)}>
          {t('discover.showResults')}
        </Button>
        <Button navId="filters:reset" onClick={() => setDraft(defaults)}>
          {t('discover.reset')}
        </Button>
      </div>
    </Modal>
  );
}
