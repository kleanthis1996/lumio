# Performance, lightweight architecture & device compatibility

LUMIO targets the whole Android TV range: old and entry-level boxes, Xiaomi boxes, Google TV
devices, Smart TVs and fast boxes. **No single device defines the design.** The Xiaomi Mi Box S
is one test device among several (see the matrix below).

Principle: every device gets the complete LUMIO experience. Device capability changes only
*how much work LUMIO does at once*: image sizes, cards per row, parallel requests, decorative
effects and buffer sizes. Features, layout and focus visibility never change.

## 1. Device capability detection

`src/performance/profile.ts`, applied by `src/stores/performance.ts` before the first render.

| Signal | Android host (`LumioNative.getDeviceProfile`, `DeviceProfile.kt`) | Browser fallback |
| --- | --- | --- |
| RAM | `ActivityManager.MemoryInfo.totalMem` | `navigator.deviceMemory` (rounded, max 8) |
| Low-RAM device | `ActivityManager.isLowRamDevice()` | — |
| App memory budget | `ActivityManager.memoryClass` | — |
| CPU cores | `Runtime.availableProcessors()` | `navigator.hardwareConcurrency` |
| Display refresh rates | `Display.getSupportedModes()` | measured once from 24 animation frames at idle |
| Hardware video decoding | `MediaCodecList`: hardware decoders, max height | — |
| Video codecs / HDR | `MediaCodecList`, `Display.getHdrCapabilities()` (player capabilities) | `<video>.canPlayType` |
| Data saver | — | `navigator.connection.saveData` |

**Tiers** (`classifyDevice`, mirrored in `DeviceProfile.tier`):
- **low:** low-RAM flag, or ≤ 1.5 GB RAM, or app budget ≤ 128 MB, or ≤ 2 cores, or data saver;
- **high:** ≥ 4 GB, ≥ 6 cores and app budget ≥ 256 MB;
- **mid:** everything else, including devices that report nothing (missing information never lowers a device).

**Effective tier** = the detected tier, then:
- lowered for the session after **sustained slow frames**: 3 of the last 5 one-second samples, taken only after remote-control input, had more than 25% frames over two frame budgets;
- lowered after an **Android memory-pressure** signal (`onTrimMemory`);
- then the user's choice in *Settings → Display → Performance*: **Automatic** (default), **Lighter** or **Richer**. Memory pressure overrides even "Richer", so the OS does not kill the app.

Diagnostics (Advanced) shows the following:
- the tier and the reasons for it;
- every signal above;
- time to first usable screen;
- long main-thread tasks;
- slow-frame bursts;
- low-memory signals;
- the catalog request queue and the cache size;
- on Android, JankStats frame counts.

## 2. What adapts (`src/performance/budget.ts`)

| | low | mid | high |
| --- | --- | --- | --- |
| Max poster width (device px) | 185 | 342 | 500 |
| Max backdrop width | 1280 | 1920 | 3840 |
| Cards loaded eagerly per row (high priority) | 4 | 6 | 8 |
| Home rows loading immediately (others: when within one screen) | 2 | 4 | 6 |
| Cards rendered per row (grows as focus nears the end) | 14 | 24 | 40 |
| Parallel catalog requests (all addons) | 2 | 4 | 6 |
| Idle cached responses kept | 30 | 80 | 160 |
| Effects (`html[data-effects]`, `styles/performance.css`) | minimal | standard | rich |
| Prefetch rarely used screens at idle | no | yes | yes |
| Media3 buffer (min/max s, byte cap) | 15/30 s, 32 MB | 20/45 s, 64 MB | 30/60 s |

Effects levels:
- **rich:** everything in the design.
- **standard:** no backdrop blur, no looping decorations (Ken Burns, shimmer, logo halo).
- **minimal:** also no large soft shadows and no entrance animations, and transitions shortened to 120–160 ms. The focus ring stays fully visible.

"Reduce motion" (Settings) still removes all motion on any tier.

## 3. Lightweight architecture

- **Runtime dependencies:** `react` and `react-dom` only. Everything else (store, router, data cache, focus engine, i18n, request limiter) is small first-party code, with no state, query, router or animation libraries.
- **Android:**
  - `androidx.webkit` provides the secure asset loader and the WebView version check;
  - `media3-exoplayer` and `-exoplayer-hls` are the player;
  - `media3-ui` provides only `SubtitleView`;
  - `metrics-performance` (JankStats) measures frames;
  - `profileinstaller` enables baseline-profile compilation;
  - `core-ktx` and `activity-ktx` are the platform helpers.
