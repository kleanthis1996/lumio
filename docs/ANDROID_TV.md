# Android TV

**Status: preparation only.** No native Android app has been built or tested. `android/` contains interface sketches and this plan.

## Remote navigation (already working on desktop)

| Remote | Keyboard | Behaviour |
| --- | --- | --- |
| D-pad | Arrow keys | Spatial navigation (rows, zones, memory) |
| OK | Enter | Activate |
| Back | Escape / Backspace | Close modal → exit player → previous screen |
| Play/Pause | Space, MediaPlayPause | In player |
| FF / REW | MediaFastForward / MediaRewind | ±30 s in player |

Android TV delivers these as `KeyEvent`s; in a WebView they arrive as the same DOM `key` values (`ArrowUp`, `Enter`, `GoBack`/`BrowserBack` for Back, `MediaPlayPause`). The focus manager already handles `GoBack`/`BrowserBack`. Verify on device that Back reaches the page (override `onBackPressed`/`OnBackPressedCallback` to forward it if not).

Desktop tools: **Settings → Appearance → TV preview** (1920×1080 / 3840×2160 fixed canvas, or Fit window) and the **developer remote** overlay (on by default in dev builds).

## Architecture

> The host app source is in `android/` (see `android/README.md`). **It has not been compiled or
> run yet** — there is no Android SDK in the environment it was written in. The web side of the
> bridge is implemented and unit-tested against a fake host.

```
android/app
 ├─ MainActivity (Leanback launcher, TV banner, WebView ≥ 88 gate, Back → page)
 ├─ WebView host (LUMIO bundle from assets via WebViewAssetLoader, https origin)
 │    └─ LumioBridge = window.LumioNative (protocol v1; events → window.__lumioNativeEvent)
 ├─ Media3Player (ExoPlayer: HTTP(S), HLS, MKV, HEVC/HDR via MediaCodec; SurfaceView behind the WebView)
 ├─ TorrentStreamingService (not implemented; options below) → local HTTP URL → Media3
 └─ SecureStore (Android Keystore) for a future account auth key (not implemented)
```

**Why WebView + native player:** the whole UI, navigation and integration layer is reused as-is; only the engine changes. `src/stores/playback.ts` checks for `window.LumioNative` at start-up: when a compatible bridge is present, `NativeBridgeEngine` (`src/playback/engines/nativeBridgeEngine.ts`) replaces the browser `<video>` engine and declares what the box really supports (MKV, HEVC, HDR, `requiresWebReady: false`; `torrent` is not declared because there is no torrent engine). Ranking judges each candidate against the engine that will play it, so nothing else in Smart Play changes.

### Bridge protocol v1

| Direction | Message |
| --- | --- |
| page → host | `protocolVersion()`, `getCapabilities()` (JSON), `load(requestId, payloadJson)`, `play`, `pause`, `seek(s)`, `setVolume(0–1)`, `setMuted`, `setSubtitleTrack(url, lang)`, `setAudioTrack(id)`, `unload`, `release` |
| host → page | `loaded{requestId,duration}`, `loadError{requestId,kind,message}`, `state{status,position,duration,buffered,volume,muted}`, `error{kind,message,recoverable}`, `tracks{audio:[{id,language,label,channels,selected}]}` |
| page → host (optional) | `getDeviceProfile()`, `getFrameStats()`, `stremioApi(requestId, method, bodyJson)` |
| host → page | `window.__lumioNativeAppEvent(json)`: `memory{level}`, `api{requestId,status,body}` |
| host → page | `window.__lumioHandleBack()` → `true` if the page handled Back, `false` on the Home root |

Both sides validate everything they receive: unknown kinds, statuses and codecs are ignored; the host refuses non-http(s) URLs and torrent loads; the page refuses a bridge with another protocol version. Error messages carry Media3 error-code names only — never URLs, which may contain addon keys. While native video plays, the page sets `html[data-native-video=true]` and turns its backgrounds transparent so the SurfaceView shows through under LUMIO's own controls.

Alternative: a fully native Compose-for-TV UI reusing stremio-core via JNI. Higher effort; consider only if WebView performance on low-end boxes is insufficient.

## Media3 integration (written; not yet built — see android/README.md)

1. `androidx.media3:media3-exoplayer`, `-exoplayer-hls`, `-exoplayer-dash`, `-ui` (or custom surface), `-datasource-okhttp` for `proxyHeaders` support.
2. Render video in a `SurfaceView` *behind* a transparent WebView, so LUMIO's player chrome stays in HTML.
3. Map `Player.Listener` events to `EngineState` (`STATE_BUFFERING` → buffering, `onPlayerError` codes → `PlaybackError` kinds: `ERROR_CODE_IO_*` → network, `ERROR_CODE_DECODING_*` → decode, `ERROR_CODE_PARSING_*`/`DECODER_INIT_FAILED` → unsupported-format).
4. Report real capabilities from `MediaCodecList` (HEVC, AV1, Dolby Vision profiles) and `Display.getHdrCapabilities()`.
5. Subtitles: `MediaItem.SubtitleConfiguration` for addon subtitle URLs.
6. Audio passthrough (AC3/E-AC3/DTS/TrueHD) via `AudioCapabilities` where the box supports it.

## Torrent engine options (to evaluate separately)

