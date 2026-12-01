# LUMIO for iPhone and iPad

The iOS app lives in `ios/` (SwiftUI, iOS 17 or later, iPhone and iPad). It uses the same
LUMIO cloud as the TVs and runs the TVs' own source-selection rules (`src/core`, bundled into
`ios/LUMIO/Core/lumio-core.js` by `npm run build:core`) in JavaScriptCore.

## What this first version does

- Sign in with a Stremio account (e-mail and password). The password goes only to Stremio, once;
  the Stremio session is used to load the addons and sign in to the LUMIO cloud, then logged out.
- "Who's watching?" with the same profiles as the TVs (up to 6).
- Home: Continue Watching, My List and the rows of the account's addons.
- Title page: play, resume, start from the beginning, My List, seasons and episodes.
- Playback with Apple's player: LUMIO asks the addons, the shared rules choose the best version
  this device can open, and the next one is tried automatically if one does not start. Audio:
  Greek when chosen, otherwise the original language (when the metadata states it), then
  English; commentary tracks are not chosen.
- My List, Continue Watching, progress and the audio choice sync with the TVs per profile.
- Greek and English.

## Look

Night-sky background, the original LUMIO logo (symbol and wordmark from `public/brand`, also the
app icon), a floating tab bar (Home, Discover, Search, My List, Profile), a banner on Home with
each film's own title logo, and glass panels in Settings. All pictures are the titles' real
artwork from the addons; cast members are shown by name (the addons give no photos).

## Not in this version (not hidden, not faked)

- MKV files: Apple's player can't open them. They need the MKV engine (next step, after the
  licence check). Until then the app says so when a title only has MKV versions.
- Subtitles from subtitle addons (subtitles inside the video are shown by Apple's player menu).
- Cast to the TV, torrents, the QR sign-in, plain-http (home network) addons.

## Running it on your iPad

1. Install **Xcode** from the Mac App Store, open it once and let it install the iOS parts.
2. Xcode → Settings → Accounts → **+** → Apple ID: sign in with your Apple ID.
3. Open `~/Documents/lumio/ios/LUMIO.xcodeproj`.
4. Click **LUMIO** at the top of the left column → target **LUMIO** → **Signing & Capabilities** →
   **Team**: choose your name (Personal Team). If Xcode says the bundle identifier is taken,
   change it to `app.lumio.ios.<yourname>`.
5. Connect the iPad with a cable and unlock it; tap **Trust** on the iPad.
   On the iPad: Settings → Privacy & Security → **Developer Mode** → On (the iPad restarts).
6. In Xcode's top bar choose your iPad as the device and press **▶** (or ⌘R).
7. The first time: on the iPad, Settings → General → VPN & Device Management → your Apple ID →
   **Trust**. Then open LUMIO.

With a free Apple ID the app keeps working for 7 days; then connect the iPad and press ▶ again.
TestFlight (no 7-day limit, no cable) needs the paid Apple Developer Program.

## How it is built

| Folder | What |
| --- | --- |
| `ios/LUMIO/App` | App entry, `AppModel` (sign-in state, profile, library, sync) |
| `ios/LUMIO/Stremio` | Stremio sign-in, addon models, addon requests |
| `ios/LUMIO/Cloud` | LUMIO cloud client; library rules and newest-wins sync (as `src/cloud/librarySync.ts`) |
| `ios/LUMIO/Core` | JavaScriptCore bridge and the bundled shared rules |
| `ios/LUMIO/Playback` | Smart Play with AVPlayer |
| `ios/LUMIO/Views` | Screens |
| `ios/LUMIO/Support` | Design system, Greek/English text, Keychain, URL rules |

Security: the LUMIO session and the addon list (addon links can contain personal keys) are kept
in the Keychain, this device only; other data in Application Support with iOS file protection.
Nothing is logged. Addon replies are read field by field and never run as code.

The project uses Xcode 16+ folder sync: new Swift files added under `ios/LUMIO/` are included
automatically. After changing `src/core`, run `npm run build:core` and commit the updated
`ios/LUMIO/Core/lumio-core.js` (a unit test checks the copy is current).

This build was written without a Mac: the TypeScript side is tested, the Swift code has not
been compiled yet. If Xcode shows errors on the first build, send them and they will be fixed.

## Credits

Profile pictures (same on TVs, iPhone and iPad): Twemoji by Twitter, Inc. and other contributors,
CC BY 4.0 — see `public/avatars/CREDITS.txt`.
