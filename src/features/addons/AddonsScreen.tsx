import { useRef, useState } from 'react';
import { Screen } from '../../app/AppShell';
import { Button, Toggle } from '../../components/buttons/Button';
import { EmptyState, Spinner } from '../../components/feedback/Feedback';
import { Icon } from '../../components/icons';
import { Modal } from '../../components/overlays/Modal';
import { typeLabel, useT, type MessageKey } from '../../i18n';
import { configureUrl, inspectAddon, type InspectResult } from '../../integrations/stremio/addons/install';
import { resourceNames } from '../../integrations/stremio/addons/manifest';
import type { Manifest } from '../../integrations/stremio/types';
import { resourceCache } from '../../services/resource';
import { isMandatoryAddon, addonActions, addonStore, type InstalledAddon } from '../../stores/addons';
import { experienceStore, PermissionError, selectIsAdvanced } from '../../stores/experience';
import { toast } from '../../stores/ui';
import { displayHost, openExternal } from '../../utils/url';
import { navigate, paths } from '../../app/router';

const RESOURCE_LABELS: Record<string, MessageKey> = { catalog: 'addons.res.catalog', meta: 'addons.res.meta', stream: 'addons.res.stream', subtitles: 'addons.res.subtitles', addon_catalog: 'addons.res.addonCatalog' };

/** Runs a privileged action; the action itself enforces the experience level. */
function guarded(fn: () => void | Promise<unknown>) {
  try {
    const r = fn();
    if (r instanceof Promise) r.catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), 'error'));
  } catch (e) {
    toast(e instanceof PermissionError ? e.message : e instanceof Error ? e.message : String(e), 'error');
  }
}

function ManifestSummary({ manifest, transportUrl }: { manifest: Manifest; transportUrl: string }) {
  const tr = useT();
  const { t } = tr;
  return (
    <div className="manifest">
      <div className="manifest__head">
        {manifest.logo ? (
          <img className="manifest__logo" src={manifest.logo} alt="" referrerPolicy="no-referrer" />
        ) : (
          <span className="manifest__logo manifest__logo--fallback">
            <Icon name="addons" />
          </span>
        )}
        <div>
          <div className="manifest__name">{manifest.name}</div>
          <div className="manifest__sub">
            v{manifest.version} · {transportUrl.startsWith('lumio-demo://') ? t('addons.builtIn') : displayHost(transportUrl)}
          </div>
        </div>
      </div>
      {manifest.description ? <p className="manifest__desc">{manifest.description}</p> : null}
      <div className="manifest__tags">
        {resourceNames(manifest).map((r) => (
          <span key={r} className="tag">
            {RESOURCE_LABELS[r] ? t(RESOURCE_LABELS[r]) : r}
          </span>
        ))}
        {manifest.types.map((ty) => (
          <span key={ty} className="tag tag--muted">
            {typeLabel(ty, tr)}
          </span>
        ))}
        {manifest.behaviorHints.p2p ? <span className="tag tag--warn">P2P</span> : null}
        {manifest.behaviorHints.adult ? <span className="tag tag--warn">{t('addons.adult')}</span> : null}
        {manifest.behaviorHints.configurable ? <span className="tag tag--muted">{t('addons.configurable')}</span> : null}
      </div>
      {manifest.catalogs.length ? (
        <p className="manifest__catalogs">
          {tr.tp('addons.catalogCount', manifest.catalogs.length)}: {manifest.catalogs.slice(0, 6).map((c) => `${c.name} (${typeLabel(c.type, tr)})`).join(', ')}
          {manifest.catalogs.length > 6 ? '…' : ''}
        </p>
      ) : null}
    </div>
  );
}

