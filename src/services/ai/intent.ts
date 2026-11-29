/**
 * LUMIO AI — on-device intent understanding (Greek + English).
 *
 * This is deterministic keyword/phrase matching, not a machine-learning model, and it sends
 * nothing off the device. It turns requests such as "κάτι αστείο για όλη την οικογένεια" or
 * "a short sci-fi film from this year" into structured filters that run against the user's
 * own catalogs. A remote model can replace it behind the same AiProvider interface.
 */

export interface Intent {
  types: ('movie' | 'series')[];
  /** Genre values as addons send them (English), e.g. "Comedy". */
  genres: string[];
  minYear?: number;
  maxRuntimeMin?: number;
  minRating?: number;
  /** Words left over after matching — used for a title search fallback. */
  leftover: string;
  /** Which signals were recognised (for the explanation chips). */
  signals: IntentSignal[];
}

export type IntentSignal = 'movie' | 'series' | 'new' | 'short' | 'rated' | 'family' | `genre:${string}`;

/** Lowercase and strip accents/diacritics (Greek tonos included) for matching. */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ς/g, 'σ')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Stems (normalised, prefix match) per genre. Greek stems avoid case endings. */
const GENRE_LEXICON: Record<string, string[]> = {
  Comedy: ['comedy', 'comedies', 'funny', 'laugh', 'hilarious', 'lighthearted', 'κωμωδι', 'αστει', 'γελ', 'ξεκαρδιστ', 'χαλαρ'],
  Drama: ['drama', 'emotional', 'moving', 'δραμα', 'δραματ', 'συγκινητ', 'συναισθηματ'],
  Action: ['action', 'exciting', 'explosive', 'δραση', 'δρασησ', 'περιπετειωδ'],
  Adventure: ['adventure', 'journey', 'epic', 'περιπετει', 'ταξιδ'],
  Animation: ['animated', 'animation', 'cartoon', 'κινουμεν', 'καρτουν', 'animation'],
  Documentary: ['documentary', 'documentaries', 'true story', 'real life', 'nature', 'ντοκιμαντερ', 'φυση', 'αληθιν'],
  Romance: ['romance', 'romantic', 'love', 'date night', 'ρομαντ', 'αγαπ', 'ερωτ'],
  'Sci-Fi': ['sci-fi', 'scifi', 'science fiction', 'space', 'future', 'futuristic', 'aliens', 'επιστημονικ', 'φαντασιασ', 'διαστημ', 'μελλον'],
  Thriller: ['thriller', 'suspense', 'tense', 'mystery', 'gripping', 'θριλερ', 'αγωνι', 'μυστηρι', 'σασπενσ'],
};

const TYPE_MOVIE = ['movie', 'movies', 'film', 'films', 'ταινι'];
const TYPE_SERIES = ['series', 'show', 'shows', 'tv', 'binge', 'episodes', 'σειρ', 'επεισοδι'];
const NEW = ['new', 'recent', 'latest', 'this year', 'fresh', 'καινουρ', 'καινουργ', 'νεο', 'νεα', 'νεεσ', 'φετιν', 'φετοσ', 'προσφατ'];
const SHORT = ['short', 'quick', 'not too long', 'συντομ', 'μικρη', 'μικρο', 'γρηγορ'];
const RATED = ['best', 'top', 'highly rated', 'acclaimed', 'award', 'great', 'καλυτερ', 'κορυφαι', 'βραβευ', 'υψηλη βαθμολογ', 'καλη βαθμολογ'];
const FAMILY = ['family', 'kids', 'children', 'everyone', 'all ages', 'οικογενει', 'παιδι', 'ολη την οικογενεια', 'για ολουσ'];

function matchAny(text: string, words: string[]): string | null {
  const tokens = text.split(' ');
  for (const w of words) {
    if (w.includes(' ')) {
      if (text.includes(w)) return w;
    } else if (tokens.some((tok) => tok.startsWith(w))) return w;
  }
  return null;
}

function removeWord(text: string, w: string) {
  if (w.includes(' ')) return text.replace(w, ' ');
  return text
    .split(' ')
    .filter((tok) => !tok.startsWith(w))
    .join(' ');
}

const FILLER = new Set(
  normalizeText(
    'i want to watch something a an the for with some me please show find give recommend like that is from of and or to in on tonight θελω να δω κατι μια ενα μια για με και η ο το τα του τησ στο στη απο σε που ειναι βρεσ δειξε προτεινε αποψε λιγο',
  ).split(' '),
);

export function parseIntent(input: string, now = new Date()): Intent {
  let text = normalizeText(input);
  const signals: IntentSignal[] = [];
  const intent: Intent = { types: [], genres: [], leftover: '', signals };

  const take = (words: string[]): boolean => {
    let hit = false;
    for (;;) {
      const w = matchAny(text, words);
      if (!w) break;
      hit = true;
      text = removeWord(text, w);
    }
    return hit;
  };

  // Explicit runtime: "under 90 minutes" / "κάτω από 90 λεπτά".
  const mins = text.match(/(\d{2,3})\s*(min|minutes|mins|λεπτ\p{L}*)/u);
  if (mins) {
    intent.maxRuntimeMin = Number(mins[1]);
    signals.push('short');
    text = text.replace(mins[0], ' ');
  }
  if (take(FAMILY)) {
    signals.push('family');
    intent.genres.push('Animation', 'Comedy');
  }
  for (const [genre, words] of Object.entries(GENRE_LEXICON)) {
    if (take(words) && !intent.genres.includes(genre)) intent.genres.push(genre);
  }
  intent.genres.forEach((g) => signals.push(`genre:${g}`));
  if (take(TYPE_SERIES)) {
    intent.types.push('series');
    signals.push('series');
  }
  if (take(TYPE_MOVIE)) {
    intent.types.push('movie');
    signals.push('movie');
  }
  if (take(NEW)) {
    intent.minYear = now.getFullYear() - 1;
    signals.push('new');
  }
  if (take(SHORT) && intent.maxRuntimeMin === undefined) {
    intent.maxRuntimeMin = 100;
    signals.push('short');
  }
  if (take(RATED)) {
    intent.minRating = 7.5;
    signals.push('rated');
  }
  const year = text.match(/\b(19[5-9]\d|20[0-4]\d)\b/);
  if (year) {
    intent.minYear = Number(year[1]);
    text = text.replace(year[0], ' ');
  }
  intent.leftover = text
    .split(' ')
    .filter((w) => w && !FILLER.has(w) && w.length > 1)
    .join(' ');
  return intent;
}

export function hasStructure(intent: Intent): boolean {
  return intent.genres.length > 0 || intent.types.length > 0 || intent.minYear !== undefined || intent.maxRuntimeMin !== undefined || intent.minRating !== undefined;
}

export function runtimeMinutes(runtime: string | undefined): number | undefined {
  const m = runtime?.match(/(\d+)\s*(?:h|hr|hours?)?\s*(\d+)?\s*(min|m)?/i);
  if (!m) return undefined;
  if (/h/i.test(runtime ?? '') && m[2]) return Number(m[1]) * 60 + Number(m[2]);
  return Number(m[1]);
}
