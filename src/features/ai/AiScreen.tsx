import { useEffect, useMemo, useState } from 'react';
import { Screen } from '../../app/AppShell';
import { navigate, paths } from '../../app/router';
import { Button, Chip } from '../../components/buttons/Button';
import { PosterCard } from '../../components/cards/Cards';
import { EmptyState, ErrorState, Spinner } from '../../components/feedback/Feedback';
import { Icon } from '../../components/icons';
import { genreLabel, useT, type MessageKey } from '../../i18n';
import { useActiveAddons } from '../../hooks/useCatalog';
import { useResource } from '../../services/resource';
import { aiProvider, type AiResult } from '../../services/ai/provider';
import type { IntentSignal } from '../../services/ai/intent';

/** One-press prompts: older users never need to type. Each prompt is a phrase the parser understands in both languages. */
const PROMPTS: MessageKey[] = ['ai.prompt.funny', 'ai.prompt.family', 'ai.prompt.thrilling', 'ai.prompt.new', 'ai.prompt.short', 'ai.prompt.binge', 'ai.prompt.space', 'ai.prompt.rated', 'ai.prompt.romantic', 'ai.prompt.documentary'];

function signalLabel(signal: IntentSignal, tr: ReturnType<typeof useT>): string {
  if (signal.startsWith('genre:')) return genreLabel(signal.slice(6), tr);
  const map: Record<string, MessageKey> = { movie: 'nav.movies', series: 'nav.series', new: 'ai.signal.new', short: 'ai.signal.short', rated: 'ai.signal.rated', family: 'ai.signal.family' };
  return tr.t(map[signal] ?? 'ai.signal.other');
}

export function AiScreen({ initialQuery }: { initialQuery?: string }) {
  const tr = useT();
  const { t } = tr;
  const addons = useActiveAddons();
  const [text, setText] = useState(initialQuery ?? '');
  const [query, setQuery] = useState(initialQuery ?? '');

  useEffect(() => {
    navigate(paths.ai(query || undefined), { replace: true });
  }, [query]);

  const key = query.trim() && addons.length ? `ai:${tr.locale}:${query.trim().toLowerCase()}|${addons.map((a) => a.manifest.id).join(',')}` : null;
  const result = useResource<AiResult>(key, (signal) => aiProvider.recommend(query, { addons, locale: tr.locale }, signal), { staleMs: 5 * 60_000 });
  const signals = useMemo(() => [...new Set(result.data?.intent.signals ?? [])], [result.data]);

  const ask = (q: string) => {
    setText(q);
    setQuery(q);
  };

  return (
    <Screen title={t('ai.title')} className="screen--ai">
      <p className="screen__lead">{t('ai.lead')}</p>
      <div className="filter-row filter-row--wrap">
        <div className="filter-row__chips filter-row__chips--wrap" data-nav-row="ai-prompts">
          {PROMPTS.map((p) => (
            <Chip key={p} navId={`ai:${p}`} selected={query === t(p)} onClick={() => ask(t(p))}>
              {t(p)}
            </Chip>
          ))}
        </div>
      </div>
      <form
        className="search-bar"
        data-nav-row="ai-input"
        onSubmit={(e) => {
          e.preventDefault();
          ask(text.trim());
        }}
      >
        <Icon name="sparkle" size="2rem" />
        <input className="search-bar__input" type="text" value={text} placeholder={t('ai.placeholder')} aria-label={t('ai.placeholder')} onChange={(e) => setText(e.target.value)} data-nav="" data-nav-id="ai:input" />
        <Button type="submit" variant="primary" icon="forward" navId="ai:ask" disabled={!text.trim()}>
          {t('ai.ask')}
        </Button>
      </form>
      <p className="footnote footnote--tight">{t('ai.privacy')}</p>

      {!query.trim() ? null : addons.length === 0 ? (
        <EmptyState icon="sparkle" title={t('home.empty.title')} message={t('home.empty.standard')} />
      ) : result.isLoading && !result.data ? (
        <div className="state">
          <Spinner label={t('ai.thinking')} />
          <p className="state__message">{t('ai.thinking')}</p>
        </div>
      ) : result.status === 'error' ? (
        <ErrorState title={t('ai.failed')} message={t('error.friendly.generic')} onRetry={result.refetch} />
      ) : result.data ? (
        <section className="ai-result" aria-live="polite">
          <div className="ai-result__why">
            {result.data.mode === 'search' ? (
              <span>{t('ai.searchedFor', { query: result.data.intent.leftover || query })}</span>
            ) : (
              <>
                <span>{t('ai.understood')}</span>
                {signals.map((s) => (
                  <span key={s} className="tag">
                    {signalLabel(s, tr)}
                  </span>
                ))}
              </>
            )}
          </div>
          {result.data.relaxed.length ? <p className="notice">{t('ai.relaxed')}</p> : null}
          {result.data.items.length === 0 ? (
            <EmptyState icon="search" title={t('ai.nothing')} message={t('ai.nothingHint')} />
          ) : (
            <div className="poster-grid">
              {result.data.items.map((m) => (
                <PosterCard key={m.id} meta={m} navId={`ai-result:${m.id}`} onSelect={() => navigate(paths.details(m.type, m.id))} />
              ))}
            </div>
          )}
        </section>
      ) : null}
    </Screen>
  );
}
