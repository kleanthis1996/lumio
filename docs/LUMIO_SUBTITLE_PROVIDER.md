# LUMIO subtitle provider

Status: written on 5 Dec 2026 together with the code. The code was not compiled or run on a device when this was written. See "Tested" at the end.

**SubSense is the only subtitle provider** (founder decision, 5 Dec 2026).

## What the player does

- It asks only the SubSense add-on for subtitles. The matcher is `src/playback/subtitles/subsense.ts` and the service is `src/services/subSenseSubtitleService.ts`.
- Other add-ons that offer subtitles are not asked, even if they are installed or were imported from the user's Stremio account.
- Subtitles inside the video file are still offered. They are part of the file, not a provider.
- If SubSense is not installed, there are no add-on subtitles. The film plays as usual and the player says no subtitles are available.

## How SubSense is recognised

1. The address or manifest id that the service manager recorded for the `subsense` service on this device.
2. Otherwise an add-on whose manifest id or name contains "subsense", or whose address is on a `subsense.` host.
3. The built-in sample add-on `app.lumio.demo` is also accepted. It is LUMIO's own demo content, present only when the viewer chose the demo, and the automatic tests use it.

## Current limitation

`src/config/LUMIO_DEFAULT_SERVICES.json` has no manifest address for SubSense yet. The service manager therefore reports it as "needs a URL" and installs nothing. Until that address is added, add-on subtitles are missing, unless the user's own SubSense add-on is imported from their account (it is recognised by its name or address).

## Languages

Choosing, ordering and falling back between languages is unchanged: see [LUMIO_SUBTITLE_PREFERENCES.md](LUMIO_SUBTITLE_PREFERENCES.md). Which languages SubSense can return depends on how its address was configured. That has not been checked.

## Tested

- Unit test `test/unit/subsense-only.test.ts` covers the matching only.
- Not tested: the player against a real SubSense add-on, the case with no SubSense installed on a device.
