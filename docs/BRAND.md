# LUMIO brand identity

LUMIO's identity is one solid **curved L**: a tall stem that leans into a sweeping tail, lit by a
warm point of light at the tip. It comes from the approved reference and is original artwork. It
does not use, imitate or refer to any other product's brand.

The interactive proposal that was approved is in [`docs/design/phase2-proposal.html`](design/phase2-proposal.html).
Open it in a browser to see the variants, the intro with sound, the AI states and the layouts.

## Original artwork (the logo itself)

The owner's original artwork is the logo. These files are extracted from it as transparent PNGs:
the light became alpha, so they sit cleanly on any dark surface.

| File | Use |
| --- | --- |
| `public/brand/lumio-symbol.png` | The colour symbol: top bar, onboarding, splash, About, drawn fallback intro |
| `public/brand/lumio-wordmark.png` | The "LUMIO" wordmark: splash, About |
| `public/brand/lumio-ring.png` | The light-ring loader (turning) for playback preparing and buffering |
| `public/brand/lumio-icon.png` | Web favicon |
| `android/…/res/drawable-{xhdpi,xxhdpi,xxxhdpi}/lumio_icon.png` | Launcher icon (the rounded-square app icon from the artwork) |
| `android/…/res/drawable-xhdpi/lumio_banner.png` | Android TV banner: symbol and wordmark, 640 × 360 |

The one-colour (white / monochrome) symbol is a vector traced from the white version in the
artwork.

## Geometry (single source)

`src/brand/geometry.ts` holds every path, in a 100 × 100 box:

| Name | Use |
| --- | --- |
| `SYMBOL_PATH` | The solid symbol. Recognisable flat, in one colour, down to 16 px. |
| `SHEEN_PATH` | An optional highlight along the inner curve (colour versions only). |
| `CENTERLINE_PATH` | The route a point of light travels to draw the symbol: the intro reveal and the page loader. |
| `FLARE` | The warm point of light at the tail tip. |

The Android vector drawables (`android/app/src/main/res/drawable*/lumio_icon.xml`, `lumio_banner.xml`)
use the same path data. When you change the geometry, regenerate those files too.

## Variants

| Variant | Where |
| --- | --- |
| Primary: colour symbol + wordmark | `LumioLogo` (Settings → About, the splash screen) |
| Symbol only, colour | `LumioMark variant="color"` (top bar, onboarding) |
| White / monochrome (`currentColor`) | `LumioMark variant="white" \| "mono"` |
| App icon, rounded square | `drawable/lumio_icon.xml` (gradients from API 24; flat fallback below that) |
| TV banner, 320 × 180 | `drawable/lumio_banner.xml` |
| Animated formation | `StartupIntro` (full screen), and `LumioMark animated` (CSS reveal) |
| Loaders | `Spinner kind="draw"` (centre line) and `kind="ring"` (light ring) |

**Wordmark:** "LUMIO" in light-weight (300) capitals with wide tracking (0.42 em). It is set in
the UI font. On Android, where there is no web font, the banner draws it as strokes.

## Colour

| Token | Value | Role |
| --- | --- | --- |
| `--lumio-violet` | `#9B5CFF` | Symbol, gradients |
| `--lumio-electric` | `#4C5BFF` | Symbol, gradients |
| `--lumio-warm` | `#FFB46B` | The point of light, sparingly |
| `--color-accent` | `#8F7BFF` | Filled controls (6.0:1 against dark text) |
| `--color-focus` | `#DCCFFF` | Focus rings (13.7:1 on the background) |
| `--lumio-midnight` | `#07071A` | Background |

The brand does not depend on glow. Every glow, sheen and flare is an optional layer on top of the
flat shape, and the lightest performance tier drops them.

## Startup intro

`src/brand/StartupIntro.tsx` runs as an overlay while the app loads underneath. It never delays
content.

**The intro film (the approved one):** `public/media/lumio-intro.mp4` is supplied by the owner. It
is ≈5.2 s long, has its own sound, and is cropped to the logo area as a 768 × 704 H.264/AAC file of
about 400 kB.

- **Edges:** they are faded to pure black *inside the file*. CSS masks are not used, because TV
  browsers often draw video on their own layer, where masks are ignored.
- **Size and position:** it is shown small and centred, at 52 % of the screen height, so the logo
  itself is about a third of the screen.
- **Before the first frame:** the video stays hidden until it is actually playing, and has a
  transparent poster. The Android host also returns a transparent `getDefaultVideoPoster()`.
  Without this, Android WebView shows its large grey play icon before the first frame.

- **Short mode:** starts at 2.9 s (the completed symbol), so it lasts ≈2.3 s.
- **Startup sound off:** the film plays muted. If the platform refuses sound before a key press,
  it also plays muted.
- **Fallback:** if the film cannot start within 1.5 s (missing file, no decoder), the drawn intro
  below plays instead. This is e2e-tested.

**Drawn intro (fallback):**

| Time (full) | Phase | Sound |
| --- | --- | --- |
| 0–0.6 s | Darkness, a point of light, faint violet-blue atmosphere | Low filtered pad opens |
| 0.6–2.3 s | The light travels the centre line; the real symbol is revealed along its path (SVG mask, no bitmap) | Rising pentatonic shimmer |
| 2.3–2.9 s | Warm flare at the tail tip; the wordmark appears | Warm major chord |
| 2.9–3.6 s | Settles and fades into the dashboard | Short sparkle |

- **First launch:** full intro (≈3.6 s).
- **Later launches:** Settings → Display → Startup animation: *Short* (1.2 s, the default), *Full* or *Off*.
- **Reduced motion:** no intro.
- **Skipping:** any key skips it. The key does nothing else.
- **Low-tier devices:** the atmosphere and sheen layers are dropped; the timing stays the same.

**Sound** (`src/brand/startupSound.ts`) is synthesised at run time with Web Audio: oscillators, a
filter and a short echo. No recordings are used, and it does not quote any existing ident. It plays
at media volume, so a muted TV stays silent. Settings → Display → Startup sound turns it off. If
the platform refuses audio without a user gesture, the intro plays silently.

## Loading states

| State | Indicator |
| --- | --- |
| Startup | The intro |
| Page (lazy screen) | `PageLoader`: the centre line drawing in a loop |
| Content (lists, requests) | Skeleton cards; `Spinner` (draw) for small waits |
| Images | Fade in once decoded (instant on the lightest tier) |
| Playback preparing / buffering | `Spinner kind="ring"`: the light ring |
