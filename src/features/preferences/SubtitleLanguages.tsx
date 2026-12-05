import { useMemo, useState } from 'react';
import { Button } from '../../components/buttons/Button';
import { useT } from '../../i18n';
import { languageName, SUPPORTED_LANGUAGES } from '../../i18n/languages';
import { addLanguage, MAX_SUBTITLE_LANGUAGES, moveLanguage, removeLanguage, SUGGESTED_LANGUAGES } from '../../playback/subtitles/preferences';

/**
 * Ordered subtitle languages, made for a TV remote: the chosen languages as a short numbered list
 * (move up, move down, remove), and "Add a language", which opens a search box with suggestions
 * instead of a long list. Used in setup and in Settings → Language.
 */
export function SubtitleLanguages({ value, onChange, navPrefix }: { value: string[]; onChange: (next: string[]) => void; navPrefix: string }) {
  const { t, locale } = useT();
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const name = (code: string) => languageName(code, locale) ?? code;

  const results = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    const pool = q
      ? SUPPORTED_LANGUAGES.filter((c) => [languageName(c, 'en'), languageName(c, 'el'), c].some((n) => n?.toLocaleLowerCase().includes(q)))
      : [...SUGGESTED_LANGUAGES, ...SUPPORTED_LANGUAGES.filter((c) => !(SUGGESTED_LANGUAGES as readonly string[]).includes(c))];
    return pool.filter((c) => !value.includes(c)).slice(0, 12);
  }, [query, value]);

  const full = value.length >= MAX_SUBTITLE_LANGUAGES;

  return (
    <div className="sub-langs">
      {value.length ? (
        <ol className="sub-langs__list" aria-label={t('subLangs.chosen')}>
          {value.map((code, i) => (
            <li className="sub-langs__item" key={code} data-nav-row={`${navPrefix}-lang-${code}`}>
              <span className="sub-langs__rank">{i + 1}</span>
              <span className="sub-langs__name">{name(code)}</span>
              <Button iconOnly icon="up" label={t('subLangs.moveUp', { name: name(code) })} navId={`${navPrefix}:up:${code}`} disabled={i === 0} onClick={() => onChange(moveLanguage(value, code, -1))} />
              <Button iconOnly icon="chevronDown" label={t('subLangs.moveDown', { name: name(code) })} navId={`${navPrefix}:down:${code}`} disabled={i === value.length - 1} onClick={() => onChange(moveLanguage(value, code, 1))} />
              <Button iconOnly icon="close" label={t('subLangs.remove', { name: name(code) })} navId={`${navPrefix}:remove:${code}`} onClick={() => onChange(removeLanguage(value, code))} />
            </li>
          ))}
        </ol>
      ) : (
        <p className="footnote">{t('subLangs.none')}</p>
      )}

      {adding ? (
        <div className="sub-langs__add">
          <label className="field">
            <span className="field__label">{t('subLangs.search')}</span>
            <input
              className="field__input"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              data-nav=""
              data-nav-id={`${navPrefix}:lang-search`}
              data-nav-autofocus=""
            />
          </label>
          <div className="sub-langs__results" data-nav-row={`${navPrefix}-lang-results`}>
            {results.map((code) => (
              <Button
                key={code}
                navId={`${navPrefix}:add:${code}`}
                icon="plus"
                onClick={() => {
                  onChange(addLanguage(value, code));
                  setQuery('');
                }}
              >
                {name(code)}
              </Button>
            ))}
            {!results.length ? <p className="footnote">{t('subLangs.noMatch')}</p> : null}
          </div>
          <div className="account-form__actions" data-nav-row={`${navPrefix}-lang-done`}>
            <Button icon="check" navId={`${navPrefix}:lang-done`} onClick={() => setAdding(false)}>
              {t('subLangs.done')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="account-form__actions" data-nav-row={`${navPrefix}-lang-add`}>
          <Button icon="plus" navId={`${navPrefix}:lang-add`} disabled={full} onClick={() => setAdding(true)}>
            {full ? t('subLangs.full', { n: MAX_SUBTITLE_LANGUAGES }) : t('subLangs.add')}
          </Button>
        </div>
      )}
    </div>
  );
}
