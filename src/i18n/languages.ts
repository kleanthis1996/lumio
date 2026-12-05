/**
 * Language names for audio and subtitle tracks, in the interface language. Pure data (no
 * dependency on the translator), so playback code can share the code aliases.
 */

/** ISO 639-2 / common codes → ISO 639-1. */
export const LANGUAGE_ALIASES: Record<string, string> = {
  ell: 'el', gre: 'el', gr: 'el', eng: 'en', spa: 'es', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', ita: 'it',
  por: 'pt', pob: 'pt', 'pt-br': 'pt', rus: 'ru', tur: 'tr', jpn: 'ja', chi: 'zh', zho: 'zh', 'zh-cn': 'zh', 'zh-tw': 'zh',
  kor: 'ko', cze: 'cs', ces: 'cs', slo: 'sk', slk: 'sk', pol: 'pl', hun: 'hu', rum: 'ro', ron: 'ro', bul: 'bg',
  hrv: 'hr', scc: 'sr', srp: 'sr', ukr: 'uk', swe: 'sv', dan: 'da', nor: 'no', nob: 'no', nno: 'no', fin: 'fi',
  dut: 'nl', nld: 'nl', heb: 'he', ara: 'ar', hin: 'hi', tha: 'th', vie: 'vi', ind: 'id', may: 'ms', msa: 'ms',
  per: 'fa', fas: 'fa', ice: 'is', isl: 'is', cat: 'ca', est: 'et', lav: 'lv', lit: 'lt', slv: 'sl', mac: 'mk',
  mkd: 'mk', alb: 'sq', sqi: 'sq', tam: 'ta', tel: 'te', fil: 'tl', tgl: 'tl', 'es-419': 'es', lat: 'es',
};

export function toIso1(code: string | undefined): string {
  const c = (code ?? '').toLowerCase().trim();
  return LANGUAGE_ALIASES[c] ?? c;
}

const NAMES: Record<string, [en: string, el: string]> = {
  el: ['Greek', 'Ελληνικά'], en: ['English', 'Αγγλικά'], es: ['Spanish', 'Ισπανικά'], fr: ['French', 'Γαλλικά'],
  de: ['German', 'Γερμανικά'], it: ['Italian', 'Ιταλικά'], pt: ['Portuguese', 'Πορτογαλικά'], ru: ['Russian', 'Ρωσικά'],
  tr: ['Turkish', 'Τουρκικά'], ja: ['Japanese', 'Ιαπωνικά'], zh: ['Chinese', 'Κινέζικα'], ko: ['Korean', 'Κορεατικά'],
  cs: ['Czech', 'Τσέχικα'], sk: ['Slovak', 'Σλοβακικά'], pl: ['Polish', 'Πολωνικά'], hu: ['Hungarian', 'Ουγγρικά'],
  ro: ['Romanian', 'Ρουμανικά'], bg: ['Bulgarian', 'Βουλγαρικά'], hr: ['Croatian', 'Κροατικά'], sr: ['Serbian', 'Σερβικά'],
  uk: ['Ukrainian', 'Ουκρανικά'], sv: ['Swedish', 'Σουηδικά'], da: ['Danish', 'Δανικά'], no: ['Norwegian', 'Νορβηγικά'],
  fi: ['Finnish', 'Φινλανδικά'], nl: ['Dutch', 'Ολλανδικά'], he: ['Hebrew', 'Εβραϊκά'], ar: ['Arabic', 'Αραβικά'],
  hi: ['Hindi', 'Χίντι'], th: ['Thai', 'Ταϊλανδικά'], vi: ['Vietnamese', 'Βιετναμέζικα'], id: ['Indonesian', 'Ινδονησιακά'],
  ms: ['Malay', 'Μαλαϊκά'], fa: ['Persian', 'Περσικά'], is: ['Icelandic', 'Ισλανδικά'], ca: ['Catalan', 'Καταλανικά'],
  et: ['Estonian', 'Εσθονικά'], lv: ['Latvian', 'Λετονικά'], lt: ['Lithuanian', 'Λιθουανικά'], sl: ['Slovenian', 'Σλοβενικά'],
  mk: ['Macedonian', 'Σλαβομακεδονικά'], sq: ['Albanian', 'Αλβανικά'], ta: ['Tamil', 'Ταμίλ'], te: ['Telugu', 'Τελούγκου'],
  tl: ['Filipino', 'Φιλιππινέζικα'],
};

/** Full language name in the interface language, or null when the code is unknown. */
export function languageName(code: string | undefined, locale: string): string | null {
  const n = NAMES[toIso1(code)];
  return n ? n[locale === 'el' ? 1 : 0] : null;
}

/** Every language LUMIO can name (ISO 639-1). */
export const SUPPORTED_LANGUAGES: readonly string[] = Object.keys(NAMES);
