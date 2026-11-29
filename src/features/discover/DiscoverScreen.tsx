import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Screen } from '../../app/AppShell';
import { navigate, paths } from '../../app/router';
import { Button, Chip } from '../../components/buttons/Button';
import { PosterCard } from '../../components/cards/Cards';
import { EmptyState, ErrorState, SkeletonGrid, Spinner } from '../../components/feedback/Feedback';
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

function ChipRow({ rowId, label, children }: { rowId: string; label: string; children: ReactNode }) {
  return (
    <div className="filter-row">
      <span className="filter-row__label">{label}</span>
      <div className="filter-row__chips" data-nav-row={rowId} data-nav-scroll="x">
        {children}
      </div>
    </div>
  );
}

export function DiscoverScreen({ fixedType, title, initialType, initialGenre, header }: { fixedType?: string; title: string; initialType?: string; initialGenre?: string; header?: ReactNode }) {
  const tr = useT();
  const { t } = tr;
  const advanced = experienceStore.use(selectIsAdvanced);
  const addons = useActiveAddons();
  const types = useMemo(() => catalogTypes(addons), [addons]);
  const [type, setType] = useState<string>(fixedType ?? initialType ?? types[0] ?? 'movie');
  useEffect(() => {
    if (!fixedType && !types.includes(type) && types[0]) setType(types[0]);
  }, [types, type, fixedType]);

  const catalogs = useMemo(() => listCatalogs(addons, { type, browsable: true }), [addons, type]);
  const [catalogKey, setCatalogKey] = useState<string | null>(null);
  const ref = catalogs.find((c) => c.key === catalogKey) ?? catalogs[0] ?? null;
  const genres = ref ? genreOptions(ref.catalog) : [];
  const genreRequired = !!ref?.catalog.extra.find((e) => e.name === 'genre')?.isRequired;
  const [genre, setGenre] = useState<string | undefined>(initialGenre);
  const firstRun = useRef(true);
  const effectiveGenre = genre && genres.includes(genre) ? genre : genreRequired ? genres[0] : undefined;
  const [sort, setSort] = useState<SortKey>('default');
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    setGenre(undefined);
    setFilter('');
    setQuery('');
  }, [type, catalogKey]);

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

  // Debounce server-side search input.
  useEffect(() => {
    if (!canServerSearch) return;
    const t = setTimeout(() => setQuery(filter.trim()), 450);
    return () => clearTimeout(t);
  }, [filter, canServerSearch]);

  const data = paged.data;
  const onCardFocus = (index: number) => {
    if (data && !data.done && !data.loadingMore && index >= items.length - 8) void paged.loadMore();
  };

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
      <div className="filters">
        {!fixedType && types.length > 1 ? (
          <ChipRow rowId="discover-types" label={t('discover.type')}>
            {types.map((ty) => (
              <Chip key={ty} selected={ty === type} navId={`type:${ty}`} onClick={() => setType(ty)}>
                {typeLabel(ty, tr)}
              </Chip>
            ))}
          </ChipRow>
        ) : null}
        {catalogs.length > 1 ? (
          <ChipRow rowId="discover-catalogs" label={t('discover.catalog')}>
            {catalogs.map((c) => (
              <Chip key={c.key} selected={c.key === ref?.key} navId={`catalog:${c.key}`} onClick={() => setCatalogKey(c.key)}>
                {catalogTitle(c, tr)}
                {advanced && addons.length > 1 ? <span className="chip__hint"> · {c.addon.manifest.name}</span> : null}
              </Chip>
            ))}
          </ChipRow>
        ) : null}
        {genres.length > 0 ? (
          <ChipRow rowId="discover-genres" label={t('discover.genre')}>
            {!genreRequired ? (
              <Chip selected={!effectiveGenre} navId="genre:all" onClick={() => setGenre(undefined)}>
                {t('common.all')}
              </Chip>
            ) : null}
            {genres.map((g) => (
              <Chip key={g} selected={g === effectiveGenre} navId={`genre:${g}`} onClick={() => setGenre(g)}>
                {genreLabel(g, tr)}
              </Chip>
            ))}
          </ChipRow>
        ) : null}
        <ChipRow rowId="discover-sort" label={t('discover.sort')}>
          {SORTS.map((so) => (
            <Chip key={so.key} selected={so.key === sort} navId={`sort:${so.key}`} onClick={() => setSort(so.key)}>
              {t(so.label)}
            </Chip>
          ))}
          <label className="inline-search">
            <span className="sr-only">{t('discover.filterLabel')}</span>
            <input
              type="search"
              value={filter}
              placeholder={canServerSearch ? t('discover.searchPlaceholder', { type: typeLabel(type, tr) }) : t('discover.filterPlaceholder')}
              onChange={(e) => setFilter(e.target.value)}
              data-nav=""
              data-nav-id="discover-filter"
            />
          </label>
        </ChipRow>
        {sort !== 'default' ? <p className="filters__note">{t('discover.sortNote')}</p> : null}
      </div>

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
