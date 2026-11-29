# Playback engine

## Contracts (`src/playback/types.ts`)

| Type | Purpose |
| --- | --- |
| `PlaybackSource` | What to play: `http`, `hls`, `torrent`, `youtube`, `external`, `usenet`, `mock` |
| `StreamCandidate` | A normalised addon stream: source, label, **declared** quality, web-readiness, bingeGroup |
| `PlaybackCapabilities` | What an engine can play: source kinds, containers (sure / uncertain), codecs, HDR, web-ready requirement, `simulated` flag |
| `PlaybackEngine` | `load / play / pause / seek / setVolume / setMuted / setSubtitleTrack / attach / unload / subscribe` |
| `PlaybackError` | Classified failure (`network`, `source-unavailable`, `unsupported-format`, `decode`, `timeout`, `aborted`, …) and whether another candidate could help |
| `PlaybackAttempt` | One try at one candidate, with outcome and error |
| `PlaybackSessionState` | Phase (`resolving → attempting → active / failed / cancelled`), ranked candidates, attempts, addon errors |

## Pipeline

```
fetchStreams ──► normalizeCandidates ──► rankCandidates ──► attemptOrder ──► engine.load (timeout) ──► active
                 (validate, parse,        (eligibility +        (≤ N eligible,     │ failure: classify,
                  de-duplicate)            score)                 or 1 forced)       │ record history,
                                                                                     └─► next candidate
```

### Normalisation (`normalize.ts`)
Quality is parsed **only** from what the addon sent: `name`, `title`, `description`, `behaviorHints.filename`, `behaviorHints.videoSize`, URL extension. Duplicates (same URL, or same infoHash + fileIdx) keep the first occurrence in addon-priority order.

### Eligibility (`ranking.ts → checkEligibility`)
A candidate is ineligible, with a human-readable reason, when the engine that would play it does not support its source kind (e.g. torrents without a native engine), its container or codec is unsupported, or the addon marks it `notWebReady` and the engine requires web-ready sources (user-configurable). MKV and HEVC in a browser are **eligible but uncertain**.

### Scoring model (`DEFAULT_SCORING`, configurable)
| Signal | Effect |
| --- | --- |
| Source kind | direct HTTP / mock +40, HLS +36, torrent +20, YouTube +5, external −100 |
| Declared resolution | 2160 +40 · 1440 +34 · 1080 +30 · 720 +18 · 480 +8 · unknown +12 · above user max −60 |
| HDR | +8 if supported and preferred; −25 if the engine cannot output HDR |
| Codec / container support | +6 each; uncertain container −8 |
| Audio | Atmos +4, TrueHD/DTS-HD +3, E-AC3 +2 … |
| bingeGroup continuity | +30 when it matches the previous episode's source group |
| CAM / 3D | −80 / −15 |
| Implausibly small file for its resolution | −20 |
| Failure history | −45 × failures (max 3), halving every 6 h |
| Addon priority | −1.5 per position |

Seed counts, provider names and labels are **not** treated as quality guarantees. Ties keep addon order (deterministic).

### Mid-playback monitoring and recovery
The orchestrator subscribes to the engine. While a session is *active*:
- `status: 'error'` with a candidate-specific error → `recover()`;
- buffering longer than `stallTimeoutMs` (30 s) → `recover('timeout')`;
- shorter stalls are counted in `stats` (events, total ms) for Diagnostics.

`recover()` records the failure, releases the engine (`unload`), and starts the next **untried** eligible candidate at the last known position (phase `recovering`, shown to viewers as “Just a moment — reconnecting…”). Each candidate is attempted at most once per session and the session has a hard cap (`maxTotalAttempts`, default 6), so there is no retry loop. `dispose()` removes the engine subscription and timers (lifecycle).

### Language
`parseLanguages()` reads only explicit markers (GREEK/GRE/ELL/Ελληνικά/🇬🇷, ENGLISH/ENG/🇬🇧, MULTI…). With a preferred audio language the score gains +14 for a match, +6 for multi-audio, −10 when only other languages are declared; undeclared is neutral. Subtitle choice is in `tracks.ts` (never substitutes another language silently).

### Orchestration (`orchestrator.ts`)
- Bounded attempts (Settings → Playback → "Sources to try", default 3), per-attempt timeout (20 s).
- Non-candidate-specific errors (e.g. cancellation) stop the loop.
- Failure history is persisted (7 days) and lowers the score of sources that failed recently.
- `playCandidate(id)` powers **Advanced Sources**; the default UX never shows a source list.
- User-facing messages are short and non-technical; addon failures are summarised.

## Engines

| Engine | File | Status |
| --- | --- | --- |
| `MockPlaybackEngine` | `engines/mockEngine.ts` | **Simulated.** Advances a clock, simulates start-up latency, one buffering stall, and failures requested by `mock://…&fail=<kind>`. Accepts only `mock://` demo sources. The UI shows "Simulated playback — no video is being decoded" whenever it is active. |
| `HtmlVideoEngine` | `engines/htmlVideoEngine.ts` | **Real for direct HTTP(S)** sources the browser can decode (MP4/WebM; HLS only where natively supported, e.g. Safari). Maps `MediaError` codes to `PlaybackError`. Loads WebVTT/SRT subtitles. Cannot send custom headers (`proxyHeaders`) and cannot play torrents. |
| `RoutingEngine` | `engines/routingEngine.ts` | Delegates by source kind; ranking uses the capabilities of the delegate that would play each candidate. |
| `NativeBridgeEngine` | `engines/nativeBridgeEngine.ts` | **Implemented and unit-tested against a fake host** (`test/unit/native-bridge.test.ts`): protocol-version check, capability validation, load confirmed only by the host, abort, error mapping, mid-play recovery through Smart Play, audio tracks, sink restore. Used automatically when `window.LumioNative` exists. |
| Android Media3 player | `android/app/…/playback/Media3Player.kt` | **Source written, not compiled or run** (no Android SDK here). HTTP(S)/HLS, MKV/HEVC/HDR as reported by the device, audio-track selection, addon subtitles. |
| Native torrent engine | — | **Not implemented.** Options evaluated in `ANDROID_TV.md`. |

LUMIO does **not** fake torrent support: torrent candidates are always listed as ineligible with the reason "Torrent sources need a native streaming engine".

## Audio tracks
Engines that can read a stream's audio tracks fill `EngineState.audioTracks` (the native player does; the browser `<video>` engine cannot). `pickAudioTrack` (`tracks.ts`) selects the preferred audio language once per source; if the stream declares languages but not the preferred one, the player says so. Subtitles & audio lists the tracks for manual choice.

## Player UI (`features/playback/PlayerScreen.tsx`)
Play/pause, ±10 s, seek bar (D-pad Left/Right), volume and mute, subtitles menu, Advanced Sources, next episode with an "Up next" countdown, fullscreen, auto-hiding controls, loading/buffering/error states. TV conventions: with controls hidden, Left/Right seek directly and any other key reveals the controls; Space / media keys play-pause; Back exits.

## Tests
`test/unit/ranking.test.ts`, `test/unit/orchestrator.test.ts` (scripted engines: success, fallback, max attempts, timeout, non-specific errors, history, no-streams vs no-eligible, cancellation, manual choice, mock engine) and the e2e test that plays a demo title whose best source fails by design and verifies the fallback.
