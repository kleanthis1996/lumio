import { useEffect, useMemo, useRef, useState } from 'react';
import { Screen } from '../../app/AppShell';
import { navigate, paths } from '../../app/router';
import { Button, Chip } from '../../components/buttons/Button';
import { PosterCard } from '../../components/cards/Cards';
import { Row } from '../../components/carousels/Row';
import { EmptyState, ErrorState, Spinner } from '../../components/feedback/Feedback';
import { Icon } from '../../components/icons';
import { genreLabel, typeLabel, useT } from '../../i18n';
import { genreOptions, listCatalogs } from '../../integrations/stremio/catalogs/catalogs';
import { searchableCatalogs, searchCatalogs, type SearchResult } from '../../integrations/stremio/catalogs/search';
import { friendlyMessage, userMessage } from '../../integrations/stremio/client/errors';
import { useActiveAddons } from '../../hooks/useCatalog';
import { useResource } from '../../services/resource';
import { createStore, is } from '../../stores/createStore';
import { experienceStore, selectIsAdvanced } from '../../stores/experience';
import { libraryStore } from '../../stores/library';

const recentStore = createStore<{ recent: string[] }>(
  { recent: [] },
  {
    persist: {
      key: 'recent-searches',
      version: 1,
      pick: (s) => s,
      restore: (raw) => (is.record(raw) && is.array(raw.recent) ? { recent: raw.recent.filter(is.string).slice(0, 8) } : null),
    },
  },
);

function remember(q: string) {
  recentStore.setState((s) => ({ recent: [q, ...s.recent.filter((r) => r.toLowerCase() !== q.toLowerCase())].slice(0, 8) }));
}

export function clearRecentSearches() {
  recentStore.setState({ recent: [] });
}

/** Genres offered as one-press shortcuts so nobody has to type. */
const QUICK_GENRES = ['Comedy', 'Drama', 'Action', 'Animation', 'Documentary', 'Romance', 'Sci-Fi', 'Thriller'];

export function SearchScreen({ initialQuery = '' }: { initialQuery?: string }) {
  const tr = useT();
  const { t, tp } = tr;
  const advanced = experienceStore.use(selectIsAdvanced);
  const addons = useActiveAddons();
  const [text, setText] = useState(initialQuery);
  const [query, setQuery] = useState(initialQuery.trim());
  const recent = recentStore.use((s) => s.recent);
  const libraryList = libraryStore.use((s) => s.list);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const searchable = useMemo(() => searchableCatalogs(addons), [addons]);
  const availableGenres = useMemo(() => {
    const all = new Set(listCatalogs(addons, { browsable: true }).flatMap((r) => genreOptions(r.catalog)));
    return QUICK_GENRES.filter((g) => all.has(g));
  }, [addons]);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 350);
    return () => clearTimeout(timer);
  }, [text]);

  useEffect(() => {
    navigate(paths.search(query || undefined), { replace: true });
  }, [query]);

  const key = query.length >= 2 && searchable.length ? `search:${query.toLowerCase()}|${addons.map((a) => a.manifest.id).join(',')}` : null;
  const result = useResource<SearchResult>(key, (signal) => searchCatalogs(addons, query, { signal }), { staleMs: 60_000 });

  useEffect(() => {
    if (result.status === 'success' && result.data && result.data.groups.length > 0) remember(result.data.query);
  }, [result.status, result.data]);

  const suggestions = useMemo(() => {
    const q = text.trim().toLowerCase();
    const uniq = [...new Set([...recent, ...libraryList.map((i) => i.name)])];
    return q ? uniq.filter((s) => s.toLowerCase().startsWith(q) && s.toLowerCase() !== q).slice(0, 6) : recent.slice(0, 6);
  }, [text, recent, libraryList]);

  const applySuggestion = (s: string) => {
    setText(s);
    setQuery(s);
    inputRef.current?.focus();
  };

  return (
    <Screen title={t('search.title')} className="screen--search">
      <div className="search-bar" data-nav-row="search-bar">
        <Icon name="search" size="2rem" />
        <input
          ref={inputRef}
          className="search-bar__input"
          type="search"
          value={text}
          placeholder={t('search.placeholder')}
          aria-label={t('search.title')}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') setQuery(text.trim());
          }}
          data-nav=""
          data-nav-id="search-input"
          data-nav-autofocus=""
        />
        {text ? (
          <Button icon="close" navId="search-clear" onClick={() => applySuggestion('')}>
            {t('search.clear')}
          </Button>
        ) : null}
      </div>

      {suggestions.length > 0 ? (
        <div className="filter-row">
          <span className="filter-row__label">{text.trim() ? t('search.suggestions') : t('search.recent')}</span>
          <div className="filter-row__chips" data-nav-row="search-suggestions" data-nav-scroll="x">
            {suggestions.map((s) => (
              <Chip key={s} navId={`suggest:${s}`} onClick={() => applySuggestion(s)}>
                {s}
              </Chip>
            ))}
            {!text.trim() ? (
              <Chip navId="suggest:clear" onClick={clearRecentSearches}>
                {t('search.clearRecent')}
              </Chip>
            ) : null}
          </div>
        </div>
      ) : null}

      {searchable.length === 0 ? (
        <EmptyState icon="search" title={t('search.unavailable')} message={advanced ? t('search.unavailableAdvanced') : t('search.unavailableStandard')} />
      ) : query.length < 2 ? (
        <div className="search-start">
          {availableGenres.length ? (
            <div className="filter-row">
              <span className="filter-row__label">{t('search.browseGenre')}</span>
              <div className="filter-row__chips" data-nav-row="search-genres" data-nav-scroll="x">
                {availableGenres.map((g) => (
                  <Chip key={g} navId={`search-genre:${g}`} onClick={() => navigate(paths.discover(undefined, g))}>
                    {genreLabel(g, tr)}
                  </Chip>
                ))}
              </div>
            </div>
          ) : null}
          <EmptyState
            icon="sparkle"
            title={t('search.startTitle')}
            message={t('search.startMessage')}
            action={
              <Button icon="sparkle" navId="search:ai" onClick={() => navigate(paths.ai())}>
                {t('search.tryAi')}
              </Button>
            }
          />
        </div>
      ) : result.isLoading && !result.data ? (
        <div className="state">
          <Spinner label={t('search.searching')} />
          <p className="state__message">{t('search.searchingFor', { query })}</p>
        </div>
      ) : result.status === 'error' ? (
        <ErrorState title={t('search.failed')} message={advanced ? userMessage(result.error) : friendlyMessage(result.error)} onRetry={result.refetch} />
      ) : result.data && result.data.groups.length === 0 ? (
        <EmptyState icon="search" title={t('search.noResults', { query })} message={t('search.noResultsHint')} />
      ) : result.data ? (
        <div className="rows rows--search">
          {advanced && result.data.failures.length ? (
            <p className="notice">
              <Icon name="alert" /> {t('search.partial', { addons: result.data.failures.map((f) => f.addon).join(', ') })}
            </p>
          ) : null}
          {result.data.groups.map((g) => (
            <Row key={g.type} rowId={`search:${g.type}`} title={typeLabel(g.type, tr)} subtitle={tp('search.resultCount', g.items.length)} status="success">
              {g.items.map((m) => (
                <PosterCard key={m.id} meta={m} navId={`search:${g.type}:${m.id}`} onSelect={() => navigate(paths.details(m.type, m.id))} />
              ))}
            </Row>
          ))}
        </div>
      ) : null}
    </Screen>
  );
}
