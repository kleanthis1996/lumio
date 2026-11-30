import { useEffect, useState } from 'react';
import { Button } from '../../components/buttons/Button';
import { Spinner } from '../../components/feedback/Feedback';
import { Icon } from '../../components/icons';
import { LumioLogo } from '../../brand/LumioLogo';
import { useT } from '../../i18n';
import { navigate, paths } from '../../app/router';
import { cloudStore, createProfile, listProfiles, selectProfile, signOutOfCloud, type CloudProfile } from '../../stores/cloud';
import { toast } from '../../stores/ui';

const MAX_PROFILES = 6;

/**
 * "Who's watching?": the profiles of the LUMIO account. Choosing one shows that profile's My List,
 * Continue Watching and preferences on this device. The first time, the viewer names the first
 * profile (their own); more can be added up to six.
 */
export function ProfilesScreen() {
  const { t } = useT();
  const current = cloudStore.use((s) => s.profile);
  const [profiles, setProfiles] = useState<CloudProfile[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = () => {
    setFailed(false);
    listProfiles()
      .then((p) => {
        setProfiles(p);
        if (p.length === 0) setAdding(true);
      })
      .catch(() => setFailed(true));
  };
  useEffect(load, []);

  const choose = async (p: CloudProfile) => {
    setBusy(true);
    try {
      await selectProfile(p);
      navigate(paths.home(), { replace: true });
    } catch {
      toast(t('profiles.syncFailed'));
      navigate(paths.home(), { replace: true });
    }
  };

  const add = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const p = await createProfile(name);
      setName('');
      setAdding(false);
      await choose(p);
    } catch {
      setBusy(false);
      toast(t('profiles.addFailed'));
    }
  };

  return (
    <div className="profiles" data-nav-scope="" data-nav-zone="profiles">
      <div className="profiles__logo">
        <LumioLogo size="2.5rem" />
      </div>
      {failed ? (
        <div className="profiles__panel">
          <p className="profiles__note">{t('profiles.loadFailed')}</p>
          <div className="settings-actions" data-nav-row="profiles-retry">
            <Button variant="primary" icon="refresh" autoFocus navId="profiles:retry" onClick={load}>
              {t('common.tryAgain')}
            </Button>
            <Button navId="profiles:skip" onClick={() => navigate(paths.home(), { replace: true })}>
              {t('profiles.later')}
            </Button>
          </div>
        </div>
      ) : profiles === null || busy ? (
        <Spinner kind="ring" size="5rem" label={t('common.loading')} />
      ) : adding ? (
        <form
          className="profiles__panel"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <h1 className="profiles__title">{profiles.length === 0 ? t('profiles.firstTitle') : t('profiles.addTitle')}</h1>
          <label className="field">
            <span className="field__label">{t('profiles.name')}</span>
            <input className="field__input" type="text" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} data-nav="" data-nav-id="profiles:name" data-nav-autofocus="" />
          </label>
          <div className="settings-actions" data-nav-row="profiles-add">
            <Button variant="primary" type="submit" icon="check" navId="profiles:save" disabled={!name.trim()}>
              {t('profiles.save')}
            </Button>
            {profiles.length > 0 ? (
              <Button navId="profiles:cancel" onClick={() => setAdding(false)}>
                {t('common.cancel')}
              </Button>
            ) : null}
          </div>
        </form>
      ) : (
        <div className="profiles__panel">
          <h1 className="profiles__title">{t('profiles.title')}</h1>
          <div className="profiles__grid" data-nav-row="profiles">
            {profiles.map((p, i) => (
              <button key={p.id} type="button" className={`profile-tile ${current?.id === p.id ? 'is-current' : ''}`} data-nav="" data-nav-id={`profile:${p.id}`} data-nav-autofocus={(current ? current.id === p.id : i === 0) ? '' : undefined} onClick={() => void choose(p)}>
                <span className={`profile-tile__avatar profile-tile__avatar--${i % 6}`} aria-hidden="true">
                  {p.name.trim().charAt(0).toUpperCase()}
                </span>
                <span className="profile-tile__name">{p.name}</span>
              </button>
            ))}
            {profiles.length < MAX_PROFILES ? (
              <button type="button" className="profile-tile profile-tile--add" data-nav="" data-nav-id="profile:add" onClick={() => setAdding(true)}>
                <span className="profile-tile__avatar" aria-hidden="true">
                  <Icon name="plus" size="2.5rem" />
                </span>
                <span className="profile-tile__name">{t('profiles.add')}</span>
              </button>
            ) : null}
          </div>
          <div className="settings-actions profiles__footer" data-nav-row="profiles-footer">
            <Button navId="profiles:signout" onClick={() => (signOutOfCloud(), navigate(paths.home(), { replace: true }))}>
              {t('profiles.signOut')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
