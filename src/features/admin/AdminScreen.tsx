import { useCallback, useEffect, useState } from 'react';
import { Screen } from '../../app/AppShell';
import { goBack, navigate, paths } from '../../app/router';
import { Button } from '../../components/buttons/Button';
import { Icon } from '../../components/icons';
import { useT, type MessageKey } from '../../i18n';
import { toast } from '../../stores/ui';
import { adminPinStore, adminSessionActive, checkAdminPin, endAdminSession, PIN_MAX, PIN_MIN, setAdminPin, startAdminSession, validPinFormat } from '../../launcher/adminPin';
import { ADB_SET_HOME, adviceFor, profileOf, stateOf, type Advice, type CompatibilityReport } from '../../launcher/compatibility';
import { chooseDefaultHome, launcherAvailable, launcherStatus, openOtherHome, openSystemSettings, restartApp, setLauncherMode, type SettingsTarget } from '../../launcher/native';

/**
 * Administrator access for LUMIO Launcher Mode (docs/LUMIO_LAUNCHER_MODE.md). Reached only by
 * pressing the LUMIO logo in Settings → About five times, then the owner's PIN. Everything
 * here works with the TV remote (arrows, OK, number keys, Back).
 */
export function AdminScreen() {
  const { t } = useT();
  const [authorised, setAuthorised] = useState(() => adminSessionActive());
  const pinSet = adminPinStore.use((s) => s.pin !== null);
  useEffect(() => () => endAdminSession(), []);

  if (!launcherAvailable()) {
    return (
      <Screen title={t('admin.title')} back>
        <p className="admin__note">{t('admin.unavailableHere')}</p>
      </Screen>
    );
  }
  if (!pinSet) return <PinSetup title={t('admin.setupTitle')} lead={t('admin.setupLead')} onDone={() => (startAdminSession(), setAuthorised(true))} />;
  if (!authorised) return <PinEntry onOk={() => (startAdminSession(), setAuthorised(true))} />;
  return <AdminMenu />;
}

/* ------------------------------------------------------------------ PIN pad */

