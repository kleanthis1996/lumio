import { accountAdapter, type AccountStatus } from '../integrations/stremio/account/account';
import { createStore, is } from './createStore';

interface SessionState {
  booted: boolean;
  onboardingComplete: boolean;
  account: AccountStatus;
}

export const sessionStore = createStore<SessionState>(
  { booted: false, onboardingComplete: false, account: accountAdapter.status() },
  {
    persist: {
      key: 'session',
      version: 1,
      // The account auth key, when one exists in future, must live in a dedicated secure store — never here.
      pick: (s) => ({ onboardingComplete: s.onboardingComplete }),
      restore: (raw) => (is.record(raw) ? { onboardingComplete: raw.onboardingComplete === true } : null),
    },
  },
);

export const sessionActions = {
  markBooted: () => sessionStore.setState({ booted: true }),
  completeOnboarding: () => sessionStore.setState({ onboardingComplete: true }),
  resetOnboarding: () => sessionStore.setState({ onboardingComplete: false }),
};
