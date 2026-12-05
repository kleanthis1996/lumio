# LUMIO default services

LUMIO ships with a short, founder-approved list of add-ons ("services"). Some are **mandatory**: every user gets them automatically. Others are **optional**: they are offered in setup and in Settings, and stay off unless the user turns them on.

- Package file: [`src/config/LUMIO_DEFAULT_SERVICES.json`](../src/config/LUMIO_DEFAULT_SERVICES.json)
- Service manager: [`src/services/serviceManager.ts`](../src/services/serviceManager.ts)
- Tests: [`test/unit/services.test.ts`](../test/unit/services.test.ts) and the setup tests in `test/e2e/run.mjs`

LUMIO is an independent app that works with Stremio-compatible add-ons. It is not a Stremio product.

## The package (version 1)

| Service | Level | Manifest URL | Provides | Status |
|---|---|---|---|---|
| Cinemeta | Mandatory | `https://v3-cinemeta.strem.io/manifest.json` (expected id `com.linvo.cinemeta`) | catalog, meta | Ready |
| SubSense | Mandatory | **not set yet** | subtitles | Waiting for the founder's key-free URL |
| Ultimate Smart Subs | Optional | not set | subtitles | Hidden until a URL is set |
| Streaming Catalogs | Optional | not set | catalog | Hidden until a URL is set |
| WatchHub | Optional | not set | stream | Hidden until a URL is set |
| Torrentio (plain) | Optional, off by default | `https://torrentio.strem.fun/manifest.json` (expected id `com.stremio.torrentio.addon`) | stream | Offered in setup |

Not in the package on purpose: Torrentio TB (it carries the founder's own TorBox key), SubSource, opensubtitles.org (dexter21767), YouTube, Public Domain Movies, Local Files. They stay in the founder's personal account only.

## What happens for a user

1. **Setup.** After the account is created or signed in to, "Preparing your LUMIO" (`src/services/setupRunner.ts`) adds the mandatory services and reports what really happened. A services step then lists what is included and offers the optional ones as switches, all off. The step is skipped when there is nothing optional to offer. See [LUMIO_ONBOARDING_FLOW.md](LUMIO_ONBOARDING_FLOW.md).
2. **Every start.** If the package version changed, or a mandatory service is still missing, LUMIO runs the check again in the background.
3. **Settings → Stremio account** shows each service's state and an **Add** button for optional ones.

For each mandatory service, the manager:

- **Never duplicates.** If the user already has the same add-on (same manifest id) from their own account, with their own configuration, that copy counts ("Ready (your own copy)"). LUMIO does not add a second one or touch theirs. If the user imports their copy later, LUMIO's copy steps aside.
- **Verifies before installing.** It fetches the manifest and checks the expected id and the resources the package says it provides. A service that answers with something else is marked "Could not be verified" and is not installed.
- **Handles outages.** An unreachable service is marked "Not reachable right now" and retried on the next start. Nothing else is blocked.
- **Is idempotent.** Once everything is installed for the current package version, later starts do no network requests at all.

Mandatory services are added with the origin `lumio`, separate from the user's own add-ons.

## Protection, and its limit

Inside LUMIO, a mandatory service has no Remove button and no On/Off switch on the Add-ons screen. The add-on store refuses removing or disabling it even if asked directly (`MandatoryServiceError`), in Expert mode too.

**The limit:** LUMIO never writes to the user's Stremio account. Mandatory services live in LUMIO only, and nothing can stop someone from removing an add-on from their own account on stremio.com. That doesn't affect LUMIO's copy.

## Updating the package

1. Edit `LUMIO_DEFAULT_SERVICES.json`.
2. **Raise `packageVersion`** (1 → 2). Without this, users who are already up to date are not checked again.
3. Run the tests: `node scripts/test.mjs`.
4. Ship a new build.

On the next start of each user's app:

- **new mandatory services** are added and verified;
- **a changed URL** for a mandatory service replaces LUMIO's copy in place (same position). The user's own copies are never replaced;
- **user settings and data are kept**: profiles, history, watchlist, their own add-ons and their order.

Removing a service from the package, or downgrading it to optional, does not remove LUMIO's existing copy. That is deliberate, so nothing disappears from under a user. Removal can be added later as an explicit step if it is ever needed.

## Filling in the missing URLs

The package refuses any URL that:

- is not `https://…/manifest.json`;
- contains words like `apikey`/`api_key`, `token`, `secret`, `auth`, `password`, `debrid` (also catches `realdebrid`), `torbox`, `premiumize`, `offcloud`, `putio`;
- has a path segment longer than 160 characters (configurations that pack secrets usually look like this).

These are skipped and reported by `parsePackage`. That check is a safety net, not a guarantee: **look at the URL yourself before adding it.** A URL with your personal key in it would make every LUMIO user use your account.

- **SubSense (mandatory):** at subsense.nepiraw.com, choose Greek and English and **no API keys**. Install, copy the manifest URL, paste it into `manifestUrl`, set `expectedId` to the `id` in that manifest, and raise `packageVersion`.
- **Ultimate Smart Subs, Streaming Catalogs, WatchHub (optional):** same idea. Use a key-free configuration, paste the manifest URL, and set `expectedId`. They appear in setup and Settings once they have a URL.

## Consent and disclosures

- The package is the same for everyone: no variation by country, language, device or operating system.
- Mandatory services are listed in setup ("Included with LUMIO") and in Settings → LUMIO account.
- Nothing peer-to-peer is ever turned on without the user choosing it. Plain Torrentio is the only service that returns torrent links, and it is optional, off by default, and labelled as needing the user's own debrid service.
- No shared accounts or shared private keys: the package refuses key-carrying URLs (below).
- An integration that needs the user's own configuration (Torrentio with debrid) is never shown as configured. Setup reports "No streaming service is set up yet" when there is none.

## Torrentio, honestly

Plain Torrentio without a debrid service returns torrent links. **LUMIO does not play torrents**, so on its own it adds sources that won't play. That's why it is optional and off by default, and why setup says it needs the user's own debrid service. A user who has one configures Torrentio at torrentio.strem.fun with **their own** key, and imports it from their account like any other add-on. The founder's Torrentio TB is never shared.

## Tested, and not tested

Tested (run in the development sandbox):

- **Unit tests** (`test/unit/services.test.ts`), with a simulated network:
  - the shipped package has no personal keys;
  - key-carrying, plain-http and duplicate entries are rejected;
  - manifest verification;
  - install once with no duplicates, and no network on a second run;
  - the user's own copy is respected;
  - unreachable and invalid services, then a successful retry;
  - a version bump adds a new service and moves a URL;
  - remove and disable are refused;
  - optional services are added on request only.
- **Browser tests:** both Stremio setup paths go through the services step. Cinemeta is added and verified, and Torrentio stays off.

Not tested:

- against the real Cinemeta, SubSense or Torrentio servers (the sandbox has no internet);
- on a real TV, phone or iPad.
