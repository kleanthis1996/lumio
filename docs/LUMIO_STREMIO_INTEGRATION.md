# LUMIO and Stremio: how the account layer is built

Status: written on 5 Dec 2026 from reading `lumio-accounts.patch` and the repository's `docs/STREMIO_INTEGRATION.md`. The code was not run for this document, and no real Stremio account or service was tested (the development sandbox has no internet).

This document covers the account layer added by `lumio-accounts.patch`. The add-on protocol, catalogs, search, metadata, streams, the HTTP client and add-on risks are described in [STREMIO_INTEGRATION.md](STREMIO_INTEGRATION.md) and have not changed. Details and sources for each API call are in [LUMIO_ACCOUNT_ARCHITECTURE.md](LUMIO_ACCOUNT_ARCHITECTURE.md).

## Two separate uses of Stremio

| Use | What LUMIO does | Where |
|---|---|---|
| Add-on protocol | Talks to Stremio-compatible add-ons over HTTP | `src/integrations/stremio/*` (unchanged) |
| Account | Creates or signs in an account at Stremio's account service, reads the account's add-ons once, then ends that session | `src/integrations/stremio/account/` |

## Where the code is

| Part | File |
|---|---|
| Requests and replies, with two ways to send them (native host on Android TV, `fetch` elsewhere) | `src/integrations/stremio/account/stremioApi.ts` |
| Create account, validate the sign-up form, sign in, sign in from a phone, read add-ons, password-recovery link, terms and privacy addresses | `src/integrations/stremio/account/account.ts` |
| Screens | `src/features/account/CreateAccount.tsx`, `src/features/account/StremioSignIn.tsx` |
| Setup after sign-up or sign-in | `src/services/setupRunner.ts` |
| Default services (not part of the account) | `src/config/LUMIO_DEFAULT_SERVICES.json`, `src/services/serviceManager.ts` |
| Android allow-list of account requests | `android/app/src/main/java/app/lumio/tv/bridge/LumioBridge.kt` |

The screens call these functions and do not build Stremio requests themselves. LUMIO did not create the separate classes proposed in the product brief (an auth service, an account service, an add-on service and so on). It reused the existing module layout.

## What Stremio holds, and what LUMIO holds

| Data | Source of truth |
|---|---|
| E-mail and password | Stremio |
| The user's own add-ons | Stremio account (read once at sign-in; imported again from Settings) |
| Profiles, library, progress, subtitle and audio preferences, devices | LUMIO cloud |
| The session on a device | LUMIO cloud session, in secure storage where the platform has it |
| LUMIO's default services | The package file, installed in LUMIO's own add-on list |

LUMIO does not use Stremio's own library or watch-progress sync. Nothing is written back to the Stremio account.

## How tied LUMIO is to Stremio

- The password goes only to Stremio. The Stremio session key is used once and revoked, so the device keeps no Stremio session.
- The LUMIO cloud identifies a user by a one-way hash of the Stremio user id, learned when the cloud sign-in asks Stremio who the key belongs to. Moving to another identity provider later would therefore need a migration step for existing users. That step does not exist.
- Everything else (preferences, profiles, navigation, default services) is stored in LUMIO and does not call Stremio.

## What is verified and what is not

- Request formats come from Stremio's own open-source code (listed in LUMIO_ACCOUNT_ARCHITECTURE.md). No third-party API documentation exists.
- **Not verified against the real service:** whether sign-up needs e-mail verification, the exact error for a duplicate e-mail or a rejected password, and how sign-up is rate-limited. The error mapping is from message text, and anything unrecognised becomes a general message.
- **Not settled:** written permission from Stremio for third-party account creation, especially for commercial use. See "Outstanding legal and API questions" in LUMIO_ACCOUNT_ARCHITECTURE.md.
- Account deletion on Stremio's side is not available through LUMIO. Deleting a LUMIO user removes their cloud data.

## Tests

The account tests (`test/unit/account-signup.test.ts`, `test/unit/account.test.ts`, `test/unit/cloud.test.ts`) use a fake account service. They show LUMIO's own logic works. They do not show that a real account can be created. The list is in [LUMIO_ACCOUNT_TEST_MATRIX.md](LUMIO_ACCOUNT_TEST_MATRIX.md).
