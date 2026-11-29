# LUMIO

**Find something you love. Press Play. LUMIO handles the rest.**

LUMIO is an independent, TV-first entertainment client for Stremio-compatible addons, built with React and TypeScript, designed for Android TV and developed in a desktop browser. It is not affiliated with or endorsed by Stremio, and it does not host or provide any media.

> **Project stage:** early development (v0.1.0). The web application runs and has automated tests. The Android TV host app (`android/`) builds in Android Studio and runs on a real Android TV box; an LG webOS build exists but has not yet been run on a TV. See [Status](#status--what-is-real-simulated-and-pending) for exactly what is implemented, simulated or pending.

## Product vision

- **Simple enough for everyone.** Including viewers aged 65+: Discover → Select → Play → Watch, with large remote-friendly controls, labelled icons and a visible Back and Home.
- **One Play button.** *Smart Play* chooses the best working source for the device and the viewer's language, and recovers automatically if a source fails, even mid-playback.
- **Greek and English from the first screen.** Separate preferences for app, audio and subtitle language.
- **Progressive depth.** Standard mode by default; Advanced and Expert modes (optionally PIN-protected) for addon management, source selection and diagnostics.
- **Lightweight and adaptive.** One product for low-end boxes, Google TV devices and fast Smart TVs, adapting its workload to each device. No single box defines the design.
- **Honest and safe.** No fake features, no hidden limitations, no undocumented endpoints, and addon content is always treated as untrusted.

## Main features (implemented in the web app)

- Screens: language-first onboarding, Home, Movies, Series, Discover, LUMIO AI, Search, Details (seasons/episodes), My List and Continue Watching, Player, Settings, Addon Manager, Diagnostics.
- Stremio addon protocol: manifest validation, catalogs, search, metadata, streams and subtitles over HTTP, plus a built-in demo library.
- Smart Play:
  - stream ranking by quality, format, device support and declared audio language;
  - automatic fallback, including recovery from mid-playback failures at the same position.
- D-pad / remote navigation: spatial focus engine, row memory, focus restoration, dev remote overlay, 1080p/4K preview.
- Setup with your Stremio account, by scanning a QR code with your phone (no password on the TV) or with e-mail and password: sign in once, review your addons, and go straight to your own catalogs (demo library optional).
- Greek/English localisation, text size options, reduced motion, experience levels with an optional PIN.
- Adaptive performance:
  - device-tier detection and per-tier budgets: image sizes, rows, request concurrency, effects;
  - automatic downgrade on slow frames or memory pressure;
  - code splitting.
- Security:
  - Content-Security-Policy for production builds;
  - URL validation;
  - redacted logging;
  - action-level permission checks.

Details and the honest status of each area: [Status](#status--what-is-real-simulated-and-pending).

## Technology stack

Only technologies present in this repository are listed.

| Area | Technology |
| --- | --- |
| UI | React 19, TypeScript, CSS with design tokens (no UI framework) |
| Build | Vite 7 (`vite.config.ts`) and an esbuild-based build (`scripts/build.mjs`) |
| Quality | TypeScript compiler, ESLint 9 (typescript-eslint, react-hooks), Node.js built-in test runner, Playwright-core (headless Chrome end-to-end and performance runs) |
| Runtime | Node.js ≥ 20.11 for tooling; runtime dependencies are `react` and `react-dom` only |
| Android host (written, not yet built) | Kotlin 2.0, Gradle 8.11 (wrapper), Android Gradle Plugin 8.7, AndroidX WebKit (WebView host), AndroidX Media3 1.5 (ExoPlayer, HLS), JankStats, Macrobenchmark |

## Project structure

```
lumio/
├─ index.html               App entry HTML
├─ package.json             Scripts and dependencies (no lockfile yet; see "Development setup")
├─ vite.config.ts           Vite build (Chromium 88+ target, CSP for production)
├─ tsconfig*.json           TypeScript configs (app, tests, offline sandbox check)
├─ eslint.config.js         ESLint configuration
├─ src/
│  ├─ app/                  App shell, router, top navigation
│  ├─ features/             Screens: home, discover, details, playback, search, library, settings, addons, ai, diagnostics, onboarding
│  ├─ components/           Buttons, cards, carousels, overlays, feedback, icons
│  ├─ integrations/stremio/ Addon protocol client, validation, demo addon
│  ├─ playback/             Source normalisation, ranking, orchestrator, engines (browser, mock, native bridge)
│  ├─ performance/          Device profile, budgets, image sizing, limiter, jank tracking
│  ├─ navigation/           Spatial focus engine, focus manager, dev tools
│  ├─ stores/               App state (persisted, validated)
│  ├─ services/             Remote-data cache, on-device LUMIO AI
│  ├─ i18n/                 English and Greek
│  ├─ styles/               Design tokens and stylesheets
│  └─ brand/, assets/, config/, hooks/, types/, utils/
├─ test/
│  ├─ unit/                 Unit tests (node --test)
│  ├─ e2e/                  Keyboard-only end-to-end tests (headless Chrome)
│  ├─ perf/                 Lab performance measurements on simulated device tiers (+ last results.json)
│  └─ fixtures/
├─ scripts/                 esbuild build, test runner, static server, fixture addon, CSP, offline type shims
├─ docs/                    Product and engineering documentation (index: docs/README.md)
└─ android/                 Android TV host app (WebView + Media3) and Macrobenchmarks — not yet built
```

## Development setup

Requirements: Node.js ≥ 20.11 (22 LTS recommended), npm, and Google Chrome for end-to-end tests. For Android: Android Studio with SDK 35.

```bash
npm install
npm run dev          # http://127.0.0.1:5173
```

There is no `package-lock.json` yet: the code was written in a sandbox without package-install access. The first `npm install` creates it; commit it afterwards.

Keyboard = remote: **arrows** move, **Enter** = OK, **Esc / Backspace** = Back, **Space** = Play/Pause. On first launch pick a language, then sign in with your Stremio account (or choose **Try with demo content**). Addon management is in Settings → Experience level → **Advanced**.

To try a real addon over HTTP: switch to Advanced mode, run `npm run test-addon`, then go to **Settings → Addon Manager → Add addon →** `http://127.0.0.1:7010/manifest.json`.

## Build

```bash
npm run build            # typecheck + Vite production build → dist/
npm run build:esbuild    # esbuild production build → dist/ (no Vite)
node scripts/build.mjs --single   # one self-contained dist/lumio.html (preview)
npm run check            # typecheck + lint + unit tests + build
```

Android (not yet verified; see [`android/README.md`](android/README.md)):

```bash
npm run build                   # web bundle; copied into the app by Gradle
cd android && ./gradlew assembleDebug
```

Full command list: [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md). In the original sandbox, `npm run dev`, the Vite build, ESLint with typescript-eslint and type checking against the real `@types/react` were **not** executed. Run `npm run check` once after `npm install`.

## Status — what is real, simulated and pending

| Area | Status |
| --- | --- |
| Screens: language-first onboarding, Home, Movies, Series, Discover, LUMIO AI, Search, Details (seasons/episodes), My List & Continue Watching, Player, Settings, Addon Manager, Diagnostics | **Working** |
| Greek & English for every screen, message, error and setting; device-language suggestion; persisted | **Working** (completeness enforced by the type system and tests) |
| Experience levels Standard / Advanced / Expert, explanation dialog, optional PIN, action-level permission checks | **Working** |
| Smart Play: fetch → validate → rank (quality, format, device support, declared audio language) → attempt → automatic fallback | **Working** (unit + e2e tested) |
| Mid-playback failure detection (player errors, 30 s stalls) and recovery at the same position | **Working** (unit + e2e tested with the demo source that fails at 45 s) |
| Independent app / audio / subtitle language preferences; English-first audio with fallback (English → app language → stream default) and per-title hand picks; subtitle size / position / look applied live during playback (also from the player's Playback settings) | **Working** in the web layer and demo (unit + e2e tested); browser subtitle positioning measured in Chrome. Android Media3 parts (preferred audio languages, `SubtitleView` style) **syntax-checked, to test on the box**. LG webOS: same web layer through `<video>` (`audioTracks` where the TV has it), to test on the TV |
| Remote navigation: top bar, rows with memory, focus restoration, focus traps, focus captions, visible Back, text size | **Working** (e2e tested by keyboard) |
| Addon protocol (manifest validation, catalogs, search, meta, streams, subtitles) against real HTTP addons | **Working** |
| Browser playback of direct HTTP(S) MP4/WebM | **Implemented**; exercised only with the fixture addon’s optional sample video |
| LUMIO AI | **Working on-device intent parser** (rule-based, Greek + English), not a language model; results are always real catalog titles. Themes/plots/actors are **not understood yet** (needs richer metadata or a model; kept on-device by decision) |
| LUMIO AI voice input (Greek/English), edge illumination, listening / processing / responding / error states, text fallback | **Implemented**: Web Speech API path e2e-tested with a simulated recogniser; Android TV SpeechRecognizer path unit-tested against a fake bridge, **not yet tested on a device** (needs a remote/box with a microphone). LG webOS: **not supported** (no documented speech API for apps); typing and prompts instead |
| Brand system (curved-L symbol, wordmark, app icon, TV banner, monochrome/white variants, loaders) | **Implemented** — see `docs/BRAND.md` |
| Startup intro: the owner's intro film (≈5.2 s with sound; ≈2.3 s "Short" later; Off; any key skips), with a drawn SVG intro as automatic fallback | **Implemented and e2e tested** in Chrome (film and fallback). On the Android box **not yet verified** (WebView H.264 playback and sound without a key press; if sound is refused it plays muted) |
| Home: hero with compact Continue card, Popular movies, Popular series, Categories | **Working** (unit + e2e tested) |
| Continue Watching long-press menu (Resume / More info / Remove / Cancel) | **Working** (e2e tested by keyboard); long press of OK on the real remote **to be confirmed on the box** |
| Movies / Series: compact genre line + filter side panel (Show results / Reset) | **Working** (unit + e2e tested) |
| Trailer autoplay (5 s on hero or a focused poster, one at a time, stops on any move; Off / Muted / With sound) | **Partially supported**: only titles whose metadata lists a YouTube trailer (Cinemeta does); plays through YouTube's embedded player. Logic unit-tested; **real playback not yet verified on the box** (needs network to YouTube) |
| "Trailer" button on movie/series pages: on Android TV it opens in the TV's YouTube app (smooth; Back returns to LUMIO); elsewhere a full-screen in-page player (480p, LUMIO's cover over YouTube's icons, OK pauses, Back closes) | **Implemented** (in-page player e2e tested up to opening/closing; YouTube-app hand-off unit-tested against a fake host, to verify on the box) |
| Loading indicators: page/content (symbol line), buffering (light ring), skeletons, image fade-in | **Implemented** |
| Demo content and demo playback | **Simulated**, always labelled |
| Audio-track switching inside a stream (auto-pick of the preferred language, manual list) | **Implemented in the web layer and unit-tested**; works only with the native Android TV player, which reports the tracks |
| Hardware/software decoding & buffer options | **Needs the native Android TV player** (explained in Settings, no dead controls) |
| Content-Security-Policy, background pause & save, Back contract for the TV host | **Working** (e2e tested) |
| Adaptive performance: device detection, low/mid/high budgets, lighter effects, sized artwork, request limiter, deferred rows, row windowing, cache caps, jank & memory-pressure downgrade, code splitting | **Working** (unit + e2e tested; lab-measured on simulated tiers, `npm run perf`). See `docs/PERFORMANCE.md` |
| Real-device performance baselines (test matrix, Macrobenchmark) | **Pending**: benchmark module written, not run |
| Setup with Stremio account, by QR code from the phone (default) or e-mail/password: sign in → review → your own addons installed; demo only on request | **Working** (unit + e2e tested against a simulated Stremio API; not yet tried against the real service). Request format from Stremio's open-source clients; password and session key are never stored |
| Library & watch-progress sync with the Stremio account | **Pending**: via stremio-core |
| Torrent (P2P) playback | **Not available**: shown as unsupported, never faked |
| Bridge to the native player (`NativeBridgeEngine`, protocol v1) | **Working against a fake host** (unit tested) |
| Native Android TV app (`android/`: WebView host, Media3 player, Back, WebView gate) | **Built and running** on the owner's Android TV box (debug APK from Android Studio); QR setup and debrid playback seen working there. Changes since then are Kotlin syntax-checked only until the next build |
| LG webOS | **Implemented, not yet run on a TV**: packaged web app (`npm run build:webos`, `ares-package`), LG Back/media keys, Magic Remote pointing, TV video player (MKV/HEVC/HDR), trailers via the YouTube app, voice unavailable. Boots from `file://` with a webOS user agent in an e2e test. See `docs/WEBOS.md` |

## Documentation

Index: [`docs/README.md`](docs/README.md)

- [UX, accessibility & experience levels](docs/UX_ACCESSIBILITY.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Stremio integration](docs/STREMIO_INTEGRATION.md)
- [Playback engine](docs/PLAYBACK_ENGINE.md)
- [Performance & device compatibility](docs/PERFORMANCE.md): device tiers, what adapts, lab measurements, device test matrix and targets
- [Android TV](docs/ANDROID_TV.md) and [Android host app](android/README.md)
- [LG webOS](docs/WEBOS.md): build, install with Developer Mode, platform differences
- [Brand identity](docs/BRAND.md): symbol, variants, colours, intro, sound, loaders
- [Security & privacy](docs/SECURITY.md)
- [Development](docs/DEVELOPMENT.md)

## Licence

`package.json` declares the project `UNLICENSED` (proprietary, all rights reserved). No open-source licence has been chosen.

## Responsible use

Addons are third-party services. Only install addons you trust, and only use content you are authorised to access.
