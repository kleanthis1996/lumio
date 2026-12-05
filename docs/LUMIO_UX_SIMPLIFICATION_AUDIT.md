# LUMIO UX simplification audit

Status: **stage 1, plan only (5 Dec 2026). No code has been changed.** Nothing here was run, measured or seen on a screen.

## How this audit was done, and its limits

- Read: `SettingsScreen.tsx`, `DetailsScreen.tsx` and `PlayerScreen.tsx` from the repository on GitHub, which is the version **before** `lumio-launcher-and-services.patch` and `lumio-accounts.patch`. Where those patches change a screen, they were read as diffs.
- Read as documents only (not as screen code): the setup flow and the account screens.
- **Not reviewed yet:** Home, Discover, Search, Library / My List, Profiles, Diagnostics, Add-ons, the administrator area, and the error, loading and empty states. They are listed at the end and will be audited next.
- No screenshots, no TV, no remote tested. "Simpler" below is a proposal, not a result.

## What is already in LUMIO's favour

- An **experience level** (Standard, Advanced, Expert) already hides advanced settings and the source controls from ordinary users. This is the "hide complexity, not functionality" mechanism the brief asks for, so the plan reuses it and builds no new one.
- The player already shows languages instead of files or tracks, and shows provider names only in Advanced.
- Details already has one large Play button as the first focus.

## Settings

Found: 13 sections. A Standard user sees 6 (Language, Subtitles, Display, Experience, About, Account). Advanced adds Sources, Playback, Add-ons, Diagnostics, Storage, Security. Expert adds Developer. The Account section embeds the add-on import sign-in, which is the one place a normal user meets "Stremio" in Settings.

Proposed structure, mapped onto what exists:

| Brief | Contains | Comes from |
|---|---|---|
| Account | profile, switch profile, sync, sign out | Account (cloud part) |
| Playback | audio language, audio description, subtitle languages, subtitle size/position/background, autoplay next episode | Language, Subtitles, Playback (autoplay only) |
| Appearance | text size, reduce motion, intro, intro sound | Display |
| Application | about, version, show the welcome again, experience level | About, Experience |
| Advanced | Smart Play limits, source choice, demo library, add-on import and add-ons, diagnostics, storage and reset, PIN, performance mode, developer | Sources, Add-ons, Diagnostics, Storage, Security, Developer, Account (import), Display (performance) |

Preserved: every existing setting stays reachable. Nothing is deleted. Moves only.
Decided: the Stremio account import moves to Advanced. People who re-import their add-ons will find it there.

## Movie and series details

Found:
- The action row can hold five buttons: Play, My List, Trailer, Start over (icon only) and Sources (Advanced, icon only).
- The information block shows type, year, seasons, runtime, rating and a quality label, up to four genre chips and the synopsis, then four tabs for a series (Episodes, About, Cast, More like this) and three for a film.
- Genres appear twice (chips and the About tab). The Cast tab shows initials in circles, with no photos.
- Each episode has two focus stops: the episode, and a separate "watched" tick.
- Opening Details already asks the stream add-ons for sources, to show the quality label and a "not playable" notice. That may be deliberate (a faster start), so it should be measured before it is touched.

Proposed:
- Visible: **Play** and **My List**. Everything else (Trailer, Start over, Sources) moves under one **More** button. To decide: whether Trailer stays visible, since you asked for trailers inside LUMIO.
- Remove the type label and the quality label from Standard (keep them in Advanced). Keep year, runtime, rating.
- Keep at most 3 genre chips and move the rest to About.
- Merge Cast into About.
- One focus stop per episode. Mark watched moves to the episode's menu or a season-level action. To decide: how (needs a check of how the remote's long-press behaves on both TV platforms).

## Player

Found: the control row holds rewind, play, forward, Subtitles & audio, Start over, Next episode (series), Fullscreen, plus Mute and Sources in Advanced. The Subtitles & audio panel lists audio languages and subtitle languages, a "Try another subtitle" button, and a Settings page with four more rows (audio, subtitle size, position, background).