| Option | Notes |
| --- | --- |
| Stremio's streaming server (`server.js`, Node) | What Stremio uses; would require bundling Node on Android (e.g. nodejs-mobile). Check licence terms of the server build before redistribution. |
| libtorrent (Rasterbar) via `jlibtorrent` / `libtorrent4j` | Mature C++ library with Android bindings; implement sequential download + local HTTP range server feeding Media3. |
| TorrServer (Go) | Purpose-built streaming server, Android builds exist; GPL-3.0 — check compatibility with LUMIO's licence. |

Requirements for any choice: sequential/priority piece download, HTTP range serving on `127.0.0.1`, cache limits, cleanup, battery/thermal behaviour on TV boxes, and clear user-facing controls. LUMIO must only be used with content users are authorised to access.

## Android 9 (API 28) and the Xiaomi Mi Box S

The Mi Box S is one test device in the matrix in `PERFORMANCE.md`; it does not define the performance design.

Not yet tested on a device. What is prepared:
- Web bundle targets **Chromium 88+** (`scripts/build.mjs`, `vite.config.ts`). The UI uses CSS `aspect-ratio`, flex `gap`, `:focus-visible` and `inset`, all available from Chromium 88. `structuredClone` and other newer APIs are avoided.
- Android TV 9 ships an **updatable Android System WebView** (Play Store). `MainActivity` checks `WebViewCompat.getCurrentWebViewPackage().versionName` at start-up and shows a localized (Greek/English) “please update Android System WebView” dialog below 88.
- `crypto.subtle` (PIN) requires a secure context: load the UI through `WebViewAssetLoader` (https://appassets.androidplatform.net/…), not `file://`.
- Memory: the Mi Box S has 2 GB RAM. Keep `android:largeHeap="false"`, verify poster grids (lazy images, decode async) and the remote-data cache (5-minute GC) under `adb shell dumpsys meminfo`.

Device checklist (Mi Box S, Android 9):
1. D-pad: focus visible from 3 m at 1080p and 4K output; Back key reaches the page (implemented in `MainActivity.dispatchKeyEvent` → `window.__lumioHandleBack()`; web side e2e-tested) and closes the app only from Home.
2. Greek text rendering: confirm the self-hosted Manrope build includes the Greek subset; otherwise the system fallback font is used.
3. Onboarding language suggestion from `navigator.languages` with the box set to Ελληνικά.
4. Text sizes Large / Extra large at 1080p and 4K.
5. Media3: H.264/HEVC/VP9 hardware decoding, HDR10 passthrough on HDR TVs, AC3/E-AC3 passthrough, MKV.
6. Smart Play fallback and mid-play recovery with real network drops (unplug Ethernet / toggle Wi-Fi).
7. Resume after the box sleeps or the Home button is pressed (`visibilitychange` pauses and saves the exact position; `pagehide` releases the player; progress is also saved every 10 s).
8. Audio-track switching: a stream with Greek + English audio picks the preferred language automatically and lists both in Subtitles & audio.

## Packaging plan

- `minSdk 23` (Media3 requirement is 21; WebView quality is better ≥ 23), `targetSdk` current.
- Manifest: `android.software.leanback` (required=false for phone builds), `android.hardware.touchscreen` required=false, `LEANBACK_LAUNCHER` intent, 320×180 banner.
- The production web build (`npm run build`) is copied into `app/src/main/assets/web/` by the Gradle task `copyWebBundle`. Still to do: self-host Manrope (no Google Fonts request on TV).
- Load via `WebViewAssetLoader` (https origin, so `localStorage` and `fetch` work normally).
- Release: App Bundle, R8, signing via Play App Signing or sideload APK for boxes without Play.

## What to test on a real box
D-pad focus visibility at 3 m, overscan/safe areas, Back handling, 4K UI scaling, WebView memory on 2 GB devices, Media3 decoding of MKV/HEVC/HDR, audio passthrough, subtitle rendering, resume after sleep.

Added with the brand and experience refinement (each one still needs to be checked on the box):

- **Startup sound:** does it play on a normal launch? WebView audio without a tap depends on `mediaPlaybackRequiresUserGesture = false`. If audio is refused, the intro plays silently.
- **Long press of OK** on the Continue card opens the menu (650 ms). A short press resumes playback.
- **Voice:** pressing "Speak" asks for the microphone permission once, then the system recogniser listens in Greek or English. Check this with a remote that has a microphone. Some boxes have no recognition service; there LUMIO shows "Voice isn't available" and offers typing.
- **Trailers:** after 5 s on the Home hero, a title with a Cinemeta trailer plays it through YouTube's embedded player. Check sound, that it stops on any key press, and that memory stays stable on 2 GB boxes.
- **New icon and banner** in the launcher. API 24+ shows the gradient version; API 23 shows the flat one.

## Voice input (Android)

`voice/SpeechInput.kt` wraps `SpeechRecognizer` and sends `{"type":"speech","state",…}` app events
(`listening`, `processing`, `partial`, `final`, `error`, `end`). The bridge methods are
`speechAvailable()`, `startSpeech(lang)` and `stopSpeech()`. They are optional in protocol v1, so
older hosts simply report that voice is unavailable. Permissions:

- `RECORD_AUDIO` is requested at runtime, the first time the user presses "Speak".
- The microphone is `required="false"`, so boxes without one can still install the app.
- A `<queries>` entry for `RecognitionService` is declared for Android 11 and later.
