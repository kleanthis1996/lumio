import { useState } from 'react';
import { navigate, paths } from '../../app/router';
import { LumioMark } from '../../brand/LumioLogo';
import { Button } from '../../components/buttons/Button';
import { Icon } from '../../components/icons';
import { detectDeviceLocale, LOCALES, setLocale, translate, useT, type Locale } from '../../i18n';
import { resourceCache } from '../../services/resource';
import { addonActions } from '../../stores/addons';
import { sessionActions } from '../../stores/session';

/**
 * Two short steps, no accounts, no technical choices:
 *  1. Language (the device language is suggested and focused).
 *  2. Welcome → Start watching. Content sources are set up automatically.
 */
export function Onboarding() {
  const tr = useT();
  const { t } = tr;
  const [step, setStep] = useState<'language' | 'welcome'>('language');
  const [busy, setBusy] = useState(false);
  const suggested = detectDeviceLocale();

  const choose = (locale: Locale) => {
    setLocale(locale);
    setStep('welcome');
  };

  const start = async () => {
    setBusy(true);
    await addonActions.installDefaults();
    resourceCache.invalidate();
    sessionActions.completeOnboarding();
    navigate(paths.home(), { replace: true });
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
        <section className="onboarding__panel onboarding__panel--center" key="welcome">
          <LumioMark size="6rem" animated />
          <h1 className="onboarding__title">{t('onboarding.welcome')}</h1>
          <p className="onboarding__lead">{t('onboarding.lead')}</p>
          <ol className="steps-simple">
            <li>
              <Icon name="discover" size="2rem" />
              {t('onboarding.step1')}
            </li>
            <li>
              <Icon name="play" size="2rem" />
              {t('onboarding.step2')}
            </li>
            <li>
              <Icon name="sparkle" size="2rem" />
              {t('onboarding.step3')}
            </li>
          </ol>
          <div className="onboarding__actions" data-nav-row="ob-welcome">
            <Button variant="primary" size="lg" icon="play" autoFocus disabled={busy} navId="onboarding:start" onClick={() => void start()}>
              {busy ? t('onboarding.settingUp') : t('onboarding.start')}
            </Button>
            <Button size="lg" icon="back" navId="onboarding:back" onClick={() => setStep('language')}>
              {t('onboarding.changeLanguage')}
            </Button>
          </div>
          <p className="footnote footnote--center">{t('onboarding.demoNote')}</p>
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
        <span className="splash__word">LUMIO</span>
        <span className="splash__status">{status}</span>
      </div>
    </div>
  );
}
