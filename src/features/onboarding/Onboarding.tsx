import { useEffect, useRef, useState } from 'react';
import { navigate, paths } from '../../app/router';
import { LumioMark, LumioWordmark } from '../../brand/LumioLogo';
import { Button } from '../../components/buttons/Button';
import { Icon } from '../../components/icons';
import { Spinner } from '../../components/feedback/Feedback';
import { detectDeviceLocale, LOCALES, setLocale, translate, useT, type Locale } from '../../i18n';
import type { ImportResult } from '../../integrations/stremio/account/account';
import { resourceCache } from '../../services/resource';
import { DEFAULT_PACKAGE } from '../../services/serviceManager';
import { runSetup, SETUP_STEPS, type SetupStep } from '../../services/setupRunner';
import { addonActions, addonStore } from '../../stores/addons';
import { signOutOfCloud } from '../../stores/cloud';
import { preferencesStore, setPreference } from '../../stores/preferences';
import { sessionActions, sessionStore } from '../../stores/session';
import { CreateAccount } from '../account/CreateAccount';
import { StremioSignIn } from '../account/StremioSignIn';
import { SubtitleLanguages } from '../preferences/SubtitleLanguages';
import { ServicesPanel } from '../services/ServicesPanel';

type Step = 'language' | 'welcome' | 'create' | 'signin' | 'subtitles' | 'preparing' | 'services';

/**
 * First run, in LUMIO's own terms:
 *  1. Language (the device language is suggested and focused).
 *  2. Welcome: create a LUMIO account, sign in, or try the demo.
 *  3. New accounts choose their subtitle languages (Greek, then English, to start with).
 *  4. "Preparing your LUMIO": real steps (services/setupRunner.ts), never a fake progress bar.
 *  5. Optional services, if any can be offered (all off), then Home.
 * Installs from before the welcome step existed start at the welcome step (language already chosen).
 */
export function Onboarding() {
  const tr = useT();
  const { t } = tr;
  const languageChosen = sessionStore.use((s) => s.onboardingComplete);
  const [step, setStep] = useState<Step>(languageChosen ? 'welcome' : 'language');
  const [busy, setBusy] = useState(false);
  const [signInEmail, setSignInEmail] = useState('');
  const account = useRef<ImportResult | null>(null);
  const suggested = detectDeviceLocale();

  const choose = (locale: Locale) => {
    setLocale(locale);
    setStep('welcome');
  };

  const finish = () => {
    resourceCache.invalidate();
    sessionActions.completeOnboarding();
    sessionActions.completeSourcesSetup();
    navigate(paths.home(), { replace: true });
  };

  const afterSetup = () => {
    // Optional services are offered next, all off; nothing is added unless the user turns it on.
    if (DEFAULT_PACKAGE.services.some((s) => s.level === 'optional' && s.manifestUrl)) setStep('services');
    else finish();
  };

  const accountReady = (r: ImportResult, isNew: boolean) => {
    account.current = r;
    addonActions.importFromAccount(r.addons);
    sessionActions.accountLinked(r.email);
    // New accounts choose subtitle languages; returning users get theirs back from their account.
    setStep(isNew ? 'subtitles' : 'preparing');
  };

  const signOut = () => {
    signOutOfCloud();
    sessionActions.forgetAccount();
    for (const a of addonStore.getState().installed) if (a.origin === 'user') addonActions.remove(a.transportUrl);
    account.current = null;
    setStep('welcome');
  };

  const demo = async () => {
    setBusy(true);
    await addonActions.installDemo();
    finish();
  };

  const back = (to: Step) => (
    <Button size="lg" icon="back" navId="onboarding:back" onClick={() => setStep(to)}>
      {t('account.back')}
    </Button>
  );

  return (
    <div className="onboarding" data-nav-scope="" data-nav-zone="content">
      <div className="onboarding__glow" aria-hidden="true" />
      {step === 'services' ? (
        <section className="onboarding__panel onboarding__panel--account" key="services">
          <h1 className="onboarding__title onboarding__title--md">{t('services.setupTitle')}</h1>
          <p className="onboarding__lead">{t('services.setupLead')}</p>
          <ServicesPanel mode="setup" onContinue={finish} />
        </section>
      ) : step === 'language' ? (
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
      ) : step === 'welcome' ? (
        <section className="onboarding__panel onboarding__panel--center welcome" key="welcome">
          <LumioMark size="6rem" animated />
          <h1 className="onboarding__title onboarding__title--md">{t('welcome.title')}</h1>
          <p className="onboarding__lead">{t('welcome.lead')}</p>
          <div className="welcome__actions" data-nav-row="welcome">
            <Button variant="primary" size="lg" icon="user" autoFocus navId="onboarding:create" onClick={() => setStep('create')}>
              {t('welcome.create')}
            </Button>
            <Button size="lg" icon="link" navId="onboarding:signin" onClick={() => setStep('signin')}>
              {t('welcome.signIn')}
            </Button>
          </div>
          <div className="welcome__actions welcome__actions--more" data-nav-row="welcome-more">
            <Button icon="play" navId="onboarding:demo" disabled={busy} onClick={() => void demo()}>
              {t('account.useDemo')}
            </Button>
            <Button navId="onboarding:skip" disabled={busy} onClick={finish}>
              {t('account.skip')}
            </Button>
            {!languageChosen ? (
              <Button icon="back" navId="onboarding:language" onClick={() => setStep('language')}>
                {t('onboarding.changeLanguage')}
              </Button>
            ) : null}
          </div>
        </section>
      ) : step === 'create' ? (
        <section className="onboarding__panel onboarding__panel--account" key="create">
          <h1 className="onboarding__title onboarding__title--md">{t('signup.title')}</h1>
          <p className="onboarding__lead">{t('signup.lead')}</p>
          <CreateAccount
            navPrefix="signup"
            onCreated={(r) => accountReady(r, true)}
            onSignIn={(email) => {
              setSignInEmail(email);
              setStep('signin');
            }}
          />
          <div className="account-form__actions account-form__actions--more" data-nav-row="signup-more">
            {back('welcome')}
          </div>
        </section>
      ) : step === 'signin' ? (
        <section className="onboarding__panel onboarding__panel--account" key="signin">
          <h1 className="onboarding__title onboarding__title--md">{t('account.title')}</h1>
          <p className="onboarding__lead">{t('account.lead')}</p>
          <StremioSignIn navPrefix="onboarding" initialEmail={signInEmail} initialMode={signInEmail ? 'password' : 'phone'} onConfirm={(r) => accountReady(r, false)} extraActions={back('welcome')} />
        </section>
      ) : step === 'subtitles' ? (
        <SubtitleStep onDone={() => setStep('preparing')} />
      ) : (
        <Preparing
          cloudSignedIn={account.current?.cloudSignedIn}
          subtitlesSaved={account.current !== null}
          onDone={afterSetup}
          onSignOut={signOut}
        />
      )}
    </div>
  );
}