function AddAddonDialog({ onClose }: { onClose: () => void }) {
  const { t } = useT();
  const [url, setUrl] = useState('');
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<InspectResult | null>(null);
  const controller = useRef<AbortController | null>(null);

  const check = async () => {
    controller.current?.abort();
    const c = new AbortController();
    controller.current = c;
    setChecking(true);
    setResult(null);
    const r = await inspectAddon(url, { signal: c.signal });
    if (!c.signal.aborted) {
      setResult(r);
      setChecking(false);
    }
  };

  const install = () => {
    if (!result?.ok || result.manifest.behaviorHints.configurationRequired) return;
    guarded(() => {
      addonActions.install(result.transportUrl, result.manifest, 'user');
      resourceCache.invalidate();
      toast(t('addons.installed', { name: result.manifest.name }), 'success');
      onClose();
    });
  };

  const already = result?.ok && addonActions.isInstalled(result.transportUrl);
  const cfg = result?.ok ? configureUrl(result.transportUrl, result.manifest) : null;

  return (
    <Modal title={t('addons.addTitle')} wide onClose={() => (controller.current?.abort(), onClose())}>
      <form
        className="add-addon"
        onSubmit={(e) => {
          e.preventDefault();
          void check();
        }}
      >
        <label className="field">
          <span className="field__label">{t('addons.urlLabel')}</span>
          <input
            className="field__input"
            type="url"
            inputMode="url"
            value={url}
            autoComplete="off"
            spellCheck={false}
            placeholder="https://example-addon.com/manifest.json"
            onChange={(e) => setUrl(e.target.value)}
            data-nav=""
            data-nav-autofocus=""
          />
          <span className="field__hint">{t('addons.urlHint')}</span>
        </label>
        <div className="modal__actions" data-nav-row="add-addon-actions">
          <Button type="submit" variant="primary" icon="search" disabled={!url.trim() || checking}>
            {checking ? t('addons.checking') : t('addons.check')}
          </Button>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
        </div>
      </form>
      {checking ? <Spinner label={t('addons.checking')} /> : null}
      {result && !result.ok ? (
        <div className="notice notice--error" role="alert">
          <Icon name="alert" />
          <div>
            <strong>{t('addons.cannotInstall')}</strong>
            <ul>
              {result.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
      {result?.ok ? (
        <div className="add-addon__preview">
          <ManifestSummary manifest={result.manifest} transportUrl={result.transportUrl} />
          {result.warnings.length ? (
            <ul className="warnings">
              {result.warnings.map((w) => (
                <li key={w}>
                  <Icon name="info" size="1.1em" /> {w}
                </li>
              ))}
            </ul>
          ) : null}
          <p className="footnote">{t('addons.trustNote')}</p>
          <div className="modal__actions" data-nav-row="add-addon-confirm">
            {result.manifest.behaviorHints.configurationRequired ? (
              cfg ? (
                <Button variant="primary" icon="external" onClick={() => openExternal(cfg)}>
                  {t('addons.openConfig')}
                </Button>
              ) : null
            ) : (
              <Button variant="primary" icon={already ? 'refresh' : 'plus'} onClick={install}>
                {already ? t('addons.update') : t('addons.install')}
              </Button>
            )}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

function AddonCard({ addon, index, total }: { addon: InstalledAddon; index: number; total: number }) {
  const { t } = useT();
  const [confirmRemove, setConfirmRemove] = useState(false);
  const cfg = configureUrl(addon.transportUrl, addon.manifest);
  // LUMIO's mandatory services: no Remove and no Off (also refused by the add-on store itself).
  const mandatory = isMandatoryAddon(addon);
  return (
    <li className={`addon ${addon.enabled ? '' : 'is-disabled'}`}>
      <ManifestSummary manifest={addon.manifest} transportUrl={addon.transportUrl} />
      {addon.status === 'error' ? (
        <p className="notice notice--error">
          <Icon name="alert" /> {t('addons.connectionProblem', { error: addon.lastError ?? '' })}
        </p>
      ) : null}
      {addon.origin === 'demo' ? <p className="footnote">{t('addons.demoNote')}</p> : null}
      {mandatory ? <p className="footnote">{t('services.requiredNote')}</p> : null}
      <div className="addon__actions" data-nav-row={`addon:${addon.transportUrl}`}>
        {mandatory ? null : <Toggle checked={addon.enabled} label={addon.enabled ? t('addons.enabled') : t('addons.disabled')} onChange={(v) => guarded(() => (addonActions.setEnabled(addon.transportUrl, v), resourceCache.invalidate()))} />}
        <Button
          icon="refresh"
          disabled={addon.status === 'checking'}
          onClick={() => void addonActions.refresh(addon.transportUrl).then((r) => toast(r.ok ? t('addons.reachable') : t('addons.checkFailed', { error: r.errors[0] }), r.ok ? 'success' : 'error'))}
        >
          {addon.status === 'checking' ? t('addons.checking') : t('addons.checkAgain')}
        </Button>
        {cfg ? (
          <Button icon="external" onClick={() => openExternal(cfg)}>
            {t('addons.configure')}
          </Button>
        ) : null}
        {total > 1 ? (
          <>
            <Button iconOnly icon="up" label={t('addons.moveUp')} disabled={index === 0} onClick={() => guarded(() => addonActions.move(addon.transportUrl, -1))} />
            <Button iconOnly icon="chevronDown" label={t('addons.moveDown')} disabled={index === total - 1} onClick={() => guarded(() => addonActions.move(addon.transportUrl, 1))} />
          </>
        ) : null}
        {mandatory ? null : confirmRemove ? (
          <>
            <Button variant="danger" icon="trash" onClick={() => guarded(() => (addonActions.remove(addon.transportUrl), resourceCache.invalidate(), toast(t('addons.removed', { name: addon.manifest.name }))))}>
              {t('addons.confirmRemove')}
            </Button>
            <Button onClick={() => setConfirmRemove(false)}>{t('addons.keep')}</Button>
          </>
        ) : (
          <Button icon="trash" onClick={() => setConfirmRemove(true)}>
            {t('common.remove')}
          </Button>
        )}
      </div>
    </li>
  );
}

export function AddonsScreen() {
  const { t } = useT();
  const advanced = experienceStore.use(selectIsAdvanced);
  const installed = addonStore.use((s) => s.installed);
  const [adding, setAdding] = useState(false);
  const hasDemo = installed.some((a) => a.origin === 'demo');

  if (!advanced) {
    return (
      <Screen title={t('addons.title')} back>
        <EmptyState
          icon="settings"
          title={t('addons.lockedTitle')}
          message={t('addons.lockedMessage')}
          action={
            <Button variant="primary" icon="settings" autoFocus onClick={() => navigate(paths.settings('experience'))}>
              {t('settings.experience.title')}
            </Button>
          }
        />
      </Screen>
    );
  }

  return (
    <Screen
      title={t('addons.title')}
      back
      actions={
        <Button variant="primary" icon="plus" navId="addons:add" autoFocus onClick={() => setAdding(true)}>
          {t('addons.add')}
        </Button>
      }
    >
      <p className="screen__lead">{t('addons.lead')}</p>
      {installed.length === 0 ? (
        <EmptyState
          icon="addons"
          title={t('addons.none')}
          message={t('addons.noneHint')}
          action={
            <Button icon="sparkle" onClick={() => guarded(() => addonActions.enableDemo().then(() => resourceCache.invalidate()))}>
              {t('addons.addDemo')}
            </Button>
          }
        />
      ) : (
        <ul className="addon-list">
          {installed.map((a, i) => (
            <AddonCard key={a.transportUrl} addon={a} index={i} total={installed.length} />
          ))}
        </ul>
      )}
      {!hasDemo && installed.length > 0 ? (
        <div className="screen__pad-top">
          <Button icon="sparkle" onClick={() => guarded(() => addonActions.enableDemo().then(() => resourceCache.invalidate()))}>
            {t('addons.addDemo')}
          </Button>
        </div>
      ) : null}
      {adding ? <AddAddonDialog onClose={() => setAdding(false)} /> : null}
    </Screen>
  );
}
