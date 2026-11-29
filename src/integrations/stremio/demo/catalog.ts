import type { ArtSpec } from './artwork';

/**
 * LUMIO demo library. Every title, synopsis and person below is fictional and original
 * to LUMIO. It exists so the product can be explored without any addon or account.
 */

export interface DemoTitle {
  slug: string;
  type: 'movie' | 'series';
  name: string;
  year: number;
  genres: string[];
  rating: number;
  runtimeMin: number;
  synopsis: string;
  cast: string[];
  director: string;
  art: ArtSpec;
  /** Days since "added" — drives the Recently Added catalog. */
  addedDaysAgo: number;
  /** Popularity rank (lower = more popular). */
  rank: number;
  seasons?: { episodes: string[] }[];
}

const P = {
  dusk: ['#1c2a5e', '#e2765a', '#ffd08a', '#0b1024'],
  ice: ['#0a1630', '#3b6fb6', '#b9d7ff', '#060b18'],
  ember: ['#2a0f1f', '#a23d3a', '#ffb067', '#120711'],
  teal: ['#06202a', '#1f7a7a', '#8ff0d8', '#03121a'],
  violet: ['#170f3a', '#6b4bc4', '#e4c6ff', '#0b0820'],
  gold: ['#21160a', '#9c6b2a', '#ffe2a1', '#0f0a05'],
  rose: ['#2a0e2a', '#c4577f', '#ffc2d6', '#140712'],
  mint: ['#0c2219', '#3e9a6c', '#d9ffd0', '#061109'],
  steel: ['#0f1622', '#4d6178', '#d6e4f5', '#070b11'],
  sunny: ['#0f2a4a', '#ff9f43', '#fff1a8', '#08162a'],
} satisfies Record<string, ArtSpec['palette']>;

export const DEMO_GENRES = ['Action', 'Adventure', 'Animation', 'Comedy', 'Documentary', 'Drama', 'Romance', 'Sci-Fi', 'Thriller'];