/** "Choose your subtitle languages": Greek then English to start with, changeable later in Settings. */
function SubtitleStep({ onDone }: { onDone: () => void }) {
  const { t } = useT();
  const [languages, setLanguages] = useState(() => preferencesStore.getState().subtitles.languages);
  return (
    <section className="onboarding__panel onboarding__panel--account" key="subtitles">
      <h1 className="onboarding__title onboarding__title--md">{t('subLangs.title')}</h1>
      <p className="onboarding__lead">{t('subLangs.lead')}</p>
      <SubtitleLanguages navPrefix="onboarding" value={languages} onChange={setLanguages} />
      <div className="account-form__actions account-form__actions--more" data-nav-row="onboarding-subs-continue">
        <Button
          variant="primary"
          size="lg"
          icon="forward"
          navId="onboarding:subs-continue"
          disabled={!languages.length}
          onClick={() => {
            setPreference('subtitles', { language: 'auto', languages });
            onDone();
          }}
        >
          {t('subLangs.continue')}
        </Button>
        <Button
          size="lg"
          navId="onboarding:subs-off"
          onClick={() => {
            setPreference('subtitles', { language: 'off', languages });
            onDone();
          }}
        >
          {t('subLangs.without')}
        </Button>
      </div>
    </section>
  );
}

const STATE_ICON = { done: 'check', warning: 'alert', failed: 'alert', skipped: 'forward' } as const;

/** "Preparing your LUMIO": each line turns done only when its operation really succeeded. */
function Preparing({ cloudSignedIn, subtitlesSaved, onDone, onSignOut }: { cloudSignedIn: boolean | undefined; subtitlesSaved: boolean; onDone: () => void; onSignOut: () => void }) {
  const { t } = useT();
  const [steps, setSteps] = useState<SetupStep[]>(SETUP_STEPS.map(({ id }) => ({ id, state: 'pending' })));
  const [result, setResult] = useState<'running' | 'ok' | 'failed'>('running');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setResult('running');
    void runSetup({ cloudSignedIn, subtitlesSaved }, (s) => live && setSteps(s)).then((r) => {
      if (!live) return;
      resourceCache.invalidate();
      setResult(r.ok ? 'ok' : 'failed');
    });
    return () => {
      live = false;
    };
  }, [attempt, cloudSignedIn, subtitlesSaved]);

  return (
    <section className="onboarding__panel onboarding__panel--account preparing" key="preparing" aria-busy={result === 'running'}>
      <LumioMark size="4.5rem" animated={result === 'running'} />
      <h1 className="onboarding__title onboarding__title--md">{result === 'failed' ? t('setup.failedTitle') : t('setup.title')}</h1>
      <p className="onboarding__lead">{result === 'failed' ? t('setup.help') : t('setup.lead')}</p>
      <ol className="setup-steps" aria-live="polite">
        {SETUP_STEPS.map(({ id, label }) => {
          const s = steps.find((x) => x.id === id)!;
          return (
            <li key={id} className={`setup-step setup-step--${s.state}`} data-step={id} data-state={s.state}>
              <span className="setup-step__icon" aria-hidden="true">
                {s.state === 'running' ? <Spinner /> : s.state === 'pending' ? <span className="setup-step__dot" /> : <Icon name={STATE_ICON[s.state]} />}
              </span>
              <span className="setup-step__text">
                <span className="setup-step__label">{t(label)}</span>
                <span className="setup-step__state">{t(`setup.state.${s.state}`)}</span>
                {s.detail ? <span className="setup-step__detail">{t(s.detail)}</span> : null}
              </span>
            </li>
          );
        })}
      </ol>
      {result === 'ok' ? (
        <div className="account-form__actions" data-nav-row="setup-done">
          <Button variant="primary" size="lg" icon="play" autoFocus navId="setup:enter" onClick={onDone}>
            {t('setup.enter')}
          </Button>
        </div>
      ) : result === 'failed' ? (
        <div className="account-form__actions" data-nav-row="setup-failed">
          <Button variant="primary" size="lg" icon="refresh" autoFocus navId="setup:retry" onClick={() => setAttempt((n) => n + 1)}>
            {t('setup.retry')}
          </Button>
          <Button size="lg" navId="setup:limited" onClick={onDone}>
            {t('setup.limited')}
          </Button>
          <Button size="lg" icon="back" navId="setup:signout" onClick={onSignOut}>
            {t('setup.signOut')}
          </Button>
        </div>
      ) : null}
    </section>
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
