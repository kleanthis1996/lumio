# UX, accessibility & experience levels

**Discover → Select → Press Play → Watch.** Everything below serves that path for viewers of every age, including people who have never used a streaming app.

## Standard mode (default)

| What the viewer sees | What is hidden |
| --- | --- |
| Top bar with text labels: Home · Movies · Series · Discover · LUMIO AI · My List · Search · Settings | Addons, source lists, scores, codecs, protocol names |
| One primary action: **Play** (or **Resume** / **Continue · S1 · E2**) | Manual source selection |
| Plain progress: “Getting it ready…”, “Still working on it…”, “Just a moment — reconnecting…” | “Attempt 2 of 3: LUMIO Demo 1080p” (Advanced only) |
| Plain errors: “This can’t be played right now” + Try again / Back | HTTP codes, addon errors (Advanced only) |
| Settings: Language · Subtitles · Display · Experience level · About | Source, playback, addon, account, diagnostics, storage, PIN, developer |

**Discover** is built for "I don't know what to watch":
- one question ("What are you in the mood for?") answered with large mood tiles, such as Something funny, Action & thrills or With the kids;
- a single Movies / Series choice;
- a **Surprise me** button that opens a well-rated title not yet watched;
- two ready-made rows: Highly rated and New releases;
- a shortcut to LUMIO AI.

Only moods the installed catalogs can serve are shown. A mood opens its matches, best rated first, and the mood is part of the address, so Back returns to the tile. The full catalog filters (collection, genre, sort, text filter) remain in Movies and Series.

Onboarding has two screens:
1. **Language:** the device language is suggested and pre-focused, and the title is shown in both languages.
2. **Stremio account:** a QR code to scan with the phone, or e-mail and password; then a review of the account's addons and **Continue**, which goes straight to Home with the user's own catalogs. The alternatives are **Try with demo content** and **Continue without an account**.

Installs from before this step existed see it once. Standard users never manage addons by hand: they update them from Settings → Stremio account.

## Advanced and Expert

Settings → **Experience level** offers three cards. Raising the level opens an explanation dialog first; if a PIN is set (Settings → Advanced → PIN lock) the on-screen number pad asks for it. Lowering never needs the PIN.

- **Advanced** adds: Source preferences (max quality, attempts, HDR, web-ready filter, *choose the source myself*, demo library), Playback (autoplay, decoding/buffering — explained as browser-managed on desktop), Addon Manager, Account & sync (explains it is pending), Diagnostics (last session, attempts, buffering statistics, addon health), Storage, PIN lock. Details and Player gain a **Sources** button.
- **Expert** adds: candidate score breakdowns and technical stream metadata in Diagnostics, redacted logs, Developer tools (TV preview canvas, on-screen remote).

Hiding UI is not the security boundary: `addonActions.install/remove/setEnabled/move/enableDemo/disableDemo` and `setPin/removePin` call `requireLevel()` themselves; the Addons and Diagnostics routes render a “Available in Advanced mode” screen when reached directly. Changing level never modifies addons, library, preferences or account data (unit- and e2e-tested).

## Language

- Interface: **Ελληνικά** and **English** (`src/i18n`). `en.ts` defines every key; `el.ts` is typed `Record<MessageKey, string>` so a missing Greek string fails the build. A unit test also checks placeholders match, that no Greek string is accidentally left in English, and that every `t('…')` key used in the source exists.
- Plurals via `Intl.PluralRules` (`tp()`), dates via `toLocaleDateString('el-GR' | 'en-GB')`, `<html lang>` follows the choice.
- Genres sent by addons in English (Drama, Sci-Fi…) are shown translated; the value sent back to the addon is unchanged. The demo addon’s catalog names are translated; third-party catalog names and titles/synopses are shown as the addon provides them (content language is the addon’s).
- Text expansion: Greek strings are ~25–40 % longer. The top bar scales its type down before it would leave the safe area; layouts were checked in Greek at the largest text size.

## Audio & subtitle preferences (independent of the interface language)

| Setting | Values | Effect |
| --- | --- | --- |
| App language | Ελληνικά / English | Menus and messages |
| Preferred audio | Automatic / Greek / English | Smart Play ranks sources whose *declared* language matches (+14), multi-audio (+6), other declared language (−10). Undeclared = neutral. |
| Preferred subtitles | Automatic / Greek / English / Off | Automatic = subtitles in the app language when the audio is in another (or undeclared, Greek UI). Never silently substitutes another language; tells the viewer when the wanted language is missing. |

During playback **Subtitles & audio** lists the subtitles from addons and those embedded in the chosen stream, and states the version’s declared audio language. Switching audio *tracks* inside a file is not possible in the browser engine (needs Media3 on Android TV) — the UI says so instead of offering a dead control.

## Remote & readability

- Every control is a semantic `<button>`/`<input>` with a visible focus state (white fill or ice ring) and a minimum height of 3–4.75 rem (≈48–76 px at 1080p).
- Icon-only controls (player transport, reorder arrows) show a **text caption when focused** (`data-caption`); everything else has a text label.
- Visible **Back** button on every sub-screen and in the player; the Back key works everywhere (modal → player → previous screen). Home is always one Up press away (top bar).
- Up from the top of a screen enters the top bar on the current page’s item; Down returns to where you were. Rows remember their position. Focus is restored after Back and recovered automatically if content reloads.
- **Text size**: Standard / Large (+12.5 %) / Extra large (+25 %), scaling the whole interface. **Reduce motion** removes zoom and animated transitions.
- Minimum text 18 px at 1080p, 22 px body; contrast: primary text #F5F7FC on #080D1B.

## LUMIO AI

An on-device intent parser (`src/services/ai/intent.ts`) understands Greek and English requests — genres and moods (“κάτι αστείο”, “a gripping thriller”), audience (“για όλη την οικογένεια”), type (film / series), recency, length (“under 90 minutes”), rating — and runs them against the installed catalogs, relaxing a filter (and saying so) rather than showing nothing. Ten one-press prompts mean no typing is needed. If nothing is recognised it says so and runs a normal title search. Nothing leaves the device.

It is rule-based, **not** a language model. `AiProvider` is the boundary for a remote model later; it must stay optional so LUMIO works without it.
