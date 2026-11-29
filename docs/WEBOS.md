# LG webOS TV

LUMIO runs on LG webOS TVs as a packaged web app. It is the same app as on Android TV, with a
small platform layer and its own build.

## Build and install (Mac)

**One-time setup:**

1. **On the TV:** install **Developer Mode** from the LG Content Store and sign in with an LG
   developer account (free, created at webostv.developer.lge.com). Turn **Dev Mode Status** on,
   which restarts the TV. Then turn **Key Server** on, and note the TV's **IP address** and
   **passphrase** shown in the app.
2. **On the Mac:** install LG's command-line tools:
   ```
   npm install -g @webos-tools/cli
   ```
3. **Register the TV:**
   ```
   ares-setup-device
   ```
   Choose *add*, then enter: name `tv`, the TV's IP address, port `9922`, user `prisoner`.
4. **Get the TV's key:**
   ```
   ares-novacom --device tv --getkey
   ```
   Type the passphrase from the Developer Mode app.

**Each new version:**
```
npm run build:webos                  # → dist-webos/
ares-package dist-webos              # → app.lumio.tv_0.1.0_all.ipk
ares-install --device tv app.lumio.tv_0.1.0_all.ipk
ares-launch --device tv app.lumio.tv
```
LUMIO then appears among the TV's apps. The Developer Mode session lasts 50 hours; extend it in
the Developer Mode app, otherwise developer apps are removed. To publish in the LG Content Store
instead, LG's own review is needed.

## What is different on webOS

| Area | webOS behaviour | Where |
| --- | --- | --- |
| Build | One classic script (no ES modules, no code splitting), because webOS loads apps from the file system, where module scripts are refused. JavaScript is lowered to Chromium 79; the CSP also allows `file:` | `scripts/build-webos.mjs`, `webos/appinfo.json` |
| Remote | Back (key 461) goes back; on the Home root it closes the app (`disableBackHistoryAPI`). Play, pause, stop, rewind and fast-forward keys work in the player | `src/platform/platform.ts`, `focusManager.ts` |
| Magic Remote | Pointing at an item focuses it (the same focus as the arrows); OK or a click activates it | `focusManager.ts` |
| Playback | The TV's own player through `<video>` (hardware decoders): MP4, MKV, MPEG-TS, HLS, H.264, HEVC and HDR10, so sources need not be "web-ready". Torrents are not supported (no streaming engine), the same as before | `htmlVideoEngine.ts` |
| Audio language | `video.audioTracks`, where the TV exposes it: English-first choice and switching in place | `htmlVideoEngine.ts` |
| Subtitles | WebVTT/SRT from addons, with LUMIO's size, position and look | `htmlVideoEngine.ts` |
| Trailers | No automatic trailers on Home: YouTube's embedded player refuses apps loaded from the file system. The title page's **Trailer** button opens the TV's YouTube app (`youtube.leanback.v4`) | `features/trailers` |
| Voice | Reported as unavailable; typing and the ready-made choices work. LG does not offer third-party apps a documented speech API | `services/voice` |
| Intro | The same film, played as an animated image (`media/lumio-intro.webp`) with its sound track (`.m4a`). The TV's video player is not used at start-up: on a real TV it showed black and never reported the end. It starts only after LG's launch screen has gone (page loaded + 0.7 s); the launch screen itself is plain black. The app is never held behind the intro for more than 15 s | `brand/StartupIntro.tsx`, `webos/splash.png` |
| Older TV browsers | webOS 22 runs Chromium 87, which lacks CSS `aspect-ratio`. `styles/compat.css` gives posters, pictures and thumbnails their proportions another way (seen on a real TV: uneven posters and titles running over each other) | `styles/compat.css`, `.card__title` |
| Crash screen | If anything crashes, a message with a Restart button appears instead of a black screen | `app/CrashScreen.tsx` |

## Verified so far

- **Tested here:** the build starts from `file://` in Chrome with a webOS user agent, with no CSP
  violations and no errors. The intro film plays, the language and demo setup works, and the LG
  Back key goes back and then closes the app at the Home root. Pointing focuses items. This is
  an e2e test.
- **Unit-tested:** platform detection, LG key names, the luna call and the YouTube-app launch,
  against a fake bridge.

## To verify on the TV

- Sign-in with Stremio (QR and e-mail). On Android these requests go through the native app;
  on webOS they are made directly, which works only if Stremio's servers allow them (CORS).
- Playback of real debrid sources (MKV/HEVC), `audioTracks` support, and subtitle position.
- Audio switching through `luna://com.webos.media/selectTrack`: that the language heard changes and
  "Playing:" matches it. If it doesn't, the TV's pipeline ignores both routes for that file.
- The intro film's sound.
- The Trailer button opening YouTube.
- Performance on the TV model, and the look on webOS versions older than webOS 22 (2022).


## Trailers on webOS

LUMIO on the TV runs from local files (`file://`). Such pages send YouTube no Referer, and
YouTube's embedded player refuses to play without one (error 153). So on webOS the trailer goes
through LUMIO's trailer page, `docs/player/trailer.html`, published with GitHub Pages at
`https://kleanthis1996.github.io/lumio/player/trailer.html`. It is an ordinary https page: it
shows YouTube's official embedded player for one video id and relays only the player's state and
play/pause (checked in `test/unit/refinement.test.ts`). It accepts only a YouTube video id.

One-time setup: GitHub → repository → Settings → Pages → Source "Deploy from a branch",
Branch `main`, folder `/docs` → Save. (`docs/.nojekyll` serves the files as they are.)
Until the page is online, or if YouTube refuses a video, the trailer opens in the TV's YouTube
app instead.