Proposed:
- Visible: play/pause, ±10 s, **Subtitles & audio** (kept as one panel), Next episode (series only), **More**.
- More holds Start over, Sources and Mute (Advanced), and Fullscreen only where it means something. Fullscreen has no use on a TV; it stays in the browser.
- Panel: Off, then available languages, with the selected one marked. Size, position and background stay in Settings → Playback, with a single "Subtitle look" link from the panel. To decide: whether live adjusting during a film matters enough to keep the four rows in the player.

## Subtitles: SubSense only

Decision (yours, 5 Dec): SubSense is the only subtitle provider. The brief said "SubSource"; you confirmed SubSense.

Found: the player asks **every** enabled add-on that has a subtitles resource, and adds subtitles embedded in the stream.

Plan:
1. A single `SubSenseSubtitleService`. The player calls only it. It asks only the SubSense add-on and ignores other add-ons for subtitles.
2. Embedded subtitles stay (they are part of the video file, not a provider). To confirm.
3. If SubSense is missing, slow or has nothing: a short "No subtitles" message, and the film plays.
4. Preferences, ordering, fallback and manual choice keep working as in LUMIO_SUBTITLE_PREFERENCES.md.

**Blocked, and why it matters:**
- The SubSense manifest URL is still missing, so the add-on's real behaviour cannot be checked.
- Your build status describes the awaited URL as "Greek + English". If SubSense takes its languages from that URL, it will return only those two, and "all languages" would need either an all-languages URL or a URL that LUMIO builds from each user's chosen languages (a per-user setting, but not a key). This is not verified.
- Stremio add-ons do not publish a language list in the manifest. Subtitle results carry their own language code. A complete, verified language list may therefore have to come from the add-on's own configuration page, not from the manifest.

## Setup (from the existing flow document)

It already follows the brief's six steps. Extra choices on the welcome screen (Try demo content, Continue without an account) could move to a small secondary link, and the optional-services step could be shortened. To review once the screen code is read.

## Not yet reviewed

Home, Discover, Search, Library / My List, Profiles, Diagnostics, Add-ons, administrator area, and error, loading and empty states.

## Decisions (5 Dec 2026)

The founder asked for the choices that suit a global product for all ages. Product judgment, not user research: none of it has been tested with viewers.

1. **Trailer stays visible** on Details, next to Play and My List (three buttons at most). Start over and Sources go under More. Trailers are a main way people choose what to watch, and you asked for them inside LUMIO.
2. **The "watched" tick stays, but only appears on the focused episode.** Episodes are also marked watched automatically near the end. A season-level "mark season watched" goes in the season menu. Function kept, clutter removed.
3. **The in-player "Subtitle look" page stays one step away**, and only holds subtitle size, position and background. Audio is chosen from the language list, so the audio chips on that page go.
4. **Embedded subtitles stay.** They belong to the video file.
5. **The Stremio account import moves to Advanced.** Account creation and sign-in already import add-ons.
6. **Subtitle languages shown are only those SubSense is verified to serve.** The list waits for the manifest URL.

## Direction for a global, all-ages product

Proposals. None is built. Profiles and Home have not been reviewed yet, so whether some of this already exists is unknown.

- **Older and less technical viewers:** offer large text at first run, not only in Settings. Keep every screen to one obvious action, and keep error messages free of technical words.
- **Children:** a children's profile that limits titles by age rating and needs a PIN to leave. Check what Profiles has today before designing it.
- **More languages:** the app interface is Greek and English. A global product needs more interface languages, including right-to-left layout, which is a separate piece of work.
- **Finding something to watch in under a minute:** a search-first Home and a short Continue Watching row, to be judged when Home is reviewed.
- **Legal:** the open question of Stremio's permission for third-party account creation matters more for a commercial, global launch. It is not a UX task.

## Tests performed

None. Nothing has been changed, so there is nothing to test yet.
