import { useEffect, useMemo, useRef, useState } from 'react';
import { Screen } from '../../app/AppShell';
import { navigate, paths } from '../../app/router';
import { Chip } from '../../components/buttons/Button';
import { Artwork, PosterCard } from '../../components/cards/Cards';
import { Row } from '../../components/carousels/Row';
import { EmptyState, ErrorState, Spinner } from '../../components/feedback/Feedback';
import { Icon, type IconName } from '../../components/icons';
import { genreLabel, typeLabel, useT, type MessageKey } from '../../i18n';
import { genreOptions, listCatalogs } from '../../integrations/stremio/catalogs/catalogs';
import { searchableCatalogs, searchCatalogs, type SearchResult } from '../../integrations/stremio/catalogs/search';
import { friendlyMessage, userMessage } from '../../integrations/stremio/client/errors';
import { useActiveAddons, useCatalogRow } from '../../hooks/useCatalog';
import type { MetaPreview } from '../../integrations/stremio/types';
import { listen, voiceAvailable } from '../../services/voice/voice';
import { toast } from '../../stores/ui';
import { planRows } from '../home/homePlan';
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

/** One-press shortcuts under the search bar (a genre is offered only if the catalogs have it). */
const QUICK: { id: string; icon: IconName; genre?: string; label?: MessageKey }[] = [
  { id: 'popular', icon: 'flame', label: 'search.popularNow' },
  { id: 'adventure', icon: 'star', genre: 'Adventure' },
  { id: 'romance', icon: 'heart', genre: 'Romance' },
  { id: 'drama', icon: 'clapper', genre: 'Drama' },
  { id: 'action', icon: 'bolt', genre: 'Action' },
  { id: 'series', icon: 'tv', label: 'nav.series' },
];

/** A wide picture card for "Recommended for you": backdrop with the title's logo (or name). */
function WideCard({ meta, navId }: { meta: MetaPreview; navId: string }) {
  const { t } = useT();
  return (
    <button type="button" className="card card--landscape wide-card" data-nav="" data-nav-id={navId} aria-label={`${meta.name}, ${t('card.open')}`} onClick={() => navigate(paths.details(meta.type, meta.id))}>
      <span className="card__media">
        <Artwork src={meta.background ?? meta.poster} alt="" shape="landscape" />
        <span className="wide-card__shade" />
        {meta.logo ? <img className="wide-card__logo" src={meta.logo} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" /> : <span className="wide-card__name">{meta.name}</span>}
      </span>
    </button>
  );
}

/** Popular films and series, mixed, as wide pictures. */
function Recommended() {
  const tr = useT();
  const addons = useActiveAddons();
  const plan = useMemo(() => planRows(addons, tr), [addons, tr]);
  const a = useCatalogRow(plan[0]?.ref ?? null);
  const b = useCatalogRow(plan[1]?.ref ?? null);
  const items = useMemo(() => {
    const x = (a.data ?? []).filter((m) => m.background);
    const y = (b.data ?? []).filter((m) => m.background);
    const out: MetaPreview[] = [];
    for (let i = 0; i < Math.max(x.length, y.length) && out.length < 14; i++) {
      if (x[i]) out.push(x[i]);
      if (y[i]) out.push(y[i]);
    }
    return out;
  }, [a.data, b.data]);
  if (!plan.length) return null;
  const status = items.length ? 'success' : a.status === 'error' && (b.status === 'error' || !plan[1]) ? 'error' : a.isLoading || b.isLoading ? 'loading' : 'empty';
  return (
    <Row
      rowId="search-for-you"
      title={tr.t('search.forYou')}
      shape="landscape"
      status={status}
      onRetry={() => (a.refetch(), b.refetch())}
      trailing={
        <button type="button" className="row__more" data-nav="" data-nav-id="search:more" onClick={() => navigate(paths.discover())}>
          {tr.t('search.seeMore')} <Icon name="forward" size="1.2em" />
        </button>
      }
    >
      {items.map((m) => (
        <WideCard key={m.id} meta={m} navId={`for-you:${m.id}`} />
      ))}
    </Row>
  );
}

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
  const quick = useMemo(() => {
    const all = new Set(listCatalogs(addons, { browsable: true }).flatMap((r) => genreOptions(r.catalog)));
    return QUICK.filter((q) => !q.genre || all.has(q.genre)).slice(0, 6);
  }, [addons]);
  // Voice: only offered where the TV can actually listen.
  const [listening, setListening] = useState(false);
  const stopVoice = useRef<(() => void) | null>(null);
  useEffect(() => () => stopVoice.current?.(), []);
  const speak = () => {
    if (listening) {
      stopVoice.current?.();
      return;
    }
    setListening(true);
    stopVoice.current = listen(tr.locale, {
      onPartial: (said) => setText(said),
      onFinal: (said) => {
        setText(said);
        setQuery(said.trim());
      },
      onError: () => {
        setListening(false);
        toast(t('search.voiceFailed'));
      },
      onEnd: () => {
        setListening(false);
        stopVoice.current = null;
      },
    });
  };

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
    <Screen className="screen--search">
      <header className="search-hero">
        <h1 className="search-hero__title">{t('search.title')}</h1>
        <p className="search-hero__lead">{t('search.lead')}</p>
      </header>
      <div className={`search-bar search-bar--big ${listening ? 'is-listening' : ''}`} data-nav-row="search-bar">
        <Icon name="search" size="2.4rem" />
        <input
          ref={inputRef}
          className="search-bar__input"
          type="search"
          value={text}
          placeholder={listening ? t('search.listening') : t('search.placeholder')}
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
          <button type="button" className="search-bar__icon" data-nav="" data-nav-id="search-clear" aria-label={t('search.clear')} data-caption={t('search.clear')} onClick={() => applySuggestion('')}>
            <Icon name="close" size="2rem" />
          </button>
        ) : null}
        {voiceAvailable() ? (
          <button type="button" className={`search-bar__icon ${listening ? 'is-on' : ''}`} data-nav="" data-nav-id="search-voice" aria-label={t('search.voice')} aria-pressed={listening} data-caption={t('search.voice')} onClick={speak}>
            <Icon name="mic" size="2.2rem" />
          </button>
        ) : null}
      </div>

      {quick.length && query.length < 2 ? (
        <div className="quick-chips" data-nav-row="search-quick" data-nav-scroll="x">
          {quick.map((q) => (
            <button
              key={q.id}
              type="button"
              className="quick-chip"
              data-nav=""
              data-nav-id={`search-quick:${q.id}`}
              onClick={() => navigate(q.id === 'series' ? paths.series() : q.genre ? paths.discover(undefined, q.genre) : paths.discover())}
            >
              <Icon name={q.icon} size="1.6rem" />
              <span>{q.label ? t(q.label) : genreLabel(q.genre!, tr)}</span>
            </button>
          ))}
        </div>
      ) : null}

      {suggestions.length > 0 ? (
        <div className="filter-row search-recent">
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
        <div className="rows rows--search">
          <Recommended />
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