function PinPad({ value, onChange, onSubmit, autoFocus = true }: { value: string; onChange: (v: string) => void; onSubmit: () => void; autoFocus?: boolean }) {
  const { t } = useT();
  // The remote's number keys type directly; OK on a digit types it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        if (value.length < PIN_MAX) onChange(value + e.key);
      } else if (e.key === 'Backspace' || e.key === 'Delete') onChange(value.slice(0, -1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [value, onChange]);
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'ok'];
  return (
    <div className="pin">
      <div className="pin__dots" aria-label={t('admin.pinDigits', { count: value.length })}>
        {Array.from({ length: Math.max(PIN_MIN, value.length) }, (_, i) => (
          <span key={i} className={`pin__dot ${i < value.length ? 'is-filled' : ''}`} />
        ))}
      </div>
      <div className="pin__pad">
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className="pin__row" data-nav-row={`pin-${row}`}>
            {keys.slice(row * 3, row * 3 + 3).map((k) => (
              <button
                key={k}
                type="button"
                className={`pin__key ${k === 'ok' ? 'pin__key--ok' : ''}`}
                data-nav=""
                data-nav-id={`pin:${k}`}
                data-nav-autofocus={autoFocus && k === '1' ? '' : undefined}
                aria-label={k === 'del' ? t('admin.delete') : k === 'ok' ? t('admin.ok') : k}
                // OK stays selectable (a disabled key would lose the remote's focus); too short = ignored.
                onClick={() => (k === 'del' ? onChange(value.slice(0, -1)) : k === 'ok' ? validPinFormat(value) && onSubmit() : value.length < PIN_MAX && onChange(value + k))}
              >
                {k === 'del' ? <Icon name="back" size="1.6rem" /> : k === 'ok' ? <Icon name="check" size="1.6rem" /> : k}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function PinEntry({ onOk }: { onOk: () => void }) {
  const { t } = useT();
  const [pin, setPin] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    const r = await checkAdminPin(pin);
    setBusy(false);
    setPin('');
    if (r.ok) return onOk();
    if (r.reason === 'wait' || (r.reason === 'wrong' && r.waitMs > 0)) setMessage(t('admin.pinWait', { seconds: Math.ceil(('waitMs' in r ? r.waitMs : 0) / 1000) }));
    else setMessage(t('admin.pinWrong'));
  };
  return (
    <Screen title={t('admin.title')} back className="screen--admin">
      <div className="admin-pin">
        <p className="admin__lead">{t('admin.enterPin')}</p>
        <PinPad value={pin} onChange={setPin} onSubmit={() => void submit()} />
        {message ? (
          <p className="admin__message" role="alert">
            {message}
          </p>
        ) : null}
      </div>
    </Screen>
  );
}

function PinSetup({ title, lead, onDone, onCancel }: { title: string; lead: string; onDone: () => void; onCancel?: () => void }) {
  const { t } = useT();
  const [first, setFirst] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const submit = async () => {
    if (first === null) {
      setFirst(pin);
      setPin('');
      setMessage(null);
      return;
    }
    if (pin !== first) {
      setFirst(null);
      setPin('');
      setMessage(t('admin.pinMismatch'));
      return;
    }
    await setAdminPin(pin);
    toast(t('admin.pinSaved'), 'success');
    onDone();
  };
  return (
    <Screen title={title} back className="screen--admin">
      <div className="admin-pin">
        <p className="admin__lead">{first === null ? lead : t('admin.confirmPin')}</p>
        <PinPad key={first === null ? 'first' : 'second'} value={pin} onChange={setPin} onSubmit={() => void submit()} />
        {message ? (
          <p className="admin__message" role="alert">
            {message}
          </p>
        ) : null}
        {onCancel ? (
          <Button navId="admin:pin-cancel" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
        ) : null}
      </div>
    </Screen>
  );
}

/* ------------------------------------------------------------------ the menu */

const SETTINGS: { target: SettingsTarget; key: MessageKey; icon: 'settings' | 'link' | 'remote' | 'addons' | 'library' | 'info' }[] = [
  { target: 'settings', key: 'admin.android.settings', icon: 'settings' },
  { target: 'wifi', key: 'admin.android.wifi', icon: 'link' },
  { target: 'bluetooth', key: 'admin.android.bluetooth', icon: 'remote' },
  { target: 'apps', key: 'admin.android.apps', icon: 'addons' },
  { target: 'storage', key: 'admin.android.storage', icon: 'library' },
  { target: 'network', key: 'admin.android.network', icon: 'link' },
  { target: 'about', key: 'admin.android.about', icon: 'info' },
];

const ADVICE: Record<Advice, MessageKey> = {
  'home-settings': 'admin.advice.homeSettings',
  'press-home': 'admin.advice.pressHome',
  'adb-set-home': 'admin.advice.adb',
  'google-tv-home': 'admin.advice.googleTv',
  'not-a-tv': 'admin.advice.notTv',
  'old-android': 'admin.advice.oldAndroid',
  'no-other-home': 'admin.advice.noOtherHome',
};

function AdminMenu() {
  const { t } = useT();
  const [report, setReport] = useState<CompatibilityReport | null>(() => launcherStatus());
  const [changingPin, setChangingPin] = useState(false);
  const refresh = useCallback(() => setReport(launcherStatus()), []);
  // Coming back from Android's screens (Home chooser, Settings): read the state again.
  useEffect(() => {
    const onVisible = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', refresh);
    const timer = setInterval(refresh, 3000);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', refresh);
      clearInterval(timer);
    };
  }, [refresh]);

  if (changingPin) return <PinSetup title={t('admin.changePin')} lead={t('admin.newPin')} onDone={() => setChangingPin(false)} onCancel={() => setChangingPin(false)} />;

  const state = report ? stateOf(report) : 'off';
  const advice = report ? adviceFor(report) : [];
  const failed = () => toast(t('admin.cannotOpen'), 'error');
  const turnOn = () => {
    if (!setLauncherMode(true)) return failed();
    if (chooseDefaultHome() === 'none') toast(t('admin.advice.pressHome'));
    refresh();
  };
  const turnOff = () => {
    if (!setLauncherMode(false)) return failed();
    toast(t('admin.launcherOffDone'), 'success');
    refresh();
  };
  const leave = () => {
    endAdminSession();
    goBack() || navigate(paths.settings());
  };

  return (
    <Screen title={t('admin.title')} back className="screen--admin">
      <section className="admin-card" aria-label={t('admin.launcher')}>
        <h2 className="admin-card__title">{t('admin.launcher')}</h2>
        <p className={`admin-status admin-status--${state}`}>{t(state === 'on-default' ? 'admin.state.onDefault' : state === 'on-not-default' ? 'admin.state.onNotDefault' : 'admin.state.off')}</p>
        <p className="admin__note">{t(state === 'off' ? 'admin.mode.developer' : 'admin.mode.lumio')}</p>
        <div className="settings-actions" data-nav-row="admin-launcher">
          {state === 'off' ? (
            <Button variant="primary" icon="home" autoFocus navId="admin:launcher-on" onClick={turnOn}>
              {t('admin.launcherOn')}
            </Button>
          ) : (
            <>
              {state === 'on-not-default' ? (
                <Button variant="primary" icon="home" autoFocus navId="admin:choose-home" onClick={() => (chooseDefaultHome() === 'none' ? failed() : refresh())}>
                  {t('admin.chooseHome')}
                </Button>
              ) : null}
              <Button icon="close" autoFocus={state === 'on-default'} navId="admin:launcher-off" onClick={turnOff}>
                {t('admin.launcherOff')}
              </Button>
            </>
          )}
        </div>
        {advice.length ? (
          <ul className="admin-advice">
            {advice.map((a) => (
              <li key={a}>
                {t(ADVICE[a])}
                {a === 'adb-set-home' ? <code className="admin-code">{ADB_SET_HOME}</code> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="admin-card" aria-label={t('admin.android')}>
        <h2 className="admin-card__title">{t('admin.android')}</h2>
        <div className="admin-grid" data-nav-row="admin-android">
          {SETTINGS.filter((s) => s.target === 'settings' || report?.settings[s.target] !== false).map((s) => (
            <Button key={s.target} icon={s.icon} navId={`admin:open:${s.target}`} onClick={() => openSystemSettings(s.target) || failed()}>
              {t(s.key)}
            </Button>
          ))}
        </div>
        <div className="settings-actions" data-nav-row="admin-system">
          <Button icon="external" navId="admin:other-home" onClick={() => openOtherHome() || failed()}>
            {t('admin.otherHome')}
          </Button>
          <Button icon="refresh" navId="admin:restart" onClick={() => restartApp()}>
            {t('admin.restart')}
          </Button>
          <Button icon="user" navId="admin:change-pin" onClick={() => setChangingPin(true)}>
            {t('admin.changePin')}
          </Button>
        </div>
      </section>

      {report ? (
        <section className="admin-card" aria-label={t('admin.device')}>
          <h2 className="admin-card__title">{t('admin.device')}</h2>
          <dl className="admin-facts">
            <dt>{t('admin.device.model')}</dt>
            <dd>{[report.manufacturer, report.model].filter(Boolean).join(' ')}</dd>
            <dt>{t('admin.device.android')}</dt>
            <dd>
              {report.androidVersion} (API {report.sdk})
            </dd>
            <dt>{t('admin.device.profile')}</dt>
            <dd>{t(`admin.profile.${profileOf(report)}` as MessageKey)}</dd>
            <dt>{t('admin.device.homes')}</dt>
            <dd>{report.homes.map((h) => `${h.label}${h.default ? ` (${t('admin.device.default')})` : ''}`).join(', ') || '—'}</dd>
          </dl>
        </section>
      ) : null}

      <div className="settings-actions" data-nav-row="admin-close">
        <Button navId="admin:close" onClick={leave}>
          {t('admin.close')}
        </Button>
      </div>
    </Screen>
  );
}