- **Bundle:**
  - Greek strings are emitted as UTF-8, not `\u` escapes, which saves about 50 kB;
  - Settings, Addons, LUMIO AI and Diagnostics are separate chunks loaded on first use (from local app files on TV), and start-up chunks are `modulepreload`ed.
  - Current production build: **440 kB of JS at start-up (143 kB gzip), 40 kB on demand, 51 kB CSS**. Before this work: 512 kB, all at start-up.
- **Background work:**
  - no polling or permanent animation loop;
  - frame sampling runs only for about 1 s after input, at most once every 3 s;
  - native player state is sent to the page only while playing (2×/s) and on changes;
  - JankStats counts are pulled by Diagnostics, never pushed.

## 4. Start-up and navigation

- **First screen:** the first usable screen never waits for addons, catalogs, posters, AI or fonts:
  - addon manifests revalidate in the background;
  - web fonts get at most 600 ms;
  - the 1.1 s brand intro plays only on the very first launch.
- **Order of requests:**
  - the hero's catalog request has top priority;
  - Home rows start in screen order through the shared limiter;
  - rows further down start only as they approach the screen;
  - cancelled requests are removed from the queue before they start.
- **Back from Details:** the row and the card being restored are always rendered and loaded first.
- **Measurement:** `performance.mark('lumio:first-usable')` is set at the first frame after boot in which an element holds remote focus.

## 5. Memory

- **Artwork:**
  - sized to its on-screen width × device pixel ratio, capped by tier;
  - TMDB and Metahub size variants are used, and other hosts are never guessed;
  - lazy loading, async decode, eager loading only for the first cards.
- **DOM:** per-row windowing means a 100-item catalog never puts 100 cards in the DOM.
- **Data cache:**
  - idle cached data is capped per tier;
  - it is trimmed by half when the app goes to the background, and fully on critical memory pressure.
- **Android:**
  - `onTrimMemory` frees the idle ExoPlayer and tells the page to trim;
  - if the WebView renderer is killed (`onRenderProcessGone`), the Activity restarts cleanly instead of crashing.
- **Playback:**
  - one ExoPlayer for the whole session, reused across sources and Smart Play fallbacks;
  - `release()` only on destroy.

## 6. Playback (Media3)

- **Decoding:**
  - hardware decoders first (Media3 default ordering);
  - `setEnableDecoderFallback(true)` retries another decoder before Smart Play changes source;
  - FFmpeg extension renderers are off.
- **Sources:** capabilities (codecs, HDR, maximum hardware decode height) come from the device, so the ranking never picks a stream the device cannot decode.
- **Buffers:** sized per tier (table above).
- **Separation from the UI:** playback runs in ExoPlayer's own threads, independent of WebView rendering; the web layer only draws controls.

## 7. Lab measurements (web layer, simulated tiers)

`npm run build && npm run perf` (`test/perf/run.mjs`) runs the production build in headless Chrome with DevTools CPU throttling. The device reports the memory and core count of each tier, and a fixture addon serves 6 catalogs × 100 items with 250 ms latency and per-item posters. The script also checks regression guards (tier detection, request cap, DOM reduction, start-up) and fails if one breaks.

**These are lab numbers from one cloud machine, not Android TV measurements.** They show the relative effect of adaptation. They are not real-device baselines.

Measured 2026-11-29, **median of 3 runs** per profile:

| Profile | Tier / effects | Cold start → usable | Warm start | Input → frame p50 / p95 | Slow frames | DOM nodes (start → after browsing) | Catalog requests at start (peak parallel) | Posters at start |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Low-end (1 GB, 2 cores, CPU ÷6) | low/minimal | 857 ms | 700 ms | 35 / 64 ms | 3.3% | 619 → 1361 | 4 (2) | 34 |
| Mid-range (2 GB, 4 cores, CPU ÷3) | mid/standard | 654 ms | 552 ms | 30 / 65 ms | 2.9% | 939 → 2241 | 4 (4) | 36 |
| High-end (8 GB, 8 cores, CPU ÷1) | high/rich | 434 ms | 423 ms | 24 / 33 ms | 0% | 2077 → 2817 | 6 (6) | 54 |
| Low-end, adaptation off (forced "Richer") | high/rich | 998 ms | 1133 ms | 64 / 90 ms | 14.6% | 2077 → 2817 | 6 (6) | 54 |

