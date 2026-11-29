import { useMemo } from 'react';
import { createStore, is } from '../stores/createStore';
import { el } from './el';
import { en, type MessageKey } from './en';
import { languageName } from './languages';

/**
 * LUMIO localisation.
 *
 * - `en.ts` is the source of truth; its keys define `MessageKey`.
 * - Every other locale is typed `Record<MessageKey, string>`, so a missing translation is a
 *   compile error, and a unit test checks placeholders match.
 * - Messages use `{name}` placeholders. Plurals use `<key>.one` / `<key>.other` via `tp()`.
 * - UI code must never hard-code user-facing text: use `useT()` in components, `t()` elsewhere.
 */

export type Locale = 'en' | 'el';
export type { MessageKey };

export const LOCALES: { code: Locale; nativeName: string; bcp47: string }[] = [
  { code: 'el', nativeName: 'Ελληνικά', bcp47: 'el-GR' },
  { code: 'en', nativeName: 'English', bcp47: 'en-GB' },
];

const DICTIONARIES: Record<Locale, Record<MessageKey, string>> = { en, el };

export type Vars = Record<string, string | number>;

/** Suggest a locale from the device's language list (Greek if any preferred language is Greek). */
export function detectDeviceLocale(languages?: readonly string[]): Locale {
  const list = languages ?? (typeof navigator !== 'undefined' ? navigator.languages ?? [navigator.language] : []);
  for (const lang of list) {
    const base = lang?.toLowerCase().split('-')[0];
    if (base === 'el') return 'el';
    if (base === 'en') return 'en';
  }
  return 'en';
}

interface I18nState {
  locale: Locale;
  /** True once the user has explicitly chosen (onboarding or settings). */
  chosen: boolean;
}

export const i18nStore = createStore<I18nState>(
  { locale: detectDeviceLocale(), chosen: false },
  {
    persist: {
      key: 'language',
      version: 1,
      pick: (s) => s,
      restore: (raw) => (is.record(raw) && (raw.locale === 'en' || raw.locale === 'el') ? { locale: raw.locale, chosen: raw.chosen === true } : null),
    },
  },
);

export function setLocale(locale: Locale) {
  i18nStore.setState({ locale, chosen: true });
}

function interpolate(template: string, vars?: Vars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m));
}

export function translate(locale: Locale, key: MessageKey, vars?: Vars): string {
  const msg = DICTIONARIES[locale][key] ?? en[key] ?? key;
  return interpolate(msg, vars);
}

type PluralBase<K extends string> = K extends `${infer B}.one` ? B : never;
export type PluralKey = PluralBase<MessageKey>;

export function translatePlural(locale: Locale, base: PluralKey, count: number, vars?: Vars): string {
  const rule = new Intl.PluralRules(bcp47(locale)).select(count);
  const key = (rule === 'one' ? `${base}.one` : `${base}.other`) as MessageKey;
  return translate(locale, key, { count, ...vars });
}

export function bcp47(locale: Locale) {
  return LOCALES.find((l) => l.code === locale)?.bcp47 ?? 'en-GB';
}

/** Non-React access (integration layer, toasts). Uses the current locale. */
export function t(key: MessageKey, vars?: Vars): string {
  return translate(i18nStore.getState().locale, key, vars);
}

export function tp(base: PluralKey, count: number, vars?: Vars): string {
  return translatePlural(i18nStore.getState().locale, base, count, vars);
}

export function formatDate(iso: string | undefined, locale = i18nStore.getState().locale): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(bcp47(locale), { year: 'numeric', month: 'short', day: 'numeric' });
}

export interface Translator {
  locale: Locale;
  t: (key: MessageKey, vars?: Vars) => string;
  tp: (base: PluralKey, count: number, vars?: Vars) => string;
  date: (iso: string | undefined) => string;
}

/** React hook: re-renders on language change. */
export function useT(): Translator {
  const locale = i18nStore.use((s) => s.locale);
  return useMemo(
    () => ({
      locale,
      t: (key, vars) => translate(locale, key, vars),
      tp: (base, count, vars) => translatePlural(locale, base, count, vars),
      date: (iso) => formatDate(iso, locale),
    }),
    [locale],
  );
}

/** Common genre names as addons send them (English) → localized label. Value sent to addons is unchanged. */
const GENRE_KEYS: Record<string, MessageKey> = {
  Action: 'genre.action',
  Adventure: 'genre.adventure',
  Animation: 'genre.animation',
  Comedy: 'genre.comedy',
  Crime: 'genre.crime',
  Documentary: 'genre.documentary',
  Drama: 'genre.drama',
  Family: 'genre.family',
  Fantasy: 'genre.fantasy',
  History: 'genre.history',
  Horror: 'genre.horror',
  Music: 'genre.music',
  Mystery: 'genre.mystery',
  Romance: 'genre.romance',
  'Sci-Fi': 'genre.scifi',
  'Science Fiction': 'genre.scifi',
  Thriller: 'genre.thriller',
  War: 'genre.war',
  Western: 'genre.western',
};

export function genreLabel(genre: string, tr: Pick<Translator, 't'> = { t }): string {
  const key = GENRE_KEYS[genre];
  return key ? tr.t(key) : genre;
}

export function typeLabel(type: string, tr: Pick<Translator, 't'> = { t }): string {
  if (type === 'movie') return tr.t('type.movies');
  if (type === 'series') return tr.t('type.series');
  if (type === 'channel') return tr.t('type.channels');
  if (type === 'tv') return tr.t('type.tv');
  return type.charAt(0).toUpperCase() + type.slice(1);
}

/** Language names for audio/subtitle choices, in the UI language. ISO 639-1/639-2 codes. */
export function languageLabel(code: string | undefined, tr: Pick<Translator, 't'> = { t }): string {
  const c = (code ?? '').toLowerCase();
  if (['el', 'ell', 'gre', 'gr'].includes(c)) return tr.t('lang.greek');
  if (['en', 'eng'].includes(c)) return tr.t('lang.english');
  const names: Record<string, MessageKey> = {
    spa: 'lang.spanish', es: 'lang.spanish', fre: 'lang.french', fra: 'lang.french', fr: 'lang.french',
    ger: 'lang.german', deu: 'lang.german', de: 'lang.german', ita: 'lang.italian', it: 'lang.italian',
    por: 'lang.portuguese', pt: 'lang.portuguese', tur: 'lang.turkish', tr: 'lang.turkish',
  };
  if (names[c]) return tr.t(names[c]);
  // Every other language by its full name too ("Ιαπωνικά", not "JA"); the code only if unknown.
  const full = languageName(c, (tr as Partial<Translator>).locale ?? (tr.t('lang.english') === 'English' ? 'en' : 'el'));
  return full ?? (c ? c.toUpperCase() : tr.t('lang.unknown'));
}
