import { useRef, useState } from 'react';
import { Button, Toggle } from '../../components/buttons/Button';
import { Icon } from '../../components/icons';
import { Spinner } from '../../components/feedback/Feedback';
import { LUMIO_PRIVACY_URL, LUMIO_TERMS_URL } from '../../config/legal';
import { useT, type MessageKey } from '../../i18n';
import { createAccount, PASSWORD_MIN, PROVIDER_PRIVACY_URL, PROVIDER_TERMS_URL, validateRegistration, type ImportResult, type RegistrationProblem } from '../../integrations/stremio/account/account';
import { StremioApiError } from '../../integrations/stremio/account/stremioApi';

const PROBLEM_TEXT: Record<RegistrationProblem, MessageKey> = {
  email: 'signup.error.email',
  'password-short': 'signup.error.passwordShort',
  'password-weak': 'signup.error.passwordWeak',
  mismatch: 'signup.error.mismatch',
  terms: 'signup.error.terms',
};

const SERVER_TEXT: Record<StremioApiError['kind'], MessageKey> = {
  exists: 'signup.error.exists',
  rejected: 'signup.error.rejected',
  'rate-limited': 'signup.error.rateLimited',
  network: 'account.error.network',
  credentials: 'signup.error.rejected',
  service: 'account.error.service',
};

/**
 * "Create your LUMIO account": e-mail, password, confirm, and the terms. The account identity is
 * provided by Stremio, which this screen discloses where consent is given (its Terms and Privacy
 * Policy must be accepted). The password lives only in this component until it is sent, and is
 * cleared right after an attempt. Server errors are shown as LUMIO messages, never raw.
 */
export function CreateAccount({ onCreated, onSignIn, navPrefix = 'signup' }: { onCreated: (r: ImportResult) => void; onSignIn: (email: string) => void; navPrefix?: string }) {
  const { t } = useT();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [problems, setProblems] = useState<RegistrationProblem[]>([]);
  const [error, setError] = useState<StremioApiError['kind'] | null>(null);
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);

  const submit = async () => {
    if (busy) return;
    const form = { email, password, confirm, accepted };
    const found = validateRegistration(form);
    setProblems(found);
    setError(null);
    if (found.length) return;
    setPassword('');
    setConfirm('');
    setBusy(true);
    controller.current?.abort();
    const ac = new AbortController();
    controller.current = ac;
    try {
      onCreated(await createAccount(form, { signal: ac.signal }));
    } catch (e) {
      if (ac.signal.aborted) return;
      setError(e instanceof StremioApiError ? e.kind : 'service');
    } finally {
      if (controller.current === ac) setBusy(false);
    }
  };

  const field = (id: string, label: MessageKey, value: string, set: (v: string) => void, type: 'email' | 'password', hint?: string) => (
    <label className="field">
      <span className="field__label">{t(label)}</span>
      <input
        className="field__input"
        type={type}
        inputMode={type === 'email' ? 'email' : undefined}
        autoComplete={type === 'email' ? 'username' : 'new-password'}
        autoCapitalize="off"
        spellCheck={false}
        value={value}
        onChange={(e) => set(e.target.value)}
        disabled={busy}
        aria-invalid={problems.some((p) => (id === 'email' ? p === 'email' : id === 'confirm' ? p === 'mismatch' : p.startsWith('password'))) || undefined}
        data-nav=""
        data-nav-id={`${navPrefix}:${id}`}
        data-nav-autofocus={id === 'email' ? '' : undefined}
      />
      {hint ? <span className="field__hint">{hint}</span> : null}
    </label>
  );

  return (
    <form
      className="account-form signup"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {field('email', 'account.email', email, setEmail, 'email')}
      {field('password', 'account.password', password, setPassword, 'password', t('signup.passwordRule', { n: PASSWORD_MIN }))}
      {field('confirm', 'signup.confirm', confirm, setConfirm, 'password')}
      <div className="signup__terms" data-nav-row={`${navPrefix}-terms`}>
        <Toggle checked={accepted} navId={`${navPrefix}:terms`} label={t('signup.accept')} description={t('signup.acceptDetail')} onChange={setAccepted} />
        <p className="footnote signup__links">
          {t('signup.providerTerms', { terms: PROVIDER_TERMS_URL.replace(/^https:\/\/(www\.)?/, ''), privacy: PROVIDER_PRIVACY_URL.replace(/^https:\/\/(www\.)?/, '') })}
          {LUMIO_TERMS_URL && LUMIO_PRIVACY_URL ? ` ${t('signup.lumioTerms', { terms: LUMIO_TERMS_URL.replace(/^https:\/\//, ''), privacy: LUMIO_PRIVACY_URL.replace(/^https:\/\//, '') })}` : ''}
        </p>
      </div>
      {problems.length || error ? (
        <div className="notice notice--error" role="alert">
          <Icon name="alert" />
          <div>
            {problems.map((p) => (
              <p key={p}>{t(PROBLEM_TEXT[p])}</p>
            ))}
            {error ? <p>{t(SERVER_TEXT[error])}</p> : null}
          </div>
        </div>
      ) : null}
      {busy ? <Spinner label={t('signup.creating')} /> : null}
      <div className="account-form__actions" data-nav-row={`${navPrefix}-actions`}>
        <Button type="submit" variant="primary" size="lg" icon="user" disabled={busy} navId={`${navPrefix}:create`}>
          {busy ? t('signup.creating') : t('signup.create')}
        </Button>
        <Button size="lg" icon="link" disabled={busy} navId={`${navPrefix}:to-signin`} onClick={() => onSignIn(error === 'exists' ? email.trim() : '')}>
          {error === 'exists' ? t('signup.signInInstead') : t('signup.haveAccount')}
        </Button>
      </div>
      <p className="footnote">{t('account.privacy')}</p>
    </form>
  );
}