export const DEMO_TITLES: DemoTitle[] = [
  {
    slug: 'the-quiet-meridian', type: 'movie', name: 'The Quiet Meridian', year: 2025, genres: ['Drama', 'Sci-Fi'], rating: 8.4, runtimeMin: 128,
    synopsis: 'A cartographer charting the last unmapped stretch of ocean discovers a line of light beneath the surface that seems to be charting her back.',
    cast: ['Ines Varga', 'Tomas Okafor', 'Lena Morrow'], director: 'Sofia Hale', art: { motif: 'waves', palette: P.ice }, addedDaysAgo: 2, rank: 1,
  },
  {
    slug: 'northbound', type: 'movie', name: 'Northbound', year: 2024, genres: ['Action', 'Adventure'], rating: 7.6, runtimeMin: 117,
    synopsis: 'A night-train engineer has six hours and four hundred kilometres to deliver a stranger to the border before the snowstorm closes every pass.',
    cast: ['Marek Lindqvist', 'Ada Ferreira', 'Joon Park'], director: 'Callum Reyes', art: { motif: 'forest', palette: P.steel }, addedDaysAgo: 5, rank: 2,
  },
  {
    slug: 'paper-suns', type: 'movie', name: 'Paper Suns', year: 2025, genres: ['Animation', 'Adventure'], rating: 8.1, runtimeMin: 96,
    synopsis: 'In a village where every lantern holds a captured afternoon, a young folder of paper sets out to return the sunlight her grandmother borrowed.',
    cast: ['Mila Arden', 'Rafael Osei', 'Hana Kito'], director: 'Yuna Belmont', art: { motif: 'shapes', palette: P.sunny }, addedDaysAgo: 1, rank: 3,
  },
  {
    slug: 'velvet-hour', type: 'movie', name: 'Velvet Hour', year: 2023, genres: ['Romance', 'Drama'], rating: 7.2, runtimeMin: 109,
    synopsis: 'Two strangers keep missing each other by exactly one hour, every evening, at the same rooftop café — until one of them stops the clock.',
    cast: ['Clara Duval', 'Idris Monroe', 'Petra Novak'], director: 'Anouk Lenz', art: { motif: 'bloom', palette: P.rose }, addedDaysAgo: 18, rank: 9,
  },
  {
    slug: 'signal-fire', type: 'movie', name: 'Signal Fire', year: 2024, genres: ['Thriller', 'Action'], rating: 7.8, runtimeMin: 121,
    synopsis: 'When every screen in the city flickers to the same blank frame, a retired broadcast engineer is the only one who can read what is hidden inside it.',
    cast: ['Noah Brandt', 'Selin Aydin', 'Victor Hale'], director: 'Mara Quint', art: { motif: 'city', palette: P.ember }, addedDaysAgo: 3, rank: 4,
  },
  {
    slug: 'small-hours', type: 'movie', name: 'Small Hours', year: 2022, genres: ['Comedy'], rating: 6.9, runtimeMin: 94,
    synopsis: 'A sleep-deprived night-shift baker, a philosophising raccoon and one disastrous wedding cake. Nobody gets to bed before sunrise.',
    cast: ['Ruby Calloway', 'Dev Malhotra', 'Gus Peralta'], director: 'Theo Marchetti', art: { motif: 'bloom', palette: P.sunny }, addedDaysAgo: 40, rank: 12,
  },
  {
    slug: 'iron-orchard', type: 'movie', name: 'Iron Orchard', year: 2021, genres: ['Drama'], rating: 8.0, runtimeMin: 134,
    synopsis: 'Three sisters inherit a failing apple orchard and a forty-year-old secret buried under its oldest tree.',
    cast: ['Elena Brisk', 'Maya Torres', 'June Halvorsen'], director: 'Rosa Ekland', art: { motif: 'forest', palette: P.gold }, addedDaysAgo: 60, rank: 8,
  },
  {
    slug: 'event-horizon-club', type: 'movie', name: 'Event Horizon Club', year: 2025, genres: ['Sci-Fi', 'Comedy'], rating: 7.4, runtimeMin: 102,
    synopsis: 'The members of a sleepy astronomy club accidentally book a guest speaker from eleven billion years in the future.',
    cast: ['Owen Pratt', 'Lucia Ferro', 'Sam Achebe'], director: 'Jonah Wilde', art: { motif: 'orbit', palette: P.violet }, addedDaysAgo: 4, rank: 5,
  },
  {
    slug: 'saltline', type: 'movie', name: 'Saltline', year: 2023, genres: ['Action', 'Thriller'], rating: 7.1, runtimeMin: 113,
    synopsis: 'A salvage diver surfaces with the wrong cargo and spends one long tide outrunning the people who lost it.',
    cast: ['Kai Navarro', 'Freya Holm', 'Anton Reiss'], director: 'Callum Reyes', art: { motif: 'waves', palette: P.teal }, addedDaysAgo: 25, rank: 11,
  },
  {
    slug: 'lantern-street', type: 'movie', name: 'Lantern Street', year: 2024, genres: ['Animation', 'Comedy'], rating: 7.9, runtimeMin: 88,
    synopsis: 'The streetlights of a tiny harbour town go on strike, and a nervous moth is elected to negotiate.',
    cast: ['Pip Harlow', 'Nadia Ross', 'Benny Kwan'], director: 'Yuna Belmont', art: { motif: 'shapes', palette: P.violet }, addedDaysAgo: 9, rank: 7,
  },
  {
    slug: 'the-long-exposure', type: 'movie', name: 'The Long Exposure', year: 2020, genres: ['Documentary'], rating: 8.2, runtimeMin: 99,
    synopsis: 'A patient portrait of the photographers who spend years waiting for a single frame of the northern sky.',
    cast: ['Narrated by Henrik Sol'], director: 'Liv Aamodt', art: { motif: 'horizon', palette: P.ice }, addedDaysAgo: 90, rank: 14,
  },
  {
    slug: 'gravity-of-small-things', type: 'movie', name: 'Gravity of Small Things', year: 2025, genres: ['Drama', 'Romance'], rating: 7.7, runtimeMin: 115,
    synopsis: 'A physicist who studies falling objects falls, inconveniently, for the clockmaker who repairs her lab instruments.',
    cast: ['Iris Calder', 'Mateo Ruiz', 'Hugo Lambert'], director: 'Anouk Lenz', art: { motif: 'orbit', palette: P.rose }, addedDaysAgo: 6, rank: 6,
  },
  {
    slug: 'red-canyon-run', type: 'movie', name: 'Red Canyon Run', year: 2022, genres: ['Action', 'Adventure'], rating: 6.8, runtimeMin: 106,
    synopsis: 'An ultramarathon across a desert canyon turns into a rescue when a flash flood strands half the field.',
    cast: ['Dana Wolfe', 'Eli Brooks', 'Rina Takeda'], director: 'Mara Quint', art: { motif: 'horizon', palette: P.ember }, addedDaysAgo: 120, rank: 15,
  },
  {
    slug: 'midnight-arcade', type: 'movie', name: 'Midnight Arcade', year: 2024, genres: ['Sci-Fi', 'Thriller'], rating: 7.3, runtimeMin: 104,
    synopsis: 'The high score on an abandoned arcade cabinet updates every night at 3:07 a.m. Someone is still playing.',
    cast: ['Jax Moreno', 'Talia Brenn', 'Oscar Lind'], director: 'Jonah Wilde', art: { motif: 'grid', palette: P.violet }, addedDaysAgo: 12, rank: 10,
  },
  {
    slug: 'greenhouse', type: 'movie', name: 'Greenhouse', year: 2021, genres: ['Comedy', 'Drama'], rating: 7.0, runtimeMin: 97,
    synopsis: 'Four retirees enter the national giant-vegetable championship and discover that competitive gardening is a contact sport.',
    cast: ['Agnes Moll', 'Walter Finch', 'Beatriz Coelho'], director: 'Theo Marchetti', art: { motif: 'forest', palette: P.mint }, addedDaysAgo: 75, rank: 16,
  },
  {
    slug: 'atlas-of-light', type: 'movie', name: 'Atlas of Light', year: 2025, genres: ['Documentary', 'Adventure'], rating: 8.5, runtimeMin: 92,
    synopsis: 'From bioluminescent bays to city skylines seen from orbit, a journey through the places on Earth that glow.',
    cast: ['Narrated by Amara Quinn'], director: 'Liv Aamodt', art: { motif: 'waves', palette: P.teal }, addedDaysAgo: 0, rank: 13,
  },

  {
    slug: 'harbor-lights', type: 'series', name: 'Harbor Lights', year: 2023, genres: ['Drama', 'Thriller'], rating: 8.6, runtimeMin: 52,
    synopsis: 'In a fog-bound port city, a harbour pilot and a customs inspector untangle the smuggling ring that keeps the lights on.',
    cast: ['Nora Vance', 'Felix Adeyemi', 'Greta Holm'], director: 'Sofia Hale', art: { motif: 'city', palette: P.steel }, addedDaysAgo: 3, rank: 1,
    seasons: [
      { episodes: ['Low Tide', 'The Pilot', 'Manifest', 'Ballast', 'Fog Signal', 'Breakwater'] },
      { episodes: ['High Water', 'The Lighthouse Keeper', 'Customs', 'Undertow', 'Dry Dock', 'Slack Water'] },
    ],
  },
  {
    slug: 'orbiters', type: 'series', name: 'Orbiters', year: 2024, genres: ['Sci-Fi', 'Comedy'], rating: 8.0, runtimeMin: 30,
    synopsis: 'The underpaid maintenance crew of the solar system’s least glamorous space station keeps everything running. Mostly.',
    cast: ['Priya Raman', 'Leo Fischer', 'Ama Boateng'], director: 'Jonah Wilde', art: { motif: 'orbit', palette: P.ice }, addedDaysAgo: 7, rank: 2,
    seasons: [
      { episodes: ['Day One, Again', 'Airlock Etiquette', 'The Plant', 'Zero-G Brunch', 'Inspection', 'Solar Flare Party', 'Lost and Found', 'Re-entry'] },
      { episodes: ['New Neighbours', 'The Upgrade', 'Space Ghost', 'Quarantine', 'Station Election', 'Eclipse'] },
    ],
  },
  {
    slug: 'the-cartographers', type: 'series', name: 'The Cartographers', year: 2022, genres: ['Adventure', 'Drama'], rating: 8.3, runtimeMin: 48,
    synopsis: 'A family of mapmakers crosses a continent where the roads redraw themselves every winter.',
    cast: ['Elias Brandt', 'Mirela Costa', 'Tove Lund'], director: 'Rosa Ekland', art: { motif: 'horizon', palette: P.gold }, addedDaysAgo: 30, rank: 4,
    seasons: [
      { episodes: ['True North', 'Contour Lines', 'The Pass', 'Terra Incognita', 'Scale', 'Legend'] },
      { episodes: ['Meridian', 'Elevation', 'Watershed', 'Compass Rose', 'Projection', 'Here Be Dragons'] },
      { episodes: ['Survey', 'Datum', 'The Atlas', 'Home'] },
    ],
  },
  {
    slug: 'pocket-kingdom', type: 'series', name: 'Pocket Kingdom', year: 2025, genres: ['Animation', 'Comedy'], rating: 8.2, runtimeMin: 24,
    synopsis: 'A kingdom small enough to fit in a coat pocket, ruled by a very serious queen who is roughly the size of a thimble.',
    cast: ['Lottie Grey', 'Marcus Bell', 'Suki Arai'], director: 'Yuna Belmont', art: { motif: 'shapes', palette: P.mint }, addedDaysAgo: 1, rank: 3,
    seasons: [{ episodes: ['The Coat', 'Lint Mountain', 'The Button Treaty', 'Rain', 'A Very Large Cat', 'Laundry Day', 'Coronation', 'Pocket Change'] }],
  },
  {
    slug: 'after-the-static', type: 'series', name: 'After the Static', year: 2024, genres: ['Sci-Fi', 'Thriller'], rating: 7.9, runtimeMin: 55,
    synopsis: 'Every radio on Earth goes silent for nine minutes. When sound returns, one small town hears something else.',
    cast: ['Ruth Akers', 'Daniel Imre', 'Kofi Mensah'], director: 'Mara Quint', art: { motif: 'grid', palette: P.ember }, addedDaysAgo: 14, rank: 5,
    seasons: [
      { episodes: ['Nine Minutes', 'Frequency', 'Feedback', 'Dead Air', 'Carrier Wave', 'Broadcast'] },
      { episodes: ['Interference', 'Repeater', 'Silence', 'Signal'] },
    ],
  },
  {
    slug: 'kitchen-confidential-hours', type: 'series', name: 'Second Service', year: 2023, genres: ['Comedy', 'Drama'], rating: 7.6, runtimeMin: 28,
    synopsis: 'A Michelin-starred chef loses everything and restarts at a motorway diner with a menu of exactly four dishes.',
    cast: ['Bruno Castell', 'Tess Albright', 'Yusuf Demir'], director: 'Theo Marchetti', art: { motif: 'bloom', palette: P.ember }, addedDaysAgo: 45, rank: 7,
    seasons: [
      { episodes: ['Mise en Place', 'Four Dishes', 'Rush', 'The Critic', 'Family Meal', 'Last Orders'] },
      { episodes: ['Reopening', 'The Supplier', 'Brunch', 'Closing Time'] },
    ],
  },
  {
    slug: 'wildwater', type: 'series', name: 'Wildwater', year: 2021, genres: ['Documentary', 'Adventure'], rating: 8.7, runtimeMin: 50,
    synopsis: 'Six rivers, six seasons: a landmark journey from glacier melt to open ocean.',
    cast: ['Narrated by Amara Quinn'], director: 'Liv Aamodt', art: { motif: 'waves', palette: P.mint }, addedDaysAgo: 100, rank: 6,
    seasons: [{ episodes: ['Source', 'Rapids', 'The Gorge', 'Floodplain', 'Delta', 'Sea'] }],
  },
  {
    slug: 'the-night-desk', type: 'series', name: 'The Night Desk', year: 2025, genres: ['Drama', 'Thriller'], rating: 8.1, runtimeMin: 47,
    synopsis: 'The overnight team at a failing city newspaper chases one last story that could save the paper — or end it.',
    cast: ['Imogen Price', 'Rafael Torres', 'Wen Li'], director: 'Sofia Hale', art: { motif: 'city', palette: P.violet }, addedDaysAgo: 2, rank: 8,
    seasons: [{ episodes: ['Deadline', 'Above the Fold', 'Sources', 'Off the Record', 'Retraction', 'Morning Edition'] }],
  },
];
