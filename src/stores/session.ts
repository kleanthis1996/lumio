import type { AccountStatus } from '../integrations/stremio/account/account';
import { createStore, is } from './createStore';

interface SessionState {
  booted: boolean;
  onboardingComplete: boolean;
  /**
   * The "content sources" setup step was completed (Stremio account import, demo, or skipped).
   * Installs from before this step existed have it unset, so they see the step once.
   */
  sourcesSetUp: boolean;
  /** Only the e-mail of the linked account and when addons were last imported — never a password or session key. */
  account: AccountStatus;
  accountImportedAt: number | null;
}

export const sessionStore = createStore<SessionState>(
  { booted: false, onboardingComplete: false, sourcesSetUp: false, account: { state: 'signed-out' }, accountImportedAt: null },
  {
    persist: {
      key: 'session',
      version: 1,
      pick: (s) => ({ onboardingComplete: s.onboardingComplete, sourcesSetUp: s.sourcesSetUp, account: s.account, accountImportedAt: s.accountImportedAt }),
      restore: (raw) => {
        if (!is.record(raw)) return null;
        const acc = raw.account;
        const account: AccountStatus =
          is.record(acc) && acc.state === 'linked' && typeof acc.email === 'string' ? { state: 'linked', email: acc.email.slice(0, 200) } : { state: 'signed-out' };
        return {
          onboardingComplete: raw.onboardingComplete === true,
          sourcesSetUp: raw.sourcesSetUp === true,
          account,
          accountImportedAt: typeof raw.accountImportedAt === 'number' ? raw.accountImportedAt : null,
        };
      },
    },
  },
);

export const sessionActions = {
  markBooted: () => sessionStore.setState({ booted: true }),
  completeOnboarding: () => sessionStore.setState({ onboardingComplete: true }),
  resetOnboarding: () => sessionStore.setState({ onboardingComplete: false, sourcesSetUp: false }),
  completeSourcesSetup: () => sessionStore.setState({ sourcesSetUp: true }),
  accountLinked: (email: string) => sessionStore.setState({ account: { state: 'linked', email }, accountImportedAt: Date.now() }),
  forgetAccount: () => sessionStore.setState({ account: { state: 'signed-out' }, accountImportedAt: null }),
};
