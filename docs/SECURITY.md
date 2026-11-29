# Security & privacy

## Threat model
LUMIO talks to third-party addons chosen by the user. Every addon response — manifests, catalog entries, metadata, stream objects, subtitles — is **untrusted data**. Addon text is never interpreted as instructions, markup or code.

## Controls

| Area | Control | Where |
| --- | --- | --- |
| Addon URLs | https only; plain http only for loopback/LAN hosts (with a visible warning); `stremio://` rewritten to https; userinfo (`user:pass@`) rejected; non-http schemes rejected; length cap | `utils/url.ts → normalizeManifestUrl` |
| Installation | Never automatic; the user reviews the validated manifest (name, host, resources, types, P2P/adult/configurable flags, warnings) and confirms | `features/addons`, `addons/install.ts` |
| Manifest validation | Required fields, type checks, length caps, control-character stripping, duplicate catalogs dropped, unknown resources flagged, stored manifests re-validated on load | `addons/manifest.ts`, `stores/addons.ts` |
| Remote content | Metas, videos, streams, subtitles structurally validated and size-capped; image URLs limited to http(s)/`data:image`; external links http(s) only and opened with `noopener,noreferrer` | `metadata/normalize.ts`, `streams/streams.ts`, `subtitles/subtitles.ts`, `utils/url.ts` |
| Rendering | All addon text rendered as React text nodes; no `dangerouslySetInnerHTML`; no `eval`; addon scripts are never executed | whole codebase |
| Requests | Timeouts, response size limit (8 MB), retries only for transient errors, `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`, cancellation on navigation | `client/http.ts` |
| Logging | URLs reduced to origin + masked path segments; secret-looking keys masked; errors never embed URLs | `utils/logger.ts`, `client/errors.ts` |
| Secrets | No credentials in source. Stremio sign-in (addon import): the default QR flow never handles the password; with e-mail sign-in the password stays in the form only until the attempt starts; the session key lives only inside one import and is revoked with `logout`; neither is stored or logged (e2e-tested); only the account e-mail is remembered. A persistent session, if ever added, must use an Android Keystore-backed store, never `localStorage` | `account/account.ts`, `account/stremioApi.ts` |
| Account import | Only the user's own collection, after sign-in and a review screen; each addon validated like a manual one; local-only (`org.stremio.local`) and invalid entries skipped; not gated by experience level because signing in is the consent | `stores/addons.ts → importFromAccount` |
| Native API call | `LumioNative.stremioApi` allows only `login`, `addonCollectionGet` and `logout` on `https://api.strem.io` and the device-link `create`/`read` GETs on `https://link.stremio.com` (link code checked against `^[A-Za-z0-9_-]{1,32}$`); it answers only while the app origin is loaded, caps the body (64 kB) and the reply (8 MB), and never logs the body | `android/…/bridge/LumioBridge.kt` |
| Storage | Versioned, validated on read; corrupt data discarded; Settings → Storage shows usage and clears data | `stores/createStore.ts` |
| Experience levels | Privileged actions (`install/remove/setEnabled/move` addons, demo toggle, PIN changes) check the level inside the action; hidden routes render an explanation, not the tool | `stores/experience.ts`, `stores/addons.ts` |
| PIN | Optional 4-digit PIN; stored only as SHA-256(salt + PIN) with a 16-byte random salt; 5 wrong attempts → 60 s lockout; needed to raise the level, never to lower it. It is a household convenience lock, not strong authentication | `stores/experience.ts` |
| LUMIO AI | On-device only; no request text leaves the device | `services/ai` |
| Voice input | Uses the platform's own recogniser (Android SpeechRecognizer via `LumioNative.startSpeech`, or the browser's Web Speech API); LUMIO never records or stores audio, keeps only the recognised text (capped at 300 chars) for the current screen. `RECORD_AUDIO` is requested only when the user presses "Speak"; language argument validated (`^[a-z]{2}(-[A-Z]{2})?$`); recogniser stopped when the app pauses. The recogniser itself may use the platform vendor's online service (Google on Android TV) — stated on the AI screen | `services/voice/voice.ts`, `android/…/voice/SpeechInput.kt` |
| Trailers | Only YouTube ids listed by the catalog's metadata (shape-checked `^[\w-]{6,20}$`) are played, in YouTube's privacy-enhanced embed (`youtube-nocookie.com`), in a sandboxed (`allow-scripts allow-same-origin allow-presentation`), `inert`, non-focusable iframe. Messages from the frame are accepted only from YouTube origins and from that frame, and only three player states are read. Setting "Trailers: Off" creates no frame at all | `features/trailers`, `scripts/csp.mjs` |
| Content-Security-Policy | Production builds: scripts only from the app itself, no `eval`, no plugins, no frames except YouTube's embedded player (trailers), no workers, no form posts, no `<base>`; e2e test asserts zero violations | `scripts/csp.mjs`, `scripts/build.mjs`, `vite.config.ts` |
| Android host | UI served from `https://appassets.androidplatform.net` via WebViewAssetLoader; file/content access off; mixed content blocked; the WebView's main frame can never navigate to another origin (sub-frames — only the CSP-allowed trailer player — load inside their frame); the bridge answers only while the top frame is the app origin; bridge arguments validated (http(s) URLs only, ids, finite numbers); torrent loads refused; native errors carry error-code names, never URLs; `allowBackup=false` | `android/app/…/MainActivity.kt`, `bridge/LumioBridge.kt` |
| Diagnostics | `window.__lumioDebug` exposes only playback attempt outcomes/phase (no URLs, no tokens) | `stores/playback.ts` |

## Privacy boundaries
- Addons see the titles you browse and play. LUMIO shows the host of each addon so you know who you are talking to.
- My List, progress, watched state, search history and preferences are stored **only on this device**.
- Trailers are played by YouTube's embedded player, so YouTube receives the request for that trailer (privacy-enhanced mode, no cookies until the viewer interacts). "Trailers: Off" avoids any request to YouTube.
- Voice: the spoken words are turned into text by the TV's speech service (on Android TV usually Google's); LUMIO only receives the text.
- The development `index.html` loads Manrope from Google Fonts. Packaged TV builds should self-host the font so no third-party request is made (see `DEVELOPMENT.md`).
- Configured addon URLs often embed API keys in their path. They are stored locally (needed to call the addon), never logged in clear, and only the host is displayed in the UI.

## Third-party addon risks
Addons may be slow, unavailable, return incorrect data, track requests, or point to content you are not authorised to access. LUMIO does not host or provide media. Only install addons you trust.

## Dependency & licence review
Runtime dependencies: `react`, `react-dom` (MIT). Dev dependencies: Vite, @vitejs/plugin-react, esbuild, TypeScript, ESLint + typescript-eslint, react-hooks plugin, playwright-core (all MIT / Apache-2.0 / BSD). No code was copied from Stremio repositories. Stremio account requests follow the format of Stremio's MIT-licensed `stremio-api-client` and stremio-core (no code copied); stremio-core is the planned path for full sync; stremio-web is GPL-2.0 and is used for reference only.

## Known gaps
- The Content-Security-Policy (`scripts/csp.mjs`) is applied to production builds only; the Vite dev server and the single-file preview run without it. `style-src` allows inline style attributes (React).
- The Android host (`android/`) has not been built or security-reviewed on a device yet.
- `connect-src *` is inherent to an addon client: users can add any https addon.
