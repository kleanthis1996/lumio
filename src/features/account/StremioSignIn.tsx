import { useRef, useState, type ReactNode } from 'react';
import { Button } from '../../components/buttons/Button';
import { Icon } from '../../components/icons';
import { Spinner } from '../../components/feedback/Feedback';
import { useT, type MessageKey } from '../../i18n';
import { importAddonCollection, type ImportResult } from '../../integrations/stremio/account/account';
import { StremioApiError } from '../../integrations/stremio/account/stremioApi';

/**
 * Stremio sign-in → review of the account's addons → confirm.
 * The password lives only in this component's state while the form is open and is cleared as
 * soon as a sign-in attempt starts. The parent installs the addons in `onConfirm`.
 */
export function StremioSignIn({ onConfirm, extraActions, initialEmail = '', navPrefix = 'account' }: { onConfirm: (result: ImportResult) => void; extraActions?: ReactNode; initialEmail?: string; navPrefix?: string }) {
  const tr = useT();
  const { t } = tr;
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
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

  return (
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
        {extraActions}
      </div>
      <p className="footnote">{t('account.privacy')}</p>
    </form>
  );
}
