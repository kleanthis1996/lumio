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
| Android Media3 player | `android/app/…/playback/Media3Player.kt` | **Built and running on the owner's Android TV box.** HTTP(S)/HLS, MKV/HEVC/HDR as reported by the device, audio-track selection, addon subtitles. Live subtitle style and preferred audio languages were added later and are syntax-checked only until the next APK build. |
| Native torrent engine | — | **Not implemented.** Options evaluated in `ANDROID_TV.md`. |

LUMIO does **not** fake torrent support: torrent candidates are always listed as ineligible with the reason "Torrent sources need a native streaming engine".

## Audio language

There is one source of truth: `preferences.audio.language` (`en` by default; `el`; `auto` = "Original
language"). Separately, `library.audioChoice[titleId]` holds a language the viewer picked by hand for
one title.

`chooseAudioTrack` (`tracks.ts`, unit-tested) decides among the tracks the stream really has, in
this order:

1. the hand-picked language for this title (with its kind, e.g. `en:commentary`, if the viewer chose that);
2. the preferred language;
3. English, then the stream's default track, then the app language.

Within a language it takes the **main soundtrack**: commentary, audio description (unless
Settings → Language → Audio description is on) and extras (karaoke, isolated score, bonus) are
never chosen automatically. A track's kind comes from what the player reports (Media3 role flags,
`AudioTrack.kind` in browsers) and from its label ("Director's Commentary", "English AD", "Σχόλια",
…); main and default flags and channel count break ties. With only English commentary and an
Italian original, Italian plays. The Standard track list hides those tracks; Advanced lists them,
labelled "Commentary" / "Audio description".

