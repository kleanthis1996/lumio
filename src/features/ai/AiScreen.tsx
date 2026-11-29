import { useEffect, useMemo, useRef, useState } from 'react';
import { Screen } from '../../app/AppShell';
import { navigate, paths } from '../../app/router';
import { Button, Chip } from '../../components/buttons/Button';
import { PosterCard } from '../../components/cards/Cards';
import { EmptyState, ErrorState } from '../../components/feedback/Feedback';
import { listen, voiceAvailable, type VoiceError } from '../../services/voice/voice';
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

type VoicePhase = 'idle' | 'listening' | 'processing' | 'error';

/**
 * LUMIO AI, voice first. "Speak" listens (system recogniser), the screen edge lights up while
 * listening and working, and the answer is real titles from the user's own catalogs with the
 * reasons they match. Typing and one-press prompts are always available. Everything is worked
 * out on this device; no title is ever invented.
 */
export function AiScreen({ initialQuery }: { initialQuery?: string }) {
  const tr = useT();
  const { t } = tr;
  const addons = useActiveAddons();
  const [text, setText] = useState(initialQuery ?? '');
  const [query, setQuery] = useState(initialQuery ?? '');
  const [typing, setTyping] = useState(false);
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [heard, setHeard] = useState('');
  const [voiceError, setVoiceError] = useState<VoiceError | null>(null);
  const [canSpeak] = useState(voiceAvailable);
  const cancel = useRef<(() => void) | null>(null);

  useEffect(() => {
    navigate(paths.ai(query || undefined), { replace: true });
  }, [query]);
  useEffect(() => () => cancel.current?.(), []);

  const key = query.trim() && addons.length ? `ai:${tr.locale}:${query.trim().toLowerCase()}|${addons.map((a) => a.manifest.id).join(',')}` : null;
  const result = useResource<AiResult>(key, (signal) => aiProvider.recommend(query, { addons, locale: tr.locale }, signal), { staleMs: 5 * 60_000 });
  const signals = useMemo(() => [...new Set(result.data?.intent.signals ?? [])], [result.data]);

  const ask = (q: string) => {
    setText(q);
    setQuery(q);
  };

  const speak = () => {
    cancel.current?.();
    setVoiceError(null);
    setHeard('');
    setPhase('listening');
    let got = false;
    cancel.current = listen(tr.locale, {
      onListening: () => setPhase('listening'),
      onProcessing: () => setPhase('processing'),
      onPartial: (p) => setHeard(p),
      onFinal: (f) => {
        got = true;
        setHeard(f);
        setPhase('idle');
        ask(f);
      },
      onError: (e) => {
        got = true;
        setVoiceError(e);
        setPhase('error');
      },
      onEnd: () => {
        cancel.current = null;
        if (!got) {
          setVoiceError('no-match');
          setPhase('error');
        }
      },
    });
  };
  const stopListening = () => {
    cancel.current?.();
    cancel.current = null;
    setPhase('idle');
  };

  const searching = !!query.trim() && addons.length > 0 && result.isLoading && !result.data;
  const items = result.data?.items ?? [];
  const state: 'idle' | 'listening' | 'processing' | 'responding' | 'error' =
    phase === 'listening' ? 'listening' : phase === 'processing' || searching ? 'processing' : phase === 'error' || (result.data && items.length === 0) || result.status === 'error' ? 'error' : result.data ? 'responding' : 'idle';

  const headline =
    state === 'listening'
      ? t('ai.voice.listening')
      : state === 'processing'
        ? t('ai.thinking')
        : state === 'responding'
          ? t('ai.voice.found', { count: items.length })
          : state === 'error'
            ? voiceError
              ? t(`ai.voice.error.${voiceError}` as MessageKey)
              : result.status === 'error'
                ? t('ai.failed')
                : t('ai.nothing')
            : t('ai.voice.ask');
  const sub = state === 'listening' || state === 'processing' ? heard || (query && state === 'processing' ? t('ai.voice.quoted', { query }) : '') : state === 'responding' || (state === 'error' && !voiceError) ? t('ai.voice.quoted', { query }) : canSpeak ? t('ai.voice.hint') : t('ai.voice.unavailable');

  return (
    <Screen title={t('ai.title')} className={`screen--ai ai-state--${state}`}>
      <div className="ai-edge" aria-hidden="true">
        <div className="ai-edge__spin" />
        <div className="ai-edge__cover" />
      </div>
      <section className="ai-stage" aria-live="polite">
        <div className="ai-orb" aria-hidden="true" />
        <h2 className="ai-stage__headline">{headline}</h2>
        {sub ? <p className="ai-stage__heard">{sub}</p> : null}
        <div className="ai-stage__actions" data-nav-row="ai-voice">
          {state === 'listening' ? (
            <Button variant="primary" size="lg" icon="close" navId="ai:stop" autoFocus onClick={stopListening}>
              {t('ai.voice.stop')}
            </Button>
          ) : (
            <Button variant="primary" size="lg" icon="mic" navId="ai:speak" autoFocus={!initialQuery} disabled={!canSpeak} onClick={speak}>
              {state === 'error' && voiceError ? t('ai.voice.again') : t('ai.voice.speak')}
            </Button>
          )}
          <Button size="lg" icon="keyboard" navId="ai:type" pressed={typing} onClick={() => setTyping((v) => !v)}>
            {t('ai.voice.type')}
          </Button>
        </div>
      </section>

      {typing || !canSpeak ? (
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
      ) : null}

      {!query.trim() ? null : addons.length === 0 ? (
        <EmptyState icon="sparkle" title={t('home.empty.title')} message={t('home.empty.standard')} />
      ) : result.status === 'error' && !result.data ? (
        <ErrorState title={t('ai.failed')} message={t('error.friendly.generic')} onRetry={result.refetch} />
      ) : result.data ? (
        <section className="ai-result">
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
          {items.length === 0 ? (
            <p className="state__message">{t('ai.nothingHint')}</p>
          ) : (
            <div className="row__track ai-result__row" data-nav-row="ai-results" data-nav-scroll="x">
              {items.map((m) => (
                <PosterCard key={m.id} meta={m} navId={`ai-result:${m.id}`} onSelect={() => navigate(paths.details(m.type, m.id))} />
              ))}
            </div>
          )}
        </section>
      ) : null}

      <section className="ai-prompts">
        <h3 className="ai-prompts__title">{t('ai.voice.orChoose')}</h3>
        <div className="filter-row__chips filter-row__chips--wrap" data-nav-row="ai-prompts">
          {PROMPTS.map((p) => (
            <Chip key={p} navId={`ai:${p}`} selected={query === t(p)} onClick={() => ask(t(p))}>
              {t(p)}
            </Chip>
          ))}
        </div>
      </section>
      <p className="footnote ai-footnote">{t('ai.privacyVoice')}</p>
    </Screen>
  );
}
