import { useEffect, useState, type ReactElement } from 'react';
import { Button } from '../../components/buttons/Button';
import { Spinner } from '../../components/feedback/Feedback';
import { Icon } from '../../components/icons';
import { LumioLogo } from '../../brand/LumioLogo';
import { useT } from '../../i18n';
import { navigate, paths } from '../../app/router';
import { AVATARS, avatarColors, avatarImage, type AvatarId } from '../../cloud/avatars';
import { cloudStore, createProfile, listProfiles, selectProfile, setProfileAvatar, signOutOfCloud, type CloudProfile } from '../../stores/cloud';
import { toast } from '../../stores/ui';

const MAX_PROFILES = 6;

/** A profile's picture, or its first letter when none was chosen. */
export function ProfilePicture({ name, avatar, size = '10rem' }: { name: string; avatar?: AvatarId | null; size?: string }) {
  const [a, b] = avatarColors(avatar);
  return (
    <span className="profile-picture" style={{ width: size, height: size, background: `linear-gradient(135deg, ${a}, ${b})` }} aria-hidden="true">
      {avatar ? <img src={avatarImage(avatar)} alt="" decoding="async" draggable={false} /> : <span className="profile-picture__letter">{name.trim().charAt(0).toUpperCase()}</span>}
    </span>
  );
}

/** The ten pictures, to choose with the remote. */
function PicturePicker({ value, onPick, name }: { value: AvatarId | null; onPick: (a: AvatarId) => void; name: string }) {
  return (
    <div className="profiles__pictures" data-nav-row="profiles-pictures">
      {AVATARS.map((a) => (
        <button key={a.id} type="button" className={`profile-pick ${value === a.id ? 'is-selected' : ''}`} data-nav="" data-nav-id={`profiles:pic:${a.id}`} aria-pressed={value === a.id} aria-label={a.id} onClick={() => onPick(a.id)}>
          <ProfilePicture name={name || '?'} avatar={a.id} size="6.5rem" />
        </button>
      ))}
    </div>
  );
}

/**
 * "Who's watching?": the profiles of the LUMIO account. Choosing one shows that profile's My List,
 * Continue Watching and preferences on this device. Same design and pictures as on iPhone and iPad.
 */
export function ProfilesScreen() {
  const { t } = useT();
  const current = cloudStore.use((s) => s.profile);
  const [profiles, setProfiles] = useState<CloudProfile[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [picture, setPicture] = useState<AvatarId | null>('astronaut');
  const [editing, setEditing] = useState(false);
  const [changing, setChanging] = useState<CloudProfile | null>(null);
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
    if (editing) {
      setChanging(p);
      return;
    }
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
      const p = await createProfile(name, picture);
      setName('');
      setAdding(false);
      await choose(p);
    } catch {
      setBusy(false);
      toast(t('profiles.addFailed'));
    }
  };

  const changePicture = async (p: CloudProfile, a: AvatarId) => {
    try {
      const next = await setProfileAvatar(p, a);
      setProfiles((list) => list?.map((x) => (x.id === p.id ? next : x)) ?? list);
      setChanging(null);
    } catch {
      toast(t('profiles.pictureFailed'));
    }
  };

  let body: ReactElement;
  if (failed) {
    body = (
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
    );
  } else if (profiles === null || busy) {
    body = <Spinner kind="ring" size="5rem" label={t('common.loading')} />;
  } else if (changing) {
    body = (
      <div className="profiles__panel">
        <h1 className="profiles__title">{t('profiles.changePicture')}</h1>
        <p className="profiles__subtitle">{changing.name}</p>
        <PicturePicker name={changing.name} value={changing.avatar ?? null} onPick={(a) => void changePicture(changing, a)} />
        <div className="settings-actions" data-nav-row="profiles-change">
          <Button navId="profiles:change-cancel" onClick={() => setChanging(null)}>
            {t('common.cancel')}
          </Button>
        </div>
      </div>
    );
  } else if (adding) {
    body = (
      <form
        className="profiles__panel"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <h1 className="profiles__title">{profiles.length === 0 ? t('profiles.firstTitle') : t('profiles.addTitle')}</h1>
        <ProfilePicture name={name || '?'} avatar={picture} size="7rem" />
        <label className="field">
          <span className="field__label">{t('profiles.name')}</span>
          <input className="field__input" type="text" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} data-nav="" data-nav-id="profiles:name" data-nav-autofocus="" />
        </label>
        <p className="profiles__subtitle">{t('profiles.picture')}</p>
        <PicturePicker name={name} value={picture} onPick={setPicture} />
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
    );
  } else {
    body = (
      <div className="profiles__panel">
        <h1 className="profiles__title">{editing ? t('profiles.changePicture') : t('profiles.title')}</h1>
        <p className="profiles__subtitle">{editing ? t('profiles.choosePicture') : t('profiles.choose')}</p>
        <div className="profiles__grid" data-nav-row="profiles">
          {profiles.map((p, i) => (
            <button key={p.id} type="button" className={`profile-tile ${current?.id === p.id ? 'is-current' : ''} ${editing ? 'is-editing' : ''}`} data-nav="" data-nav-id={`profile:${p.id}`} data-nav-autofocus={(current ? current.id === p.id : i === 0) ? '' : undefined} onClick={() => void choose(p)}>
              <span className="profile-tile__frame">
                <ProfilePicture name={p.name} avatar={p.avatar} />
                {editing ? (
                  <span className="profile-tile__edit" aria-hidden="true">
                    <Icon name="sparkle" size="2.5rem" />
                  </span>
                ) : null}
              </span>
              <span className="profile-tile__name">{p.name}</span>
            </button>
          ))}
          {profiles.length < MAX_PROFILES && !editing ? (
            <button type="button" className="profile-tile profile-tile--add" data-nav="" data-nav-id="profile:add" onClick={() => (setPicture('astronaut'), setAdding(true))}>
              <span className="profile-tile__frame">
                <span className="profile-picture profile-picture--add" aria-hidden="true">
                  <Icon name="plus" size="3.5rem" />
                </span>
              </span>
              <span className="profile-tile__name">{t('profiles.add')}</span>
            </button>
          ) : null}
        </div>
        <div className="settings-actions profiles__footer" data-nav-row="profiles-footer">
          <Button navId="profiles:edit" icon={editing ? 'check' : 'user'} onClick={() => setEditing((e) => !e)}>
            {editing ? t('profiles.doneEditing') : t('profiles.changePictures')}
          </Button>
          {!editing ? (
            <Button navId="profiles:signout" onClick={() => (signOutOfCloud(), navigate(paths.home(), { replace: true }))}>
              {t('profiles.signOut')}
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="profiles" data-nav-scope="" data-nav-zone="profiles">
      <div className="profiles__planet" aria-hidden="true" />
      <div className="profiles__logo">
        <LumioLogo size="3rem" />
      </div>
      {body}
    </div>
  );
}
