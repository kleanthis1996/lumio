# Stremio integration

LUMIO is an independent client. It talks to **Stremio-compatible addons** through the public Addon Protocol and does not use Stremio branding or imply endorsement.

References used:
- Addon protocol & response schemas — https://github.com/Stremio/stremio-addon-sdk/tree/master/docs
- stremio-core (MIT, Rust; WASM bridge `@stremio/stremio-core-web`) — https://github.com/Stremio/stremio-core

## Concepts kept separate

| Concept | What it is | LUMIO status |
| --- | --- | --- |
| Addon protocol | HTTP JSON: `manifest.json`, `/{resource}/{type}/{id}[/{extra}].json` | **Implemented** (`integrations/stremio/*`) |
| Addon manifest | Declares resources, types, id prefixes, catalogs, extras, behaviour hints | **Validated & normalised** (`addons/manifest.ts`) |
| Catalog / meta / stream / subtitles resources | Content listings, details, playable sources, subtitles | **Implemented** |
| `addon_catalog` resource | Catalogs of other addons | Parsed, not used (warning shown) |
| Stremio account API | Sign-in, addon-collection import | **Addon import implemented** (setup and Settings); library/progress sync not implemented (see below) |
| stremio-core | Rust engine behind Stremio apps (models, sync, player logic) | Not integrated; chosen path for account features |
| Torrent streaming | `infoHash` sources need a streaming server/engine | **Not available** on desktop; native plan in `ANDROID_TV.md` |

## Implemented

**Manifest discovery & validation** — `inspectAddon(url)` normalises the URL (see Security), fetches the manifest with timeout/retry, validates required fields (`id`, `name`, `version`, `types`, `resources`), normalises resource object form (`{ name, types, idPrefixes }`), catalogs and extras (including legacy `extraSupported`/`extraRequired`), caps string lengths, strips control characters, drops unsafe logo/background URLs and returns errors + warnings. **Nothing is installed until the user confirms** after seeing name, version, host, resources, types, catalogs, flags (P2P, adult, configurable) and warnings.

**Capability detection** — `supportsResource(manifest, resource, type, id)` follows the protocol: resource-level `types`/`idPrefixes` override manifest-level ones. LUMIO never asks an addon for a resource, type or id prefix it did not declare.

**Addon management** — install, remove (with confirmation), enable/disable, reorder priority, re-check connection, open the configuration page (`<base>/configure`) for configurable addons, and refuse addons with `configurationRequired` until configured.

**Catalogs** — generated from manifests; browsable when no extra is required (or a required `genre` has options). Only declared extras are sent. Pagination via `skip`. Genre filters come from `extra.options`.

**Search** — every catalog declaring the `search` extra is queried in parallel; results merged, de-duplicated, re-ranked (exact > prefix > word prefix > contains, otherwise addon order) and grouped by type. Partial failures are reported, not hidden.

**Metadata** — first capable addon in priority order (falls through on failure). Normalises cast/director from `links` when the deprecated fields are absent, sorts episodes, de-duplicates videos.

**Streams** — every capable addon in parallel, per-addon errors kept. Stream objects are structurally validated (url / ytId / infoHash / fileIdx / externalUrl / nzbUrl, behaviourHints) before ranking.

**Subtitles** — every capable addon; extras carry `videoHash`, `videoSize`, `filename` when known. Only http(s) URLs accepted. The browser engine loads WebVTT directly and converts SRT client-side when CORS allows.

**HTTP client** — timeouts, `AbortSignal` cancellation, retries with exponential backoff for network errors / 5xx / 429 only, in-flight de-duplication, TTL cache, 8 MB response limit, `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`, errors that never contain URLs, and logs that redact URL secrets.

## Stremio account: addon import

**Implemented:** during setup (and later in Settings → Stremio account), the user signs in in one of two ways:
- **From the phone (default):** the TV shows a QR code and a short code. The user approves it on the phone, so no password is typed on the TV.
- **With e-mail and password on the TV.**