**Shown = playing.** "Playing:" comes from the track the engine reports as *active*: Media3 compares
each selected track with `player.audioFormat` (re-checked every 500 ms), so a label can no longer say
English while another track plays. On webOS, switching also goes through LG's media service
(`luna://com.webos.media/selectTrack` with the element's `mediaId`), because the TV's pipeline does
not always follow `audioTracks[i].enabled`; the list is reported again 1.2 s after a switch.

**Soundtracks the device can't play.** Media3 now reports every audio track, marking the ones this
box can neither decode nor pass through to the TV/soundbar (`supported: false`, with the format).
Before, those were left out, so on a remux with English Dolby TrueHD + an English commentary in
Dolby Digital, the commentary looked like the only English track and was used. Now:
- unplayable tracks are never chosen; with no playable main soundtrack, anything but a commentary
  comes first, and a commentary only as the very last resort;
- when the preferred-language main soundtrack exists but can't be played, the player tries the
  other versions from the same moment (`orchestrator.tryAnotherVersion`) and comes back to this one
  if none plays; a message says why;
- the box reports which formats it plays (`audioCodecs`: decoders + HDMI pass-through via Media3
  `AudioCapabilities`), and Smart Play ranks versions declaring only an unplayable format
  (TrueHD, DTS, DTS-HD; Atmos by its carrier) 30 points lower instead of giving them a bonus;
- unlabelled tracks of one language: the full soundtrack (more channels, earlier in the file) wins
  over a stereo track, even if the player started on the stereo one.

It never selects a language the stream does not contain. The player re-runs the decision whenever
the tracks, the preference or the hand pick change. That covers a new source after a recovery, and
a change in Settings or in the player's Playback settings. A change of preference while watching
replaces that title's hand pick. The Subtitles & audio panel shows "Preferred: … · Playing: …",
and a toast explains a fallback (for example, "English audio isn't in this version — playing
Greek").

| Engine | Audio tracks | How the preference reaches it |
| --- | --- | --- |
| Media3 (Android TV) | Read and switched with `TrackSelectionOverride`, without a reload | `setPreferredAudioLanguages` (bridge `setAudioPreferences`), so the first frame already uses English when it exists |
| HTML `<video>` | `HTMLMediaElement.audioTracks` where the browser has it (webOS/Tizen/Safari; not desktop Chrome) | Enables the first preferred track when tracks appear |
| Simulated | `mock://…&audio=el,en:commentary,en` (`lang[:main|commentary|description]`; demo streams: 4K Greek + English commentary + English with Greek as default, 1080p English+Greek, 720p French+Greek) | — |

Upgrading users: preferences v3 changes a stored `auto` (the old default, which nobody chose) to
`en` once. Explicit Greek or English stays. Choosing "Original" afterwards is kept.

## Subtitles: size, position, appearance

Defined once in `preferences.subtitles` (`size`, `position`, `background`) and turned into fractions
of the picture height:

- `SUBTITLE_TEXT`: 4.5 / 5.5 / 6.8 %.
- `SUBTITLE_BOTTOM`: Lower 5 %, Standard 7.5 %, Higher 11 %. Standard sits just above the 5 % overscan
  safe area with a visible gap; 12 % was tried first and looked too high on a real TV.

Fractions work on any screen size, resolution or aspect ratio. The style is applied live through
each engine's own renderer (`engine.setSubtitleStyle`):

| Engine | Mechanism | Verified |
| --- | --- | --- |
| Media3 | Every cue is placed by LUMIO in `onCues`: bottom cues (SRT/VTT without a position, ASS/SSA and embedded cues at the very bottom, picture subtitles) are put at `1 − gap`, anchored at their last line. Cues placed higher (signs, top captions) keep their place. `SubtitleView` bottom padding is 0, so the gap isn't counted twice. Size via `setFractionalTextSize`; look via `CaptionStyleCompat` (dark box, or white with a black outline); styles embedded in the file are ignored so the viewer's settings win. A cue on screen moves at once | Syntax-checked; to test on the box. The first version relied on `setBottomPaddingFraction` alone, which the box showed has no effect on cues that carry their own position (typical of MKV/ASS subtitles) |
| HTML `<video>` | WebVTT cue `line` (percentage, bottom-aligned, `snapToLines=false`) plus `::cue` size and look; the track is re-shown so a cue already on screen moves at once | Measured in Chrome with the first values (12 % / 18 %): 11.8 % and 17.3 % gaps; text height 6.2 % → 4.1 % |
| Simulated | CSS variables from the same fractions | e2e |

An older Android host app without the new bridge methods returns `false`. The panel then says that
the TV app must be updated, instead of pretending the change applied.

Live application: the player observes the preference store, so changes from Settings or from the
panel's **Playback settings** (preferred audio, subtitle size, position, background) take effect on
the playing film, are saved, and persist. Changing the subtitle *language* preference re-runs the
automatic subtitle choice. A subtitle picked from the list is kept as picked.

Settings cannot be opened while a film is playing (leaving the player stops it), which is why the
same controls are in the player.

**Limitation (Android):** turning an *external* subtitle file on, off or to another file makes Media3
rebuild the media item at the current position. There is a brief rebuffer, but the position is
kept. Audio switches and style changes do not do this.

## Smart source selection (ranking.ts, content.ts, orchestrator.ts)

The order of concerns, and how each is enforced:

1. **Right film / episode, not bonus material** (`checkContent`). The requested title is removed
   from the text first, so a film *called* "The Interview" or "Extras" is safe.
   - Featurettes, behind the scenes, making-of, deleted scenes, interviews, bonus/special
     features, gag reels, trailers, promos → excluded (`not-main-content`). "Sample" only when
     the size also says it is a clip (< 400 MB).
   - Series: a file declaring another episode or season (S01E04, 1x04, S02 pack) → excluded
     (`wrong-episode`); multi-episode files and the right season's pack are kept.
   - A version *described as* a commentary → −90, so it never wins on resolution or bitrate.
     "Film + commentary track" (`+ Commentary`, `with commentary`, a track list such as
     `English | English (Commentary)`) is the main film and is not penalised; the audio choice
     skips the commentary track.
   - A different year (beyond ±1) → −70: probably another film of the same name.
2. **Plays on this device** (eligibility, hard). Codec, container, source kind as before, plus:
   - Android reports its own decoder list (`codecsAuthoritative`), so a codec it lacks is
     excluded instead of "uncertain".
   - `maxDecode`: the largest picture each codec decodes **in hardware** (software decoders
     count up to 720p). Above it → excluded (`beyond-decoder`).
   - `hdrTypes`: Dolby Vision on a display/decoder without it, and no HDR10 named → −40
     (profile 5 files show wrong colours).
   - Soundtracks the box can't play (see Audio) → −30.
   - webOS: the TV's `<video>` doesn't publish decoder limits, so these checks are skipped
     there; MKV/HEVC stay "uncertain" as before.
3. **Original / preferred audio.** `expectedContent` takes the film's original language from the
   metadata's `language` field (first listed), only when stated. Ranking gives the
   language bonus to sources declaring it; the track choice plays it first (reason `original`),
   then the preferred language, English, etc. If the viewer chose Greek, Greek comes first.
   A hand pick always wins.
4. **Measured stability and connection.**
   - Each source's rebuffering is measured while it plays (stops ≥ 1 s, not within 5 s of the
     start or 4 s of a seek) and kept for 7 days (`playback-stability`); rank −12 per stop
     per 10 minutes, decaying like failures.
   - Media3's bandwidth meter measures the real download speed; it is kept smoothed
     (`playback-network`, used for 24 h). A source's bitrate is its size ÷ the film's runtime.
     Above 90 % of the measured speed → −60; above 70 % → −20. With no measurement
     (webOS, or before the first playback) nothing is assumed.
5. **Picture quality**, then HDR and audio quality, as before.

**During playback** (`orchestrator`): 3 stops or 25 s of buffering within 3 minutes count as
unstable. Then, and only if an untried version needs less (lower resolution or a file < 70 % of
the size), Smart Play switches to it from the same position (`unstable`): at most twice per
film and not within 10 minutes of the last switch. Stable playback is never switched for a higher
resolution. The 30 s continuous-stall and error recoveries are unchanged. A switch reloads
the player (a short "Switching…" moment); it is not seamless on either platform.

**Fast start** (`fetchStreamsEarly`): once one addon has answered with sources, the others get
2 s more; later answers are added as fallbacks and never cause a switch on their own. Each
request keeps its 15 s timeout and is cancelled when playback is left.

**Buffers** (Android): the per-tier `DefaultLoadControl` is unchanged; a low-RAM box
(`isLowRamDevice` or memory class < 128 MB) now always gets the small buffer.

### Measurements (this machine, simulated engine; `node scripts/bench-selection.mjs`)

| | Before | After |
| --- | --- | --- |
| Ranking 150 sources (median) | 0.04–0.07 ms | 0.15 ms |
| Play → started, one addon at 300 ms (simulated player) | 1003 ms | 1003 ms |
| Sources ready, addons answering at 0.3 s and 6 s | 6002 ms | 2303 ms |
| App start / input latency (`test/perf/run.mjs`, low-end profile) | 1335 ms / 39 ms | 1100 ms / 42 ms (within run-to-run noise) |

Not measured here (needs the devices): time to first frame and audible audio on the TV,
rebuffering frequency and memory/CPU during real playback. The player reports
`stats.startupMs`, `bufferingEvents`, `bufferingMs` and `recoveries` per session for that.

### Which source is chosen (`node scripts/bench-selection.mjs --scenarios`)

Before:

| # | Scenario | Expected | Chosen | |
| --- | --- | --- | --- | --- |
| 1 | Several resolutions, all fine | 2160p | 2160p | ✔ |
| 2 | 4K that kept buffering vs stable 1080p | 1080p | 2160p | ✘ |
| 3 | Director's commentary version vs normal | 1080p | 2160p | ✘ |
| 3b | Bonus features vs the film | 720p | 1080p | ✘ |
| 3c | Film whose file also carries a commentary track (main film) | 2160p | 2160p | ✔ |
| 3d | Another film with the same name (remake year) | 1080p | 2160p | ✘ |
| 3e | Series: wrong episode file | 720p | 1080p | ✘ |
| 7 | Unsupported video codec (AV1 on a box without it) | 1080p | 2160p | ✘ |
| 8 | Bitrate above the measured connection (60 GB remux, 25 Mbit/s) | 1080p | 2160p | ✘ |
| 11 | Box that cannot decode 4K HEVC in hardware | 1080p | 2160p | ✘ |
| 11b | Dolby Vision-only file on a TV without Dolby Vision | 2160p HDR10 | 2160p DV | ✘ |
| 12 | LG webOS browser player: MKV/HEVC uncertain, MP4 sure | 1080p | 1080p | ✔ |

After:

| # | Scenario | Expected | Chosen | |
| --- | --- | --- | --- | --- |
| 1 | Several resolutions, all fine | 2160p | 2160p | ✔ |
| 2 | 4K that kept buffering vs stable 1080p | 1080p | 1080p | ✔ |
| 3 | Director's commentary version vs normal | 1080p | 1080p | ✔ |
| 3b | Bonus features vs the film | 720p | 720p | ✔ |
| 3c | Film whose file also carries a commentary track (main film) | 2160p | 2160p | ✔ |
| 3d | Another film with the same name (remake year) | 1080p | 1080p | ✔ |
| 3e | Series: wrong episode file | 720p | 720p | ✔ |
| 7 | Unsupported video codec (AV1 on a box without it) | 1080p | 1080p | ✔ |
| 8 | Bitrate above the measured connection (60 GB remux, 25 Mbit/s) | 1080p | 1080p | ✔ |
| 11 | Box that cannot decode 4K HEVC in hardware | 1080p | 1080p | ✔ |
| 11b | Dolby Vision-only file on a TV without Dolby Vision | 2160p HDR10 | 2160p HDR10 | ✔ |
| 12 | LG webOS browser player: MKV/HEVC uncertain, MP4 sure | 1080p | 1080p | ✔ |

## Subtitles: finding ones that fit (`playback/subtitles/`)

- Requests to subtitle addons carry the stream's `videoHash`, exact `videoSize` and `filename`, so
  providers can return files made for that release. They are fetched again per source.
- Once the video is playing (never before), `rankSubtitles` orders every subtitle in the wanted
  language from all installed addons: the stream's own first, then files named like this release,
  then each provider's order. `findFittingSubtitle` downloads at most 5, one at a time (8 s
  timeout, 2 MB cap, cached by URL), and `assessTiming` checks each against the video's duration:
  fewer than 10 lines, starting after mid-film, running well past the end, or ending before 40 %
  of it → rejected. Lines running past the end by the 23.976↔25 fps ratio are rescaled (that is the
  only automatic correction, because it is the only one that is unambiguous). If none fits, a toast
  says so and no subtitle is shown.
