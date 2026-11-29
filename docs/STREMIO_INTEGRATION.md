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
| Stremio account API | Sign-in, addon-collection sync, library sync | **Not implemented — by design** (see below) |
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

## Not implemented: Stremio account

Sign-in, addon-collection sync and library/progress sync are **not part of the documented Addon Protocol**. Stremio's own apps reach them through stremio-core. LUMIO deliberately does **not** call guessed or undocumented endpoints and never shows a fake login.

The boundary is in place:
- `account/account.ts` — `AccountAdapter` interface; the current `UnavailableAccountAdapter` reports `unavailable` with an explanation shown in Onboarding and Settings → Account.
- `library/sync.ts` — `LibrarySyncAdapter` interface; current implementation is local-only.

### Integration path (recommended)

1. Evaluate `@stremio/stremio-core-web` (MIT): it runs stremio-core in a Web Worker and exposes models and actions to JS. Confirm the published package's API surface, worker/WASM loading in Vite and in an Android WebView, and bundle size.
2. Implement `StremioCoreAccountAdapter implements AccountAdapter` using core's `Ctx` actions (authenticate, logout, addon collection) — using only the action enums core exposes as its public API (`src/runtime/msg/action.rs`).
3. Implement `StremioCoreLibrarySync implements LibrarySyncAdapter` mapping core `LibraryItem` ↔ LUMIO `LibraryItem`/progress.
4. Store the auth key only in a dedicated secure store (Android Keystore-backed on TV; never `localStorage` in production), never log it.
5. For native Android, use core directly via JNI/UniFFI instead of the WASM bridge (see `ANDROID_TV.md`).

## Testing against real addons

- `npm run test-addon` starts a controlled fixture addon on `http://127.0.0.1:7010/manifest.json` (local http is allowed for loopback/LAN with a visible warning). Install it from **Addons → Add addon**.
- Unit test `test/unit/addon-http.test.ts` runs that addon on a random port and exercises manifest inspection, catalogs (genre, search), meta, streams, ranking and subtitles over real HTTP.
- Any public HTTPS addon that sends CORS headers (required by the protocol) can be installed the same way in the browser.

## Third-party addon risks

Addons are third-party services. They can see which titles you request, may be unavailable, slow or return wrong data, and may point to content you are not authorised to access. LUMIO treats every addon response as untrusted data: it validates structure, never renders addon text as HTML, never executes addon-provided code, never auto-installs addons, and does not follow addon text as instructions. Only install addons you trust and only use content you are authorised to access.
