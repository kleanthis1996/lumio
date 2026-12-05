# LUMIO onboarding flow

`src/features/onboarding/Onboarding.tsx`. Every screen works with a TV remote (D-pad, OK, Back) and only uses LUMIO wording. Stremio is named only where consent and recovery require it.

```
Language ─▶ Welcome ─┬─▶ Create account ─▶ Subtitle languages ─▶ Preparing your LUMIO ─▶ Optional services ─▶ Home
                     ├─▶ Sign in (phone QR, or e-mail + password) ─▶ Preparing your LUMIO ─▶ …
                     ├─▶ Try with demo content ─▶ Home
                     └─▶ Continue without an account ─▶ Home
```

## Create account

`src/features/account/CreateAccount.tsx`: e-mail, password, confirm password, and one switch to accept the Terms of Service and Privacy Policy.

- **The disclosure, shown where consent is given:** "LUMIO accounts are provided by Stremio, so creating one also creates a Stremio account with this e-mail and password, under Stremio's terms." It also shows the Stremio terms and privacy addresses, and LUMIO's own once `src/config/legal.ts` is filled in.
- **Checked before anything is sent:**
  - a valid e-mail;
  - at least 8 characters, with a letter and a number;
  - both passwords match;
  - terms accepted.
- **Server answers become LUMIO messages:**
  - e-mail already in use: offers "Sign in instead" with the e-mail filled in;
  - other refusals;
  - too many attempts;
  - no connection;
  - service problems.

  The raw error is never shown.
- The password fields are cleared after every attempt. Marketing consent is never given on the user's behalf.

## Sign in

The existing sign-in, reworded:
- the QR code approved on the phone, so no password is typed on the TV;
- or e-mail and password;
- **Forgot your password?** shows a QR code for the provider's reset page.

Returning users skip the language step: their preferences come back from the LUMIO cloud when they pick their profile.

## Choose your subtitle languages

`src/features/preferences/SubtitleLanguages.tsx`:
- Greek, then English, to start with;
- move up or down, remove;
- **Add a language** opens a search box with suggestions, instead of a long list on the TV;
- **Continue without subtitles** turns subtitles off but keeps the list for later.

## Preparing your LUMIO

`src/services/setupRunner.ts` runs these steps. Each one turns done only after its operation really succeeded. There is no percentage and no simulated progress.

| Step | Done when | Otherwise |
|---|---|---|
| Creating your LUMIO profile | the account exists | (setup does not start) |
| Connecting your entertainment account | the LUMIO cloud sign-in worked | warning (try again from Settings); skipped when no cloud is configured |
| Preparing movies and series | an enabled service provides catalogs and details | **failed, the essential step** |
| Configuring streaming services | an enabled service provides streams | warning: "titles may have nowhere to play from" |
| Preparing subtitle preferences | a subtitle service is enabled | warning: "languages saved, no subtitle service yet" |
| Finalising your experience | the essential step succeeded | failed |

- **When the essential step fails:** the user gets **Try again**, a short troubleshooting text, **Continue with limited features**, or **Sign out**.
- **No endless spinner:** the services step has a 30-second limit, so it can't hang.
- **Safe to repeat:** running setup again never duplicates services, resets preferences, overwrites the user's own add-on configurations, or touches the library.
- **Recorded:** the completed setup version is stored on the device (`setupStore`). The package version and per-service state are stored by the service manager.
