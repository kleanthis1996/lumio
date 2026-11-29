// Supabase Edge Function (Deno): POST { authKey } → a LUMIO session. See signin.ts.
// Deploy: supabase functions deploy stremio-signin --no-verify-jwt   (callers are not signed in yet)
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { stremioSignIn, stremioUserIdFrom, type SignInDeps } from './signin.ts';

// Supabase is replacing the legacy anon / service_role keys with publishable / secret keys
// (end of 2026). Both are read: the new ones as JSON maps (name → key), the legacy ones as text.
const firstKey = (name: string): string | undefined => {
  const raw = Deno.env.get(name);
  if (!raw) return undefined;
  try {
    const map = JSON.parse(raw) as Record<string, string>;
    return map.default ?? Object.values(map)[0];
  } catch {
    return raw;
  }
};
const url = Deno.env.get('SUPABASE_URL')!;
const serviceKey = firstKey('SUPABASE_SECRET_KEYS') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const anonKey = firstKey('SUPABASE_PUBLISHABLE_KEYS') ?? Deno.env.get('SUPABASE_ANON_KEY')!;
const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

const deps: SignInDeps = {
  async stremioUserId(authKey) {
    const r = await fetch('https://api.strem.io/api/getUser', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'GetUser', authKey }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`stremio ${r.status}`);
    return stremioUserIdFrom(await r.json());
  },
  async ensureUser(email) {
    const { error } = await admin.auth.admin.createUser({ email, email_confirm: true });
    // Already there is the normal case after the first sign-in.
    if (error && !/already|exists|registered/i.test(error.message)) throw error;
  },
  async sessionFor(email) {
    // A one-time sign-in link, redeemed here at once: nothing is e-mailed.
    const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
    if (error || !data.properties?.hashed_token) throw error ?? new Error('no link');
    const client = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: s, error: e2 } = await client.auth.verifyOtp({ token_hash: data.properties.hashed_token, type: 'email' });
    if (e2 || !s.session) throw e2 ?? new Error('no session');
    return { access_token: s.session.access_token, refresh_token: s.session.refresh_token, expires_at: s.session.expires_at ?? 0, user_id: s.session.user.id };
  },
  async sha256Hex(text) {
    const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
  },
};

// TVs call from file:// (LG) and app assets (Android): any origin, never cookies.
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type, apikey, authorization', 'access-control-allow-methods': 'POST, OPTIONS' };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return new Response(null, { status: 405, headers: cors });
  let body: unknown = null;
  try {
    body = await req.json();
  } catch {
    /* handled as bad_request */
  }
  try {
    const reply = await stremioSignIn(body, deps);
    return Response.json(reply.body, { status: reply.status, headers: cors });
  } catch {
    // No details: they could include the session key in a message.
    return Response.json({ error: 'sign_in_failed' }, { status: 500, headers: cors });
  }
});
