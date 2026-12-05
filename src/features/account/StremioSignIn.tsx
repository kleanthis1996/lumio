import { useEffect, useRef, useState, type ReactNode } from 'react';
import { QrCode } from '../../components/QrCode';
import { Button } from '../../components/buttons/Button';
import { Icon } from '../../components/icons';
import { Spinner } from '../../components/feedback/Feedback';
import { useT, type MessageKey } from '../../i18n';
import { createLinkCode, importAddonCollection, passwordResetUrl, pollLinkCode, type ImportResult, type LinkCode } from '../../integrations/stremio/account/account';
import { StremioApiError } from '../../integrations/stremio/account/stremioApi';

const POLL_MS = 3000;
const CODE_LIFETIME_MS = 5 * 60_000;

/**
 * "Sign in from your phone": shows Stremio's one-time link code as a QR code and checks every few
 * seconds whether it was approved. The TV never sees the password. After 5 minutes the code is
 * treated as expired and the user can ask for a new one.
 */
function PhoneSignIn({ onImported, children, navPrefix }: { onImported: (r: ImportResult) => void; children: ReactNode; navPrefix: string }) {
  const { t } = useT();
  const [code, setCode] = useState<LinkCode | null>(null);
  const [state, setState] = useState<'loading' | 'waiting' | 'expired' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const done = useRef(onImported);
  done.current = onImported;

  useEffect(() => {
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    setState('loading');
    setCode(null);
    void (async () => {
      let lc: LinkCode;
      try {
        lc = await createLinkCode({ signal: ac.signal });
      } catch {
        if (!ac.signal.aborted) setState('error');
        return;
      }
      if (ac.signal.aborted) return;
      setCode(lc);
      setState('waiting');
      const expires = Date.now() + CODE_LIFETIME_MS;
      const tick = async () => {
        if (ac.signal.aborted) return;
        if (Date.now() > expires) return setState('expired');
        try {
          const r = await pollLinkCode(lc.code, { signal: ac.signal });
          if (r) return done.current(r);
        } catch {
          if (ac.signal.aborted) return;
        }
        timer = setTimeout(() => void tick(), POLL_MS);
      };
      timer = setTimeout(() => void tick(), POLL_MS);
    })();
    return () => {
      ac.abort();
      if (timer) clearTimeout(timer);
    };
  }, [attempt]);

  return (
    <div className="phone-signin">
      <div className="phone-signin__qr" aria-live="polite">
        {code && state === 'waiting' ? <QrCode value={code.link} label={t('account.qrLabel')} /> : <div className="phone-signin__placeholder">{state === 'loading' ? <Spinner /> : <Icon name="alert" size="3rem" />}</div>}
      </div>
      <div className="phone-signin__text">
        <h2 className="account-review__title">{t('account.qrTitle')}</h2>
        <ol className="phone-signin__steps">
          <li>{t('account.qrStep1')}</li>
          <li>{t('account.qrStep2')}</li>
          <li>{t('account.qrStep3')}</li>
        </ol>
        {code && state === 'waiting' ? (
          <p className="footnote">
            {t('account.qrManual', { link: code.link.replace(/^https:\/\//, ''), code: code.code })}
          </p>
        ) : null}
        {state === 'waiting' ? (
          <p className="phone-signin__status">
            <Spinner label={t('account.qrWaiting')} />
            <span>{t('account.qrWaiting')}</span>
          </p>
        ) : null}
        {state === 'expired' || state === 'error' ? (
          <div className="notice notice--error" role="alert">
            <Icon name="alert" />
            <div>{state === 'expired' ? t('account.qrExpired') : t('account.error.network')}</div>
          </div>
        ) : null}
        <div className="account-form__actions" data-nav-row={`${navPrefix}-phone`}>
          {state === 'expired' || state === 'error' ? (
            <Button variant="primary" size="lg" icon="refresh" autoFocus navId={`${navPrefix}:newcode`} onClick={() => setAttempt((n) => n + 1)}>
              {t('account.qrNewCode')}
            </Button>
          ) : null}
          {children}
        </div>
      </div>
    </div>
  );
}

/**
 * Stremio sign-in → review of the account's addons → confirm.
 * Default: QR code for the phone (no password on the TV). Alternative: e-mail and password on the
 * TV; the password lives only in this component's state and is cleared as soon as a sign-in
 * attempt starts. The parent installs the addons in `onConfirm`.
 */
export function StremioSignIn({ onConfirm, extraActions, initialEmail = '', initialMode = 'phone', navPrefix = 'account' }: { onConfirm: (result: ImportResult) => void; extraActions?: ReactNode; initialEmail?: string; initialMode?: 'phone' | 'password'; navPrefix?: string }) {
  const tr = useT();
  const { t } = tr;
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [mode, setMode] = useState<'phone' | 'password' | 'reset'>(initialMode);
  const controller = useRef<AbortController | null>(null);

  const submit = async () => {
    if (busy || !email.trim() || !password) return;
    const secret = password;
    setPassword('');
    setBusy(true);
    setError(null);
    controller.current?.abort();
    const ac = new AbortController();
    controller.current = ac;
    try {
      setResult(await importAddonCollection({ email, password: secret }, { signal: ac.signal }));
    } catch (e) {
      if (ac.signal.aborted) return;
      const kind = e instanceof StremioApiError ? e.kind : 'service';
      setError(kind === 'credentials' ? 'account.error.credentials' : kind === 'network' ? 'account.error.network' : 'account.error.service');
    } finally {
      if (controller.current === ac) setBusy(false);
    }
  };

  if (result) {
    const p2p = result.addons.some((a) => a.p2p);
    return (
      <div className="account-review">
        <h2 className="account-review__title">{result.addons.length ? tr.tp('account.found', result.addons.length) : t('account.none')}</h2>
        {result.addons.length ? (
          <ul className="account-review__list">
            {result.addons.map((a) => (
              <li key={a.transportUrl}>
                <Icon name="addons" size="1.5rem" />
                <span>{a.manifest.name}</span>
                {a.p2p ? <span className="badge badge--muted">{t('account.p2pBadge')}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
        {p2p ? <p className="footnote">{t('account.p2pNote')}</p> : null}
        {result.skipped.length ? <p className="footnote">{t('account.skipped', { names: result.skipped.map((s) => s.name).join(', ') })}</p> : null}
        <div className="account-form__actions" data-nav-row={`${navPrefix}-review`}>
          {result.addons.length ? (
            <Button variant="primary" size="lg" icon="check" autoFocus navId={`${navPrefix}:confirm`} onClick={() => onConfirm(result)}>
              {t('account.continue')}
            </Button>
          ) : null}
          <Button size="lg" icon="back" autoFocus={!result.addons.length} navId={`${navPrefix}:back`} onClick={() => setResult(null)}>
            {t('account.back')}
          </Button>
        </div>
      </div>
    );
  }

  // Secondary choices (demo, skip, cancel…) get their own full-width row under the sign-in panel.
  const more = extraActions ? (
    <div className="account-form__actions account-form__actions--more" data-nav-row={`${navPrefix}-more`}>
      {extraActions}
    </div>
  ) : null;

  if (mode === 'reset') {
    // Recovery belongs to the account provider: its own reset page, opened on the phone.
    const url = passwordResetUrl(email);
    return (
      <>
        <div className="phone-signin">
          <div className="phone-signin__qr">
            <QrCode value={url} label={t('account.resetLabel')} />
          </div>
          <div className="phone-signin__text">
            <h2 className="account-review__title">{t('account.resetTitle')}</h2>
            <p>{t('account.resetSteps', { link: url.replace(/^https:\/\//, '') })}</p>
            <div className="account-form__actions" data-nav-row={`${navPrefix}-reset`}>
              <Button variant="primary" size="lg" icon="back" autoFocus navId={`${navPrefix}:reset-back`} onClick={() => setMode('password')}>
                {t('account.back')}
              </Button>
            </div>
          </div>
        </div>
        {more}
      </>
    );
  }

  if (mode === 'phone') {
    return (
      <>
        <PhoneSignIn navPrefix={navPrefix} onImported={setResult}>
          <Button size="lg" icon="link" autoFocus navId={`${navPrefix}:use-password`} onClick={() => setMode('password')}>
            {t('account.usePassword')}
          </Button>
        </PhoneSignIn>
        {more}
      </>
    );
  }

  return (
    <>
    <form
      className="account-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label className="field">
        <span className="field__label">{t('account.email')}</span>
        <input
          className="field__input"
          type="email"
          inputMode="email"
          autoComplete="username"
          autoCapitalize="off"
          spellCheck={false}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={busy}
          data-nav=""
          data-nav-id={`${navPrefix}:email`}
          data-nav-autofocus=""
        />
      </label>
      <label className="field">
        <span className="field__label">{t('account.password')}</span>
        <input
          className="field__input"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={busy}
          data-nav=""
          data-nav-id={`${navPrefix}:password`}
        />
      </label>
      {error ? (
        <div className="notice notice--error" role="alert">
          <Icon name="alert" />
          <div>{t(error)}</div>
        </div>
      ) : null}
      {busy ? <Spinner label={t('account.signingIn')} /> : null}
      <div className="account-form__actions" data-nav-row={`${navPrefix}-actions`}>
        <Button type="submit" variant="primary" size="lg" icon="link" disabled={busy || !email.trim() || !password} navId={`${navPrefix}:signin`}>
          {busy ? t('account.signingIn') : t('account.signIn')}
        </Button>
        <Button size="lg" icon="back" navId={`${navPrefix}:use-phone`} onClick={() => setMode('phone')}>
          {t('account.usePhone')}
        </Button>
        <Button size="lg" icon="info" navId={`${navPrefix}:forgot`} onClick={() => setMode('reset')}>
          {t('account.forgot')}
        </Button>
      </div>
      <p className="footnote">{t('account.privacy')}</p>
    </form>
    {more}
    </>
  );
}