- LUMIO draws subtitles itself (`SubtitleOverlay`, SRT/VTT parsed to plain text, markup removed)
  from the engine position, advanced locally between reports. Switching or correcting subtitles
  therefore never reloads the video; on Android the Media3 item is no longer rebuilt. Only if a file
  can't be downloaded by the app (e.g. CORS) does it go to the engine's own renderer as before.
- Player → Subtitles & audio → "Subtitles out of time? Try others" runs the search again, skipping
  files already tried. Advanced adds Earlier / Later (0.5 s steps) for the current film.

## Start from beginning

Shown next to Resume on a title page, in the Continue Watching menu and in the player bar. It opens
`/play/…?fresh=1`, which plays from 0:00 and forgets every source choice remembered for the title:
the source family kept between episodes (binge group), a source picked in Sources, the 60 s stream
cache (sources are fetched again) and past failures of this title's sources (other titles keep
theirs). The saved position goes to 0 and a language picked by hand for this title is forgotten;
the preferred audio/subtitle languages, watched marks and My List are unchanged.

## Player UI (`features/playback/PlayerScreen.tsx`)
Play/pause, ±10 s, seek bar (D-pad Left/Right), volume and mute, subtitles menu, Advanced Sources, next episode with an "Up next" countdown, fullscreen, auto-hiding controls, loading/buffering/error states. TV conventions: with controls hidden, Left/Right seek directly and any other key reveals the controls; Space / media keys play-pause; Back exits.

## Tests
`test/unit/playback-prefs.test.ts` covers the audio choice (scenarios 1–3), the migration, the subtitle geometry, the engines applying changes live and older hosts reporting "cannot". The e2e tests cover English first, a hand pick kept on reopen, a live preference change without restart, and subtitle position and size changing live with a measured gap of at least 10 %.

`test/unit/ranking.test.ts`, `test/unit/orchestrator.test.ts` (scripted engines: success, fallback, max attempts, timeout, non-specific errors, history, no-streams vs no-eligible, cancellation, manual choice, mock engine) and the e2e test that plays a demo title whose best source fails by design and verifies the fallback.
