/**
 * LUMIO cloud sign-in with a Stremio account (pure logic; index.ts wires it to Supabase).
 *
 * The device sends the Stremio session key it already holds. The function asks Stremio who
 * that session belongs to (`getUser`, the account call used by Stremio's own MIT-licensed
 * clients) and signs the matching LUMIO user in, creating it the first time.
 *
 * Privacy: the Stremio password never comes here; the session key is used for that one call and
 * is neither stored nor logged; the LUMIO user is keyed by a hash of the Stremio user id, not by
 * the Stremio e-mail.
 */

export interface Session {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  user_id: string;
}

export interface SignInDeps {
  /** The Stremio user id for this session key, or null when Stremio says it is not valid. */
  stremioUserId(authKey: string): Promise<string | null>;
  /** Creates the LUMIO user for this address if it does not exist yet. */
  ensureUser(email: string): Promise<void>;
  /** A fresh LUMIO session for an existing user. */
  sessionFor(email: string): Promise<Session>;
  sha256Hex(text: string): Promise<string>;
}

export interface Reply {
  status: number;
  body: Record<string, unknown>;
}

/** Stremio session keys are opaque tokens: only a plausible shape is accepted. */
export const isAuthKeyShape = (v: unknown): v is string => typeof v === 'string' && /^[\w.~+/=-]{16,512}$/.test(v);

/** The LUMIO login name for a Stremio account: derived, not reversible, never mailed. */
export async function lumioEmailFor(stremioUserId: string, sha256Hex: (t: string) => Promise<string>): Promise<string> {
  return `stremio-${(await sha256Hex(`lumio:${stremioUserId}`)).slice(0, 40)}@users.lumio.invalid`;
}

export async function stremioSignIn(body: unknown, deps: SignInDeps): Promise<Reply> {
  const authKey = body && typeof body === 'object' ? (body as { authKey?: unknown }).authKey : undefined;
  if (!isAuthKeyShape(authKey)) return { status: 400, body: { error: 'bad_request' } };
  let id: string | null;
  try {
    id = await deps.stremioUserId(authKey);
  } catch {
    return { status: 502, body: { error: 'stremio_unavailable' } };
  }
  if (!id) return { status: 401, body: { error: 'stremio_session_invalid' } };
  const email = await lumioEmailFor(id, deps.sha256Hex);
  await deps.ensureUser(email);
  const session = await deps.sessionFor(email);
  return { status: 200, body: { ...session } };
}

/** Reads the user id from Stremio's `getUser` reply (`{ result: { _id } }`); anything else → null. */
export function stremioUserIdFrom(reply: unknown): string | null {
  if (!reply || typeof reply !== 'object') return null;
  const result = (reply as { result?: unknown }).result;
  if (!result || typeof result !== 'object') return null;
  const id = (result as { _id?: unknown })._id;
  return typeof id === 'string' && /^[\w-]{6,64}$/.test(id) ? id : null;
}
