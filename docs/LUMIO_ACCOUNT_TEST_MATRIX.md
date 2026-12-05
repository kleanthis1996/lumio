# Account test matrix

**Mocked** = a fake account service in the test. That proves LUMIO's own logic, **not** that a real account was created or a real service installed. **Real** = against the real services. Nothing is listed as Real yet: the development sandbox has no internet access.

| Area | Case | Test | Kind | Result (2 Dec 2026) |
|---|---|---|---|---|
| Account | Successful registration (body, consent `from: lumio`, no marketing) | `test/unit/account-signup.test.ts`, browser "create a LUMIO account" | Mocked | Pass |
| | Duplicate account → LUMIO message + Sign in instead | same | Mocked | Pass |
| | Invalid e-mail, weak/short password, mismatch, terms | same | Mocked | Pass |
| | Rate limit (429 / "too many"), outage, no session in reply | `account-signup.test.ts` | Mocked | Pass |
| | Login, wrong password | `test/unit/account.test.ts`, browser setup tests | Mocked | Pass |
| | Session restore, refresh, expired → clean sign-out | `test/unit/cloud.test.ts` | Mocked | Pass |
| | Logout (Stremio session revoked after import) | `account.test.ts` | Mocked | Pass |
| | Recovery link | `account-signup.test.ts` | Unit | Pass |
| | Android Keystore storage | — | — | **Not tested** (Kotlin not compiled here) |
| Default services | Correct package, no personal keys | `test/unit/services.test.ts` | Unit | Pass |
| | Install, verify, no duplicates, retry, partial failure, version upgrade, user's own copies kept | `services.test.ts` | Mocked | Pass |
| | Setup steps report only real results; essential failure; timeout | `test/unit/setup.test.ts` | Mocked | Pass |
| Subtitles | Multiple languages, order, Greek first, English fallback, unsupported code, none available | `test/unit/subtitle-prefs.test.ts` | Unit | Pass |
| | Manual choice remembered; preference persistence and migration | `subtitle-prefs.test.ts`, browser settings test | Unit / browser | Pass |
| | Player applies the list during playback | — | — | **No dedicated browser test**; the choice logic it calls is unit-tested |
| Sync | Other device's changes received, local changes sent, profiles kept apart, newest wins, removals | `test/unit/cloud-sync.test.ts` | Mocked | Pass |
| | Offline: a failed sync keeps local data and retries later | — | — | **No dedicated test** (behaviour: the error is recorded, nothing local is discarded) |
| | Sign in on a real second device | — | — | **Not tested** |
| Platforms | Android TV | — | — | **Not tested** on a device |
| | webOS | browser tests (same web build) | Browser | Pass; **not tested** on a TV |
| | iOS architecture (shared core builds) | `core-bundle.test.ts` | Unit | Pass; iPad UI not updated |

Before release, test for real:
1. Create a new account and confirm it can sign in to stremio.com.
2. Try a duplicate e-mail and note the exact message.
3. Reset a password.
4. Sign in on a second device and check profiles and preferences come back.
5. Confirm on the Mi Box that the session survives a restart and isn't in WebView storage.
