# LUMIO — Android TV host app

> **Status: source written, NOT yet built or run.** This environment has no Android SDK and no
> network access to download Gradle, the Android Gradle Plugin or Media3. The Kotlin sources pass
> a syntax check with the Kotlin 2.0.21 compiler, but they have **not** been compiled against the
> Android SDK, and nothing here has run on a device. Expect small compile fixes on first build.

What it is: a thin native shell around the LUMIO web app.

```
MainActivity            WebView (WebViewAssetLoader, https://appassets.androidplatform.net)
 ├─ WebView version gate     Chromium < 88 → localized "update Android System WebView" dialog
 ├─ Back key                 asks the page (window.__lumioHandleBack); closes the app only on Home
 ├─ LumioBridge              window.LumioNative, bridge protocol v1 (mirror of
 │                           src/playback/engines/nativeBridgeEngine.ts)
 └─ Media3Player             ExoPlayer → SurfaceView behind the transparent WebView
                             HTTP(S) + HLS, MKV/MP4/WebM/TS, codecs from MediaCodecList,
                             HDR from Display.getHdrCapabilities, audio-track list + selection,
                             addon subtitles (WebVTT/SRT) drawn by a SubtitleView,
                             Media3 error codes → LUMIO error kinds (drives Smart Play fallback)
```

Not included: torrent playback (no torrent engine; the bridge refuses torrent loads and does not
declare them), `proxyHeaders`, DASH, audio passthrough settings, account storage.

## Build (on your Mac)

1. Install Android Studio (Ladybug or newer) with SDK 35.
2. In the repository root: `npm install && npm run build` (creates `dist/`).
3. Open `android/` in Android Studio, or run `./gradlew assembleDebug` inside `android/`.
   The `copyWebBundle` task copies `../dist` into `app/src/main/assets/web/` before every build.
4. Install on the box: `adb connect <box-ip> && adb install app/build/outputs/apk/debug/app-debug.apk`.

## Files

```
settings.gradle.kts, build.gradle.kts, gradle.properties, gradlew, gradle/wrapper/   Gradle 8.11.1
app/build.gradle.kts                    AGP 8.7.3, Kotlin 2.0.21, Media3 1.5.1, minSdk 23, targetSdk 35
app/src/main/AndroidManifest.xml        Leanback launcher, banner, no backup
app/src/main/java/app/lumio/tv/
  MainActivity.kt
  bridge/LumioBridge.kt
  playback/Media3Player.kt
app/src/main/res/                       layout, strings (en + el), theme, 320×180 banner
```

Performance (see `../docs/PERFORMANCE.md`): `DeviceProfile.kt` reports RAM, low-RAM flag,
memory class, cores, refresh rates and hardware decode limits to the page; one ExoPlayer is
reused for the whole session with decoder fallback and tier-sized buffers; `onTrimMemory`
frees resources; a killed WebView renderer restarts the Activity; JankStats counts frames.
`benchmark/` holds Macrobenchmarks (start-up cold/warm/hot, D-pad browsing) —
run with `./gradlew :benchmark:connectedBenchmarkAndroidTest`. Not yet built or run.

See `../docs/ANDROID_TV.md` for the device checklist.

## Launcher Mode

LUMIO can be the device's home screen (optional, off by default). See [docs/LUMIO_LAUNCHER_MODE.md](../docs/LUMIO_LAUNCHER_MODE.md) and [docs/LUMIO_DEVICE_COMPATIBILITY.md](../docs/LUMIO_DEVICE_COMPATIBILITY.md).
