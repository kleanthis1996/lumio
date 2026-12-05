# Subtitle and audio preferences

## Subtitles: one ordered list

`src/playback/subtitles/preferences.ts` is the central service. It's stored in `preferences.subtitles`:

- `languages`: ISO 639-1 codes, best first, at most 8. Defaults to `["el", "en"]`. These are initial choices, not mandatory ones.
- `language`: `"off"` turns subtitles off (the list is kept), `"auto"` uses the list.

Four separate ideas, never mixed up:

| Concept | Meaning |
|---|---|
| Preferred languages | the user's list |
| Available languages | what this video's sources and subtitle services really offer |
| Current subtitle | the file showing now |
| Off | `language: "off"` |

### Matching

1. Make the search order: off or an empty list → none. If the film is declared to be in the first preferred language (a Greek film for a Greek-first viewer) → none.
2. Choose the **first preferred language that actually has subtitles** for this video. The result is one of:
   - `preferred`: the first choice is available;
   - `fallback`: a later choice is used;
   - `unavailable`: none of the choices exists, so the player says so and shows nothing. A language being selected never means a subtitle exists.
3. Within that language, the existing discovery ranks the files (this release's own, then similar names), checks their timing against the video, and corrects 23.976/25 fps drift.
4. Regional codes (`pt-BR`, `zh_TW`) and three-letter codes (`ell`, `eng`) become the base language.
5. **Manual choice:** the player's list always offers every available language. A language picked by hand becomes the first choice from then on.

### Where it shows

- Setup: "Choose your subtitle languages".
- Settings → Language: a Subtitles switch, then the same list.

### Compatibility

The iPad app still stores a single subtitle language (`auto`/`el`/`en`/`off`). When it syncs `el` or `en`, the TV turns it into the first language of the list. It is not yet updated to edit the list itself.

## Audio: separate

- `preferences.audio.language`: an ISO 639-1 code (English by default) or `auto` (the film's original).
- Settings offers 12 common languages plus Original.
- Which track plays, and in what order, is described in [LUMIO_AUDIO_PREFERENCES.md](LUMIO_AUDIO_PREFERENCES.md). One difference from a simple "preferred language first" rule: the film's original soundtrack comes first when the film's information states its original language.
- Audio stays a single first choice, not a list.

## Sync and profiles

- Subtitle and audio preferences sync through the LUMIO cloud, per profile (`preferences` table). When two devices change them, the **newest change wins**.
- They are stored per device, and the signed-in profile's cloud copy is applied on sync. Separate local lists per profile on one device without the cloud are **not** implemented.
