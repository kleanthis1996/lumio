import { useState } from 'react';
import { navigate, paths } from '../../app/router';
import { LumioMark, LumioWordmark } from '../../brand/LumioLogo';
import { Button } from '../../components/buttons/Button';
import { detectDeviceLocale, LOCALES, setLocale, translate, useT, type Locale } from '../../i18n';
import type { ImportResult } from '../../integrations/stremio/account/account';
import { resourceCache } from '../../services/resource';
import { addonActions } from '../../stores/addons';
import { sessionActions, sessionStore } from '../../stores/session';
import { StremioSignIn } from '../account/StremioSignIn';

/**
 * First-run setup, then straight to real content:
 *  1. Language (the device language is suggested and focused).
 *  2. Connect the Stremio account → review its addons → Home with the user's own catalogs.
 *     Alternatives: try the demo library, or continue without an account.
 * Installs from before step 2 existed start directly at step 2 (language already chosen).
 */
export function Onboarding() {
  const tr = useT();
  const { t } = tr;
  const languageChosen = sessionStore.use((s) => s.onboardingComplete);
  const [step, setStep] = useState<'language' | 'account'>(languageChosen ? 'account' : 'language');
  const [busy, setBusy] = useState(false);
  const suggested = detectDeviceLocale();

  const choose = (locale: Locale) => {
    setLocale(locale);
    setStep('account');
  };

  const finish = () => {
    resourceCache.invalidate();
    sessionActions.completeOnboarding();
    sessionActions.completeSourcesSetup();
    navigate(paths.home(), { replace: true });
  };

  const imported = (r: ImportResult) => {
    addonActions.importFromAccount(r.addons);
    sessionActions.accountLinked(r.email);
    finish();
  };

  const demo = async () => {
    setBusy(true);
    await addonActions.installDemo();
    finish();
  };

  return (
    <div className="onboarding" data-nav-scope="" data-nav-zone="content">
      <div className="onboarding__glow" aria-hidden="true" />
      {step === 'language' ? (
        <section className="onboarding__panel onboarding__panel--center" key="language">
          <LumioMark size="6rem" animated />
          {/* Shown in both languages: the user may not read the suggested one. */}
          <h1 className="onboarding__title onboarding__title--md">
            {translate('el', 'onboarding.chooseLanguage')} · {translate('en', 'onboarding.chooseLanguage')}
          </h1>
          <div className="language-choices" data-nav-row="language">
            {LOCALES.map((l) => (
              <button
                key={l.code}
                type="button"
                className="language-choice"
                lang={l.code}
                onClick={() => choose(l.code)}
                data-nav=""
                data-nav-id={`lang:${l.code}`}
                data-nav-autofocus={l.code === suggested ? '' : undefined}
              >
                <span className="language-choice__name">{l.nativeName}</span>
                {l.code === suggested ? <span className="language-choice__hint">{translate(l.code, 'onboarding.suggested')}</span> : null}
              </button>
            ))}
          </div>
        </section>
      ) : (
        <section className="onboarding__panel onboarding__panel--account" key="account">
          <h1 className="onboarding__title onboarding__title--md">{t('account.title')}</h1>
          <p className="onboarding__lead">{t('account.lead')}</p>
          <StremioSignIn
            navPrefix="onboarding"
            onConfirm={imported}
            extraActions={
              <>
                <Button size="lg" icon="play" navId="onboarding:demo" disabled={busy} onClick={() => void demo()}>
                  {t('account.useDemo')}
                </Button>
                <Button size="lg" navId="onboarding:skip" disabled={busy} onClick={finish}>
                  {t('account.skip')}
                </Button>
                {!languageChosen ? (
                  <Button size="lg" icon="back" navId="onboarding:back" onClick={() => setStep('language')}>
                    {t('onboarding.changeLanguage')}
                  </Button>
                ) : null}
              </>
            }
          />
        </section>
      )}
    </div>
  );
}

export function Splash({ status }: { status: string }) {
  return (
    <div className="splash" role="status" aria-label={status}>
      <div className="splash__inner">
        <LumioMark size="8rem" animated />
        <span className="splash__word" aria-hidden="true">
          <LumioWordmark height="2.2rem" />
        </span>
        <span className="splash__status">{status}</span>
      </div>
    </div>
  );
}
