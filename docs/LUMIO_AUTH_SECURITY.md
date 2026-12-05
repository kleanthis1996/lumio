# Authentication security

## Passwords

- The password exists only in the sign-up or sign-in screen's memory until it is sent, and the field is cleared right after.
- It is sent only to the account provider (`api.strem.io`):
  - on Android TV by the native host, which allows only a fixed list of requests (`login`, `register`, `addonCollectionGet`, `logout`, and the link create/read calls);
  - elsewhere by `fetch`, without cookies or referrer.
- Never stored, never logged, never sent to the LUMIO cloud.

## Sessions

- The Stremio session key is used for one sign-in, then revoked. The LUMIO cloud receives it once, to ask Stremio who it belongs to, and does not store or log it.
- The device keeps only the LUMIO cloud session (access and refresh token):

| Platform | Where the session is stored |
|---|---|
| Android TV | Android Keystore: AES-256-GCM, key never leaves the Keystore (`android/.../security/SecureStore.kt`, `LumioNative.secureGet/secureSet`). A session saved by an older version is moved there on first start. **Kotlin not compiled or run in development: verify on a device.** |
| LG webOS | The app's own storage. webOS gives web apps no secure key store; the storage is private to the app on the TV. Documented limitation. |
| iOS | Keychain (`ios/LUMIO/Support/Keychain.swift`), as before. |
| Browser (development) | Local storage. |

- Tokens never appear in errors, logs or analytics. LUMIO has no analytics.

## The cloud

- Every table has row-level security: a user can only read and write their own profiles' rows (`cloud/supabase/migrations`, tested in `cloud/test/rls.test.sql`).
- The user is identified by the session, never by an id the device sends.
- A session key is accepted only in a plausible shape. An invalid one gets a plain 401, with no details.

## Validation and transport

- E-mail and password are checked before sending.
- Server replies are parsed defensively and capped in size.
- The raw server message is kept for diagnostics only and never shown.
- HTTPS everywhere. The QR sign-in only accepts links on Stremio's own domains.
