import { useState } from 'react';
import { Button, Toggle } from '../../components/buttons/Button';
import { Icon } from '../../components/icons';
import { useT, type MessageKey } from '../../i18n';
import { resourceCache } from '../../services/resource';
import { addOptionalService, DEFAULT_PACKAGE, servicesStore, type ServiceState } from '../../services/serviceManager';
import { toast } from '../../stores/ui';

const STATE: Record<ServiceState, MessageKey> = {
  installed: 'services.state.installed',
  'provided-by-user': 'services.state.yours',
  unavailable: 'services.state.unavailable',
  invalid: 'services.state.invalid',
  'needs-url': 'services.state.notReady',
  'not-added': 'services.state.notAdded',
};

/**
 * LUMIO's services (src/config/LUMIO_DEFAULT_SERVICES.json): the mandatory ones and their state,
 * and the optional ones the user can add. In setup the optional ones are toggles, all off,
 * added when the user continues; in Settings each has an Add button.
 */
export function ServicesPanel({ mode, onContinue }: { mode: 'setup' | 'settings'; onContinue?: () => void }) {
  const { t } = useT();
  const statuses = servicesStore.use((s) => s.statuses);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const mandatory = DEFAULT_PACKAGE.services.filter((s) => s.level === 'mandatory');
  // Only optional services that are ready in the package are offered.
  const optional = DEFAULT_PACKAGE.services.filter((s) => s.level === 'optional' && s.manifestUrl);

  const add = async (key: string) => {
    const r = await addOptionalService(key);
    if (r.state === 'installed' || r.state === 'provided-by-user') resourceCache.invalidate();
    else toast(t('services.addFailed'), 'error');
    return r;
  };
  const finishSetup = async () => {
    setBusy(true);
    for (const key of chosen) await add(key);
    setBusy(false);
    onContinue?.();
  };
  const toggle = (key: string, on: boolean) =>
    setChosen((c) => {
      const next = new Set(c);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  return (
    <div className="services">
      <h3 className="services__title">{t('services.included')}</h3>
      <ul className="services__list">
        {mandatory.map((s) => (
          <li key={s.key} className="service">
            <Icon name="check" size="1.4rem" />
            <span className="service__name">{s.name}</span>
            {mode === 'settings' ? <span className="service__state">{t(STATE[statuses[s.key]?.state ?? 'not-added'])}</span> : null}
          </li>
        ))}
      </ul>
      {optional.length ? (
        <>
          <h3 className="services__title">{t('services.optional')}</h3>
          <div className="services__optional" data-nav-row="services-optional">
            {optional.map((s) => {
              const state = statuses[s.key]?.state;
              const on = state === 'installed' || state === 'provided-by-user';
              const note = s.needsOwnDebrid ? t('services.needsDebrid') : '';
              if (mode === 'setup') {
                return <Toggle key={s.key} navId={`service:${s.key}`} checked={chosen.has(s.key)} label={s.name} description={note || undefined} onChange={(v) => toggle(s.key, v)} />;
              }
              return (
                <div key={s.key} className="service service--optional">
                  <span className="service__name">{s.name}</span>
                  {note ? <span className="service__what">{note}</span> : null}
                  {on && state ? (
                    <span className="service__state">{t(STATE[state])}</span>
                  ) : (
                    <Button icon="plus" navId={`service:add:${s.key}`} onClick={() => void add(s.key).then((r) => r.state === 'installed' && toast(t('services.added', { name: s.name }), 'success'))}>
                      {t('services.add')}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </>
      ) : null}
      {mode === 'setup' ? (
        <div className="settings-actions" data-nav-row="services-continue">
          <Button variant="primary" size="lg" icon="forward" navId="services:continue" autoFocus disabled={busy} onClick={() => void finishSetup()}>
            {t('services.continue')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
