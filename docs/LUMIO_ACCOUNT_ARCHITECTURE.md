# LUMIO account architecture

Product decision (founder, 2 Dec 2026): a LUMIO account **is a Stremio account** created from a LUMIO-branded screen. LUMIO keeps no second password and runs no password database of its own.

## The parts, kept separate

| Concept | Where it lives | Source of truth |
|---|---|---|
| Account identity (e-mail + password) | Stremio's account service (`api.strem.io`) | Stremio |
| LUMIO user (profiles, library, progress, preferences, devices) | LUMIO cloud (Supabase), keyed by a one-way hash of the Stremio user id (`cloud/supabase/functions/stremio-signin`) | LUMIO cloud |
| Session on this device | The LUMIO cloud session (access + refresh token). No Stremio session is kept: it is used once, then revoked (`logout`) | Device secure storage (see [LUMIO_AUTH_SECURITY.md](LUMIO_AUTH_SECURITY.md)) |
| Default services | `src/config/LUMIO_DEFAULT_SERVICES.json` + `src/services/serviceManager.ts`, installed in LUMIO's own add-on list (never written to the Stremio account) | The package file |
| The user's own add-ons | Read once from the Stremio account at sign-in, then kept in LUMIO | Stremio account (re-import from Settings) |
| Subtitle and audio preferences | Per device, synced per profile through the LUMIO cloud | Newest change wins |

Existing architecture reused (nothing replaced): the Stremio client (`src/integrations/stremio/account/`), the Android native request bridge, the cloud sign-in function, profiles and sync (`src/stores/cloud.ts`), the add-on store, the player's subtitle discovery.

## Verified API operations

All verified from Stremio's own open-source code (not from documentation for third parties; there is none):

| Operation | Request | Source |
|---|---|---|
| Create account | `POST https://api.strem.io/api/register` `{ type: "Register", email, password, gdpr_consent: { tos, privacy, marketing, from } }` → `{ result: { authKey, user } }` | stremio-core `AuthRequest::Register`, `GDPRConsent`, `AuthResponse`; stremio-web `routes/Intro/Intro.js` (sends `from: "web"`; LUMIO sends `from: "lumio"`) |
| Sign in | `login` `{ type: "Login", email, password, facebook: false }` | stremio-core, stremio-api-client |
| Sign in from phone | `link.stremio.com/api/v2/create` and `…/read` | stremio-core link model |
| Read add-ons | `addonCollectionGet` | stremio-core |
| End session | `logout` | stremio-core |
| Identify the user (cloud) | `getUser` | stremio-api-client |
| Errors | `{ error: { message, code } }`; no list of codes is published | stremio-core `APIError` |
| Password recovery | No API. Stremio's own app opens `https://www.strem.io/reset-password/<email>` | stremio-web `PasswordResetModal.js` |
| Terms / privacy | `https://www.stremio.com/tos`, `https://www.stremio.com/privacy` | stremio-web `Intro.js` |

**Not verified** (needs a real test against Stremio, which the development sandbox cannot reach):

- whether `register` requires e-mail verification before the account works. Stremio's app signs in immediately after registering, so LUMIO expects the same;
- the exact error messages for a duplicate e-mail or a rejected password. LUMIO maps them from the message text ("already", "exists"…); anything else becomes a general "couldn't create the account" message;
- whether Stremio rate-limits registration, and how (HTTP 429 and "too many" messages are handled).

## Lifecycle

1. **Sign-up / sign-in:** the password goes straight to Stremio (via the native host on Android, `fetch` elsewhere). LUMIO receives a Stremio session key.
2. LUMIO reads the add-on list with that key, then signs in to the LUMIO cloud with it (the cloud asks Stremio who it belongs to).
3. The Stremio session is revoked immediately (`logout`). The device keeps only the LUMIO cloud session.
4. **Expiry:** the cloud session refreshes itself a minute before it expires. A refused refresh signs the device out cleanly (no loop) and the user signs in again.
5. **Sign-out** from setup ("Sign out") forgets the cloud session and the imported add-ons; Settings keeps its existing cloud sign-out.

## Outstanding legal and API questions (for the founder)

1. **Third-party use of the account API.** Stremio publishes no terms for apps that create accounts on its service. Its General Terms (effective 30 Aug 2020) say users accept the terms themselves when registering, must not share credentials with third parties, and that content access is for personal, non-commercial use. LUMIO shows Stremio's terms at the point of consent and sends the password only to Stremio, but **written permission from Stremio** is the only way to be sure, especially for a commercial product.
2. **Branding.** Stremio's name is used only where the law and its terms require it (the consent line, the password note, recovery). No Stremio logo or artwork is used anywhere. Section 7.10 of its terms reserves its logos and trademarks.
3. **LUMIO's own Terms and Privacy Policy** do not exist yet. Set `src/config/legal.ts` once they do; the sign-up screen will show them next to Stremio's.
4. **Account deletion:** a LUMIO user's cloud data is deleted with their profiles (`on delete cascade`). Deleting the underlying Stremio account is done on Stremio's side; LUMIO has no API for it.
5. **Data retention** in the LUMIO cloud is not yet written down in a privacy policy.
