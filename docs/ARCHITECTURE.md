# LUMIO — Architecture

LUMIO is a TV-first React + TypeScript client for Stremio-compatible addons. This document describes how the code is organised and why.

## Layers

```
UI (features/*, components/*)                React components, no business logic
  │   reads stores via selector hooks, calls actions
  ▼
State (stores/*)                              session · addons · library · preferences · playback · ui
  │   createStore(): typed, persisted, Zustand-shaped
  ▼
Remote data (services/resource.ts, hooks/useCatalog.ts)
  │   keyed cache, de-dup, AbortSignal, stale time, pagination
  ▼
Integrations (integrations/stremio/*)         addon protocol: manifests, catalogs, meta, streams, subtitles
  │   transport: HTTP (real) or in-process demo transport
  ▼
Playback (playback/*)                         normalise → rank → attempt → fall back; engines behind an interface
```

Navigation (`navigation/*`) is orthogonal: a DOM-agnostic spatial algorithm plus a DOM focus manager that every screen opts into via `data-nav*` attributes.

## Directory map

| Path | Responsibility |
| --- | --- |
| `src/i18n/` | Localisation: `en.ts` (source keys), `el.ts`, `t()`/`useT()`, plurals, dates, genre/type/language labels, demo catalog names |
| `src/config/` | Distribution defaults (`defaultAddons.ts`: content sources installed on first run) |
| `src/services/ai/` | LUMIO AI: on-device intent parser and the `AiProvider` interface |
| `src/app/` | `App` (boot, onboarding gate, route → screen, focus restoration), `AppShell` (nav rail, screen frame), `router.ts` (hash router with its own Back stack) |
| `src/brand/` | Logo system (luminous arc mark + wordmark, animated variant) |
| `src/components/` | Reusable UI: buttons/chips/toggles, poster & landscape cards, carousel rows, modal, feedback (skeletons, empty/error states, toasts, demo badge), icon set |
| `src/features/` | Screens: splash/onboarding, home, discover (+ movies/series), search, details, library, addons, playback (player + advanced sources), settings |
| `src/integrations/stremio/` | Protocol types, HTTP client, transports, manifest validation & capability detection, catalogs, search, metadata, streams, subtitles, account & library-sync boundaries, demo addon |
| `src/playback/` | Playback contracts, candidate normalisation, ranking model, orchestrator, engines (mock, browser `<video>`, routing) |
| `src/navigation/` | `spatial.ts` (pure), `focusManager.ts` (DOM), dev remote overlay & TV stage |
| `src/stores/` | Application state stores (session, addons, library, preferences, playback, ui, **experience** level + PIN) and the `createStore` primitive with versioned persistence |
| `src/services/` | Remote-data cache (`useResource`, `usePagedResource`) |
| `src/styles/` | `tokens.css` (single source of design tokens), base/components/screens/player styles |
| `src/utils/` | URL safety, secret-redacting logger, formatting, hashing |
| `test/unit/` | Node test-runner unit tests (bundled with esbuild) |
| `test/e2e/` | Keyboard-only end-to-end tests in headless Chrome |
| `scripts/` | esbuild build, test runner, static server, fixture addon |
| `android/` | Native Android TV preparation (interfaces and plans — not a working app yet) |

## Key decisions

**State: a small Zustand-shaped store instead of Zustand/TanStack Query.** The brief recommends Zustand and TanStack Query. LUMIO uses `createStore` (≈60 lines, `useSyncExternalStore`) and `services/resource.ts` (keyed cache with de-duplication, cancellation, stale-while-revalidate, pagination). Reasons: zero runtime dependencies, full control over persistence validation, and the code had to be built and tested in an environment without package installs. Both expose the same concepts (selectors, actions, query keys), so swapping in Zustand/TanStack later is a mechanical change confined to two files.

**Routing: hash-based.** Works from `file://`, any static host and an Android WebView without server rewrites. The router keeps its own stack so Back on a remote is predictable, and records whether an entry was reached via Back so focus can be restored.

**Every content source goes through the protocol.** Demo mode is implemented as a built-in *addon* (`lumio-demo://` transport) that answers the Stremio protocol from fixtures. Home, Discover, Search, Details and Playback therefore run exactly the same code for demo and real addons; nothing is special-cased in the UI except the clearly visible "Demo" labels.

**Catalogs come from manifests.** Home rows, Discover catalogs and genre filters are generated from installed addons' manifests (`catalogs[].extra` → `genre` options, `search`, `skip`). Nothing is hard-coded per addon. Home's genre rows (Action & Adventure, Drama, Comedy, Animation) appear only when an installed catalog declares those genre options.

**Playback is UI-independent.** `PlaybackOrchestrator` has no DOM dependency and is unit-tested with scripted engines. Engines implement one interface (`PlaybackEngine`) and declare `PlaybackCapabilities`; ranking evaluates each candidate against the engine that would actually play it.

**TV-first layout.** All sizes are in `rem`. The TV stage sets the root font size: 16 px on a 1920×1080 canvas, 32 px on 3840×2160, or proportional to the viewport in "Fit window" mode. Safe areas (5 %) are tokens (`--safe-x`, `--safe-y`).

## Data flow example: pressing Play

1. `PlayerScreen` resolves which video to play (`features/details/playTarget.ts`: resume / next episode / first episode).
2. `orchestrator.start()` asks every enabled addon that declares `stream` for this type and id prefix (`fetchStreams`, parallel, per-addon errors kept).
3. Raw streams → `normalizeCandidates` (validation, declared-quality parsing, duplicate removal).
4. `rankCandidates` → eligibility (can this engine play it?) + score (configurable model).
5. `attemptOrder` → up to *N* eligible candidates (Settings → Playback).
6. Each attempt: `engine.load()` with a timeout. Failures are classified, recorded in failure history and the next candidate is tried.
7. On success the player UI shows controls; progress is written to the library every 10 s and on exit.

## Persistence

`createStore({ persist })` writes versioned JSON under `lumio:<key>` in `localStorage` and **re-validates on read** (storage is not trusted either; corrupt data is discarded). Persisted: session (onboarding and setup flags, linked Stremio e-mail — never a password or session key), installed addons (manifests re-validated), library, preferences, recent searches, playback failure history (7-day window). Falls back to memory when storage is unavailable.

## Experience levels & privileged operations

`stores/experience.ts` holds the level (Standard default) and an optional salted SHA-256 PIN hash. Privileged actions call `requireLevel()` inside the action, so a hidden screen reached by URL or a future remote command still cannot perform them. Screens additionally check the level to show an explanation instead of the tool. See `docs/UX_ACCESSIBILITY.md`.

## Localisation

Every user-facing string goes through `t()`/`useT()`; the integration layer’s errors and validation messages too. Keys are type-checked; Greek must translate every key (compile error otherwise).

## What is real, simulated and pending

See the README's status table — it is the single source of truth.