LUMIO then:
1. reads the account's installed addons;
2. signs out again;
3. shows the list for review: torrent addons are marked as not supported yet, and local-only or invalid ones are listed as skipped;
4. installs the list when the user presses Continue.

Every addon is validated exactly like a manually added one (`normalizeManifestUrl` + `validateManifest`). The demo library is turned off once real sources exist.

**Where the request format comes from.** Nothing is guessed; the format is taken from Stremio's own open-source clients:
- [`stremio-api-client`](https://github.com/Stremio/stremio-api-client) (`apiClient.js`, `apiStore.js`):
  - each call is `POST https://api.strem.io/api/<method>` with a JSON body;
  - the reply is `{ result }` or `{ error }`;
  - the methods are `login`, `addonCollectionGet` and `logout`.
- [`stremio-core`](https://github.com/Stremio/stremio-core) (`src/types/api/request.rs`):
  - `{ "type": "Login", "email", "password", "facebook": false }`
  - `{ "type": "AddonCollectionGet", "authKey", "update": true }`
  - `{ "type": "Logout", "authKey" }`
- stremio-core device link (`LinkRequest` in `request.rs`, `LinkCodeResponse`/`LinkAuthKey` in `response.rs`, `LINK_API_URL` in `constants.rs`, `models/link.rs`):
  - `GET https://link.stremio.com/api/v2/create?type=Create` → `{ result: { code, link, qrcode } }`
  - `GET https://link.stremio.com/api/v2/read?type=Read&code=…` → `{ result: { authKey } }` once the code is approved.
  - LUMIO repeats the read every 3 s for up to 5 minutes, then offers a new code.
  - The QR code is drawn by LUMIO from `link` (`src/utils/qr.ts`, verified with an independent decoder), and only https links on stremio.com are accepted.

**Code:**
- `account/stremioApi.ts`: envelope parsing and two transports. On Android the request is made by the native host (`LumioNative.stremioApi`, so the WebView's CORS rules do not apply); in a browser it uses `fetch`.
- `account/account.ts`: `importAddonCollection`, `createLinkCode`, `pollLinkCode`, `parseAddonCollection`.
- `features/account/StremioSignIn.tsx`: form → review → confirm.

**Privacy:**
- The password exists only in the form until a sign-in attempt starts.
- The session key exists only inside `importAddonCollection` and is revoked with `logout` straight after the import.
- Neither is stored or logged; only the account e-mail and the import time are remembered on the device.
- Updating the addons later asks for the password again.

**Not implemented:**
- keeping a signed-in session;
- pushing changes back to the account;
- library and watch-progress sync. My List and progress stay on the device.

The boundary for library sync is `library/sync.ts` (`LibrarySyncAdapter`, local-only today).

### Path for full sync (later)

1. Evaluate `@stremio/stremio-core-web` (MIT): it runs stremio-core in a Web Worker and exposes models and actions to JS. Confirm the package's API surface, WASM loading in an Android WebView, and bundle size.
2. Map core `LibraryItem` ↔ LUMIO `LibraryItem`/progress in a `LibrarySyncAdapter`.
3. If a session must persist, keep the auth key only in an Android Keystore-backed store, never in `localStorage`, and never log it.

## Testing against real addons

- `npm run test-addon` starts a controlled fixture addon on `http://127.0.0.1:7010/manifest.json` (local http is allowed for loopback/LAN with a visible warning). Install it from **Addons → Add addon**.
- Unit test `test/unit/addon-http.test.ts` runs that addon on a random port and exercises manifest inspection, catalogs (genre, search), meta, streams, ranking and subtitles over real HTTP.
- Any public HTTPS addon that sends CORS headers (required by the protocol) can be installed the same way in the browser.

## Third-party addon risks

Addons are third-party services. They can see which titles you request, may be unavailable, slow or return wrong data, and may point to content you are not authorised to access. LUMIO treats every addon response as untrusted data: it validates structure, never renders addon text as HTML, never executes addon-provided code, never auto-installs addons, and does not follow addon text as instructions. Only install addons you trust and only use content you are authorised to access.
