# LUMIO cloud (Supabase)

The LUMIO cloud holds what must be the same on every device: profiles, My List, Continue
Watching / progress, preferences, the list of devices, and the Cast channel between the phone
and the TVs. It is **optional and additive**: with no project configured
(`src/config/cloud.ts` empty) every LUMIO app works exactly as before, on its own.

## What is in the repository

| Path | What |
| --- | --- |
| `cloud/supabase/migrations/…_lumio_init.sql` | Tables, row-level security, newest-wins sync functions, Cast channel policies |
| `cloud/supabase/functions/stremio-signin/` | Sign-in with the Stremio account the device already has (`signin.ts` = the logic, unit-tested; `index.ts` = Supabase wiring) |
| `cloud/supabase/config.toml` | Only: the sign-in function is callable before a device is signed in |
| `cloud/test/` | Runs the migration on a local Postgres and tests the security and sync rules (`npm run test:cloud`) |
| `src/cloud/client.ts`, `src/cloud/sync.ts` | The client every app uses (plain fetch) and the merge rules |
| `src/config/cloud.ts` | The project's URL and publishable key (both public by design) |

## Rules it enforces

- **Accounts never see each other.** Every table has row-level security; a profile's rows are
  reachable only by the account that owns the profile. Tested, including writes into another
  account's profile and the Cast channel of another account.
- **Profiles are separate.** Progress, My List and preferences are rows per profile. At most 6.
- **Newest wins.** Each change carries the time the device made it; an older change never
  replaces a newer one (`upsert_progress`, `upsert_library`, `upsert_preferences`). A time more
  than 5 minutes in the future is clamped to now, so a device with a wrong clock cannot freeze
  an item.
- **Identity = the Stremio account.** A device sends the Stremio session key it already holds;
  the function asks Stremio who it belongs to (`getUser`) and signs that LUMIO user in. The
  Stremio password never reaches LUMIO; the session key is not stored or logged; the LUMIO login
  is a hash of the Stremio user id, not the Stremio e-mail.
- **Cast** uses one private Realtime channel per account, `account:<id>`: only devices signed in
  to that account can send or receive on it.

## Setting up the project (once, on your Mac)

1. Create a free project at [database.new](https://database.new) (Supabase). Region: one in
   Europe (Frankfurt is closest to Cyprus). Keep the database password to yourself; LUMIO
   never needs it.
2. **Authentication → Sign In / Providers:** turn **off** "Allow new users to sign up". LUMIO
   accounts are created only by the sign-in function, so nobody can make accounts directly.
3. **Realtime → Settings:** turn off public access to channels (private channels only), so the
   Cast channel policies apply.
4. Install the Supabase CLI and connect the folder (it opens the browser to sign in):
   ```bash
   cd ~/Documents/lumio/cloud
   npx supabase login
   npx supabase link --project-ref <your project id>
   npx supabase db push
   npx supabase functions deploy stremio-signin --no-verify-jwt   # add --use-api if it asks for Docker
   ```
5. **Project Settings → API keys:** copy the **Project URL** and the **publishable** key
   (`sb_publishable_…`). Put them in `src/config/cloud.ts`. Never the secret key: that one
   stays inside Supabase.

## Not verified yet

The migration and its security rules are tested on a local Postgres with stand-ins for
Supabase's `auth` and `realtime` schemas, and the sign-in logic and client are unit-tested. On a
real Supabase project, still to check on first run: the Stremio `getUser` reply, the sign-in
function end to end, and the Realtime channel policies.
