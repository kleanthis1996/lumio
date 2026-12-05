# LUMIO audio preferences

Status: written on 5 Dec 2026 from reading the code in `lumio-accounts.patch` and the existing player. The code was not run for this document. Nothing here was tested on a TV or a device.

Audio and subtitle preferences are separate. Subtitles are described in [LUMIO_SUBTITLE_PREFERENCES.md](LUMIO_SUBTITLE_PREFERENCES.md).

## The preference

- `preferences.audio.language` (`src/stores/preferences.ts`): an ISO 639-1 code, or `auto`, which is shown as "Original". English (`en`) by default.
- `preferences.audio.description`: whether audio-description tracks are wanted (a setting the viewer can change; its default was not checked).
- It is **one first choice, not an ordered list.** Reordering and several audio languages are not implemented.
- A saved code that LUMIO cannot name becomes `en` when preferences are restored. `auto` is kept.

## Where it is set

| Place | Choices |
|---|---|
| Settings → Language → Audio | 12 languages (English, Greek, Spanish, French, German, Italian, Portuguese, Turkish, Russian, Japanese, Korean, Chinese) and Original |
| Player → Subtitles & audio → Settings | English, Greek, Original |

**There is no audio step in first-time setup.** The setup flow goes from subtitle languages straight to "Preparing your LUMIO" (see [LUMIO_ONBOARDING_FLOW.md](LUMIO_ONBOARDING_FLOW.md)). A new account starts with English audio and changes it in Settings.

## Which track plays

`chooseAudioTrack` in `src/playback/tracks.ts`. It only ever chooses among the tracks the stream really has. It first drops tracks this device cannot decode, and commentary, extras and (unless the viewer wants them) audio-description tracks. Then, in this order:

1. **The language picked by hand for this title** during playback. It is kept for that title.
2. **The film's original soundtrack**, when the film's information states its original language. This step is skipped when the preference is Greek.
3. **The preferred language**, its main soundtrack.
4. **English.**
5. **The stream's own default** main track.
6. **The app language.**
7. **Any main track.**

If a language has several tracks, the main one wins, then the default one, then the one with more channels.

Consequences:

- English is the default preference, but it is not absolute. When the film states its original language and the stream has that track, the original plays. Example: an English preference and a Japanese film with a Japanese track plays Japanese. Choose Greek, or change the language during the film, to override that.
- "Original" keeps the stream's own default main track.
- A language is never assumed to exist. When the preferred language is missing, the player shows a short message saying which language plays instead (or that the language is unavailable).
- If the film's main soundtrack exists but the device cannot play it (for example some TrueHD or DTS tracks on a box), LUMIO tries another version of the film once for that source. If there is none, it carries on with what it has and says so.

## Changing it while watching

- The choice is re-evaluated when the tracks, the preference or the hand-picked language change, so Settings apply to the film that is playing.
- Changing the preference while watching replaces that title's hand pick.
- "Start over" forgets the hand pick for the title.
- The hand pick is stored per title in the library store (`audioChoice`).

## Android TV

The same order is handed to the native player as its preferred audio languages: hand pick, original, preferred, then English and the app language when a language is preferred (`audioLanguageOrder`). The native host receives a cleaned list of language codes.

## Sync and profiles

- Audio preferences sync with the other preferences through the LUMIO cloud, per profile. The newest change wins (see LUMIO_SUBTITLE_PREFERENCES.md, "Sync and profiles").
- Separate local audio preferences per profile on one device, without the cloud, are not implemented.
- Whether the iPad app edits the audio language was not checked.

## Tests

| What | Where | Kind |
|---|---|---|
| English by default; English chosen over a Greek default track; Greek preferred but missing falls back to English; hand pick wins and is ignored if missing; Original keeps the default; no tracks; native language order; hand pick remembered per title | `test/unit/playback-prefs.test.ts` | Unit |
| Preference restore: old default moved to English once, explicit choices kept, any known language accepted, unknown becomes English, `auto` kept | `test/unit/playback-prefs.test.ts`, `test/unit/subtitle-prefs.test.ts` | Unit |
| Audio preference is independent of the app language and is saved when changed in Settings | `test/e2e/run.mjs` | Browser |
| Original-language step, unplayable-format retry | not confirmed here (`test/unit/bugfix-audio-subs.test.ts` exists and was not read) | — |

Not tested on a real TV or Mi Box S, or with real streams.