On the same simulated low-end device, adaptation:
- roughly halved the input-to-frame latency (p50: 64 → 35 ms);
- cut slow frames during browsing from 14.6% to 3.3%;
- cut the DOM at start by 70%.

Start-up times vary by ±30% between single runs on this machine, so they are reported as medians and are not used as a regression guard. The JS heap stayed at about 5 MB in all profiles.

## 8. Device compatibility & performance test matrix (to be filled on hardware)

Minimum: one device per row. Record each result in `docs/perf-baselines/<device>.md` with the build version.

| Tier | Example devices (to choose) | Android / API | RAM | Display |
| --- | --- | --- | --- | --- |
| low | 1 GB Android TV stick / older box | 7–9 (24–28) | 1 GB | 1080p60 |
| low/mid | Xiaomi Mi Box S | 9 (28) | 2 GB | 4K60 |
| mid | Chromecast with Google TV (HD) | 12+ (31+) | 1.5–2 GB | 1080p60 |
| mid | Android Smart TV (e.g. a mid-range Sony/TCL/Philips set) | 10–12 | 2–3 GB | 4K50/60 |
| high | Chromecast with Google TV 4K / Google TV Streamer | 12–14 | 2–4 GB | 4K60, HDR |
| high | Nvidia Shield TV (Pro) | 11 (30) | 2–3 GB | 4K60, HDR |

Also vary: 50 Hz vs 60 Hz output, 1080p vs 4K output, Wi-Fi vs Ethernet, slow addons.

**Targets per tier.** These are initial targets, to be validated and revised from real baselines. They are not promises.

| Metric | low | mid | high | Tool |
| --- | --- | --- | --- | --- |
| Cold start → first usable screen | ≤ 3.0 s | ≤ 2.0 s | ≤ 1.5 s | Macrobenchmark `coldStartup` + `lumio:first-usable` |
| Warm start | ≤ 1.5 s | ≤ 1.0 s | ≤ 0.7 s | `warmStartup` |
| D-pad → visible focus change | p95 ≤ 150 ms | p95 ≤ 100 ms | p95 ≤ 70 ms | Perfetto input events, JankStats |
| Janky frames while browsing Home | ≤ 10% | ≤ 5% | ≤ 2% | `browseHome` FrameTimingMetric, JankStats |
| Peak app memory (PSS) on Home | ≤ 250 MB | ≤ 350 MB | ≤ 450 MB | `MemoryUsageMetric`, `dumpsys meminfo app.lumio.tv` |
| Playback start (direct HTTP, good network) | ≤ 4 s | ≤ 3 s | ≤ 2 s | Diagnostics "Time to start" |
| 2-hour session | no crash or ANR, memory flat ±10% | ← | ← | Android vitals / logcat, `dumpsys meminfo` every 15 min |

**Tools:**
- `android/benchmark` (Macrobenchmark): cold, warm and hot start-up, and D-pad browsing with frame timing and memory;
- Android Studio Profiler (CPU, memory, network);
- Perfetto (`adb shell perfetto` or ui.perfetto.dev) for frame and input traces, including the WebView renderer;
- JankStats counts in Diagnostics;
- `adb shell dumpsys gfxinfo app.lumio.tv` and `dumpsys meminfo app.lumio.tv`;
- Chrome DevTools remote debugging of the WebView (`chrome://inspect`) for the web layer.

## 9. Status

- **Implemented and tested here:**
  - detection, tiers, budgets, effects levels, user override;
  - jank-driven and memory-driven downgrade logic;
  - artwork sizing, request limiter, deferred rows, row windowing, cache caps;
  - code splitting, faster boot, start-up mark.

  Covered by unit tests, the end-to-end suite and the lab measurements above.
- **Written, NOT built or run (no Android SDK here):**
  - `DeviceProfile.kt`;
  - memory-pressure forwarding;
  - single-instance player with decoder fallback and tiered buffers;
  - renderer-crash recovery;
  - JankStats;
  - the Macrobenchmark module.
- **Not done yet:**
  - real-device baselines (section 8);
  - a baseline profile (generate with Macrobenchmark `BaselineProfileRule` once the app builds);
  - self-hosting Manrope, so the TV makes no font request.

LUMIO cannot promise zero lag on every device and network. The goal is to remove avoidable bottlenecks and to measure on each supported tier.
