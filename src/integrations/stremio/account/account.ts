import { t } from '../../../i18n';
/**
 * Stremio ACCOUNT integration boundary.
 *
 * Status: NOT IMPLEMENTED — by design.
 *
 * Account sign-in, addon-collection sync and library sync are not part of the documented
 * Addon Protocol. Stremio's own apps reach them through stremio-core (MIT, Rust), which
 * ships an official WASM/JS bridge: @stremio/stremio-core-web. LUMIO will integrate
 * through that bridge (see docs/STREMIO_INTEGRATION.md) rather than calling guessed or
 * undocumented HTTP endpoints. Until then this adapter honestly reports "unavailable",
 * and the UI never shows a fake login.
 */

export type AccountCapability = 'sign-in' | 'addon-sync' | 'library-sync' | 'watch-progress-sync';

export interface AccountProfile {
  displayName: string;
  /** Never logged, never rendered. */
  readonly authKeyPresent: boolean;
}

export type AccountStatus =
  | { state: 'unavailable'; reason: string }
  | { state: 'signed-out' }
  | { state: 'signing-in' }
  | { state: 'signed-in'; profile: AccountProfile }
  | { state: 'error'; message: string };

export interface AccountAdapter {
  readonly id: string;
  readonly capabilities: ReadonlySet<AccountCapability>;
  status(): AccountStatus;
  signIn(credentials: { email: string; password: string }): Promise<AccountStatus>;
  signOut(): Promise<void>;
  /** Pull the account's installed addon collection (transport URLs). */
  pullAddonCollection(): Promise<string[]>;
}


export class UnavailableAccountAdapter implements AccountAdapter {
  readonly id = 'unavailable';
  readonly capabilities = new Set<AccountCapability>();
  status(): AccountStatus {
    return { state: 'unavailable', reason: t('account.unavailable') };
  }
  async signIn(): Promise<AccountStatus> {
    return this.status();
  }
  async signOut() {}
  async pullAddonCollection(): Promise<string[]> {
    return [];
  }
}

export const accountAdapter: AccountAdapter = new UnavailableAccountAdapter();
