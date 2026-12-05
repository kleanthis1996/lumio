import { useMemo, useRef, useState, type ReactNode } from 'react';
import { AVATAR_CREDIT } from '../../cloud/avatars';
import { ProfilePicture } from '../../components/ProfilePicture';
import { Screen } from '../../app/AppShell';
import { navigate, paths } from '../../app/router';
import { LumioLogo } from '../../brand/LumioLogo';
import { launcherAvailable } from '../../launcher/native';
import { ServicesPanel } from '../services/ServicesPanel';
import { introProblem } from '../../brand/StartupIntro';
import { Button, Chip, Toggle } from '../../components/buttons/Button';
import { Icon, type IconName } from '../../components/icons';
import { Modal } from '../../components/overlays/Modal';
import { PinPad } from '../../components/overlays/PinPad';
import { LOCALES, setLocale, useT, type MessageKey } from '../../i18n';
import { StremioSignIn } from '../account/StremioSignIn';
import { httpClient } from '../../integrations/stremio/client/http';
import type { AudioPref } from '../../playback/tracks';
import { languageName } from '../../i18n/languages';
import { SubtitleLanguages } from '../preferences/SubtitleLanguages';

/** Audio languages offered in Settings (any can be the first choice; English is the default). */
const AUDIO_LANGUAGES = ['en', 'el', 'es', 'fr', 'de', 'it', 'pt', 'tr', 'ru', 'ja', 'ko', 'zh'];
import { resourceCache } from '../../services/resource';
import { addonActions, addonStore, selectDemoActive } from '../../stores/addons';
import { storage } from '../../stores/createStore';
import {
  experienceStore,
  levelAtLeast,
  pinSupported,
  removePin,
  setLevel,
  setPin,
  type ExperienceLevel,
} from '../../stores/experience';
import { libraryActions, libraryStore } from '../../stores/library';
import { clearPlaybackHistory, getPlayback } from '../../stores/playback';
import { preferencesStore, resetPreferences, setPreference, type Resolution, type SubtitleSize, type StartupAnimation, type SubtitlePosition, type TextSize, type TvPreview } from '../../stores/preferences';
import { sessionActions, sessionStore } from '../../stores/session';
import { perfActions, perfStore } from '../../stores/performance';
import type { PerfMode } from '../../performance/budget';
import { toast } from '../../stores/ui';
import { cloudEnabled, cloudStore, signOutOfCloud, syncNow } from '../../stores/cloud';
import { formatBytes } from '../../utils/format';
import { clearRecentSearches } from '../search/SearchScreen';

interface SectionDef {
  id: string;
  label: MessageKey;
  icon: IconName;
  min: ExperienceLevel;
  /** Where it sits in the menu. Standard viewers see Account, Playback, Appearance, Application. */
  group: SettingsGroup;
}

type SettingsGroup = 'account' | 'playback' | 'appearance' | 'application' | 'advanced' | 'expert';

const SECTIONS: SectionDef[] = [
  { id: 'language', label: 'settings.language.title', icon: 'discover', min: 'standard', group: 'playback' },
  { id: 'subtitles', label: 'settings.subtitles.title', icon: 'subtitles', min: 'standard', group: 'playback' },
  { id: 'display', label: 'settings.display.title', icon: 'sparkle', min: 'standard', group: 'appearance' },
  { id: 'experience', label: 'settings.experience.title', icon: 'user', min: 'standard', group: 'application' },
  { id: 'about', label: 'settings.about.title', icon: 'info', min: 'standard', group: 'application' },
  { id: 'sources', label: 'settings.sources.title', icon: 'sources', min: 'advanced', group: 'advanced' },
  { id: 'playback', label: 'settings.playback.title', icon: 'play', min: 'advanced', group: 'advanced' },
  { id: 'addons', label: 'settings.addons.title', icon: 'addons', min: 'advanced', group: 'advanced' },
  { id: 'account', label: 'settings.account.title', icon: 'link', min: 'standard', group: 'account' },
  { id: 'diagnostics', label: 'settings.diagnostics.title', icon: 'alert', min: 'advanced', group: 'advanced' },
  { id: 'storage', label: 'settings.storage.title', icon: 'library', min: 'advanced', group: 'advanced' },
  { id: 'security', label: 'settings.security.title', icon: 'settings', min: 'advanced', group: 'advanced' },
  { id: 'developer', label: 'settings.developer.title', icon: 'remote', min: 'expert', group: 'expert' },
];

function Group({ title, children, description }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <section className="settings-group">
      <h3 className="settings-group__title">{title}</h3>
      {description ? <p className="settings-group__desc">{description}</p> : null}
      <div className="settings-group__body">{children}</div>
    </section>
  );
}

function Choice<T extends string | number>({ rowId, label, value, options, onChange, description }: { rowId: string; label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; description?: string }) {
  return (
    <div className="setting-choice">
      <span className="setting-choice__label">{label}</span>
      {description ? <span className="setting-choice__desc">{description}</span> : null}
      <div className="setting-choice__options" data-nav-row={rowId}>
        {options.map((o) => (
          <Chip key={String(o.value)} selected={o.value === value} navId={`${rowId}:${o.value}`} onClick={() => onChange(o.value)}>
            {o.label}
          </Chip>
        ))}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Standard sections */

function LanguageSection() {
  const { t, locale } = useT();
  const audio = preferencesStore.use((s) => s.audio.language);
  const audioDescription = preferencesStore.use((s) => s.audio.description);
  const subs = preferencesStore.use((s) => s.subtitles);
  return (
    <>
      <Group title={t('settings.language.app')} description={t('settings.language.appHint')}>
        <Choice rowId="pref-applang" label={t('settings.language.app')} value={locale} options={LOCALES.map((l) => ({ value: l.code, label: l.nativeName }))} onChange={(v) => setLocale(v)} />
      </Group>
      <Group title={t('settings.language.audio')} description={t('settings.language.audioHint')}>
        <Choice<AudioPref>
          rowId="pref-audio"
          label={t('settings.language.audio')}
          value={audio}
          options={[
            ...AUDIO_LANGUAGES.map((code) => ({ value: code, label: languageName(code, locale) ?? code })),
            { value: 'auto', label: t('settings.language.original') },
          ]}
          onChange={(v) => setPreference('audio', { language: v })}
        />
        <Toggle
          checked={audioDescription}
          label={t('settings.language.audioDescription')}
          description={t('settings.language.audioDescriptionHint')}
          onChange={(v) => setPreference('audio', { description: v })}
        />
      </Group>
      <Group title={t('settings.language.subtitles')} description={t('settings.language.subtitlesHint')}>
        <Toggle checked={subs.language !== 'off'} label={t('settings.language.subtitlesOn')} navId="pref-subs" onChange={(v) => setPreference('subtitles', { language: v ? 'auto' : 'off' })} />
        {subs.language !== 'off' ? <SubtitleLanguages navPrefix="settings" value={subs.languages} onChange={(languages) => setPreference('subtitles', { languages })} /> : null}
      </Group>
    </>
  );
}

function SubtitlesSection() {
  const { t } = useT();
  const s = preferencesStore.use((x) => x.subtitles);
  return (
    <Group title={t('settings.subtitles.appearance')}>
      <Choice<SubtitleSize>
        rowId="pref-subsize"
        label={t('settings.subtitles.size')}
        value={s.size}
        options={[
          { value: 'small', label: t('settings.size.small') },
          { value: 'medium', label: t('settings.size.medium') },
          { value: 'large', label: t('settings.size.large') },
        ]}
        onChange={(v) => setPreference('subtitles', { size: v })}
      />
      <Choice<SubtitlePosition>
        rowId="pref-subpos"
        label={t('settings.subtitles.position')}
        description={t('settings.subtitles.positionHint')}
        value={s.position}
        options={[
          { value: 'lower', label: t('settings.subtitles.position.lower') },
          { value: 'standard', label: t('settings.subtitles.position.standard') },
          { value: 'higher', label: t('settings.subtitles.position.higher') },
        ]}
        onChange={(v) => setPreference('subtitles', { position: v })}
      />
      <Toggle checked={s.background} label={t('settings.subtitles.background')} onChange={(v) => setPreference('subtitles', { background: v })} />
      <div className={`subtitle-preview subtitle-preview--${s.size} subtitle-preview--${s.position} ${s.background ? 'has-bg' : ''}`}>
        <span>{t('settings.subtitles.sample')}</span>
      </div>
    </Group>
  );
}

function DisplaySection() {
  const { t } = useT();
  const a = preferencesStore.use((s) => s.appearance);
  const mode = perfStore.use((s) => s.mode);
  const detected = perfStore.use((s) => s.detected.tier);
  const lowered = perfStore.use((s) => s.mode === 'auto' && s.runtimeCap !== null);
  return (
    <Group title={t('settings.display.title')}>
      <Choice<TextSize>
        rowId="pref-textsize"
        label={t('settings.display.textSize')}
        description={t('settings.display.textSizeHint')}
        value={a.textSize}
        options={[
          { value: 'standard', label: t('settings.size.standard') },
          { value: 'large', label: t('settings.size.large') },
          { value: 'xlarge', label: t('settings.size.xlarge') },
        ]}
        onChange={(v) => setPreference('appearance', { textSize: v })}
      />
      <Choice<PerfMode>
        rowId="pref-perf"
        label={t('settings.display.performance')}
        description={`${t('settings.display.performanceHint')} ${t('settings.display.performanceDetected', { tier: t(`perf.tier.${detected}`) })}${lowered ? ` ${t('settings.display.performanceLowered')}` : ''}`}
        value={mode}
        options={[
          { value: 'auto', label: t('perf.mode.auto') },
          { value: 'light', label: t('perf.mode.light') },
          { value: 'rich', label: t('perf.mode.rich') },
        ]}
        onChange={(v) => perfActions.setMode(v)}
      />
      <Toggle checked={a.reduceMotion} label={t('settings.display.reduceMotion')} description={t('settings.display.reduceMotionHint')} onChange={(v) => setPreference('appearance', { reduceMotion: v })} />
      <Choice<StartupAnimation>
        rowId="pref-intro"
        label={t('settings.display.intro')}
        description={t('settings.display.introHint')}
        value={a.startupAnimation}
        options={[
          { value: 'full', label: t('settings.intro.full') },
          { value: 'short', label: t('settings.intro.short') },
          { value: 'off', label: t('settings.intro.off') },
        ]}
        onChange={(v) => setPreference('appearance', { startupAnimation: v })}
      />
      <Toggle checked={a.startupSound} label={t('settings.display.introSound')} description={t('settings.display.introSoundHint')} onChange={(v) => setPreference('appearance', { startupSound: v })} />
    </Group>
  );
}

const LEVELS: { id: ExperienceLevel; icon: IconName }[] = [
  { id: 'standard', icon: 'home' },
  { id: 'advanced', icon: 'settings' },
  { id: 'expert', icon: 'remote' },
];

function ExperienceSection() {
  const { t } = useT();
  const level = experienceStore.use((s) => s.level);
  const hasPin = experienceStore.use((s) => s.pin !== null);
  const [confirm, setConfirm] = useState<ExperienceLevel | null>(null);
  const [askPin, setAskPin] = useState<ExperienceLevel | null>(null);
  const [pinError, setPinError] = useState<string | undefined>();

  const apply = async (target: ExperienceLevel, pin?: string) => {
    const r = await setLevel(target, pin);
    if (r.ok) {
      setAskPin(null);
      setConfirm(null);
      setPinError(undefined);
      toast(t('settings.experience.changed', { level: t(`experience.${target}.name` as MessageKey) }), 'success');
    } else setPinError(r.reason === 'locked' ? t('pin.locked', { seconds: r.retryInSec ?? 60 }) : t('pin.wrong'));
  };

  const choose = (target: ExperienceLevel) => {
    if (target === level) return;
    if (levelAtLeast(target, 'advanced') && !levelAtLeast(level, target)) setConfirm(target);
    else void apply(target);
  };

  return (
    <>
      <Group title={t('settings.experience.title')} description={t('settings.experience.description')}>
        <div className="level-cards" data-nav-row="levels">
          {LEVELS.map((l) => (
            <button
              key={l.id}
              type="button"
              className={`level-card ${level === l.id ? 'is-selected' : ''}`}
              aria-pressed={level === l.id}
              onClick={() => choose(l.id)}
              data-nav=""
              data-nav-id={`level:${l.id}`}
              data-nav-autofocus={level === l.id ? '' : undefined}
            >
              <Icon name={l.icon} size="2rem" />
              <span className="level-card__name">
                {t(`experience.${l.id}.name` as MessageKey)}
                {level === l.id ? <Icon name="check" size="1em" /> : null}
              </span>
              <span className="level-card__text">{t(`experience.${l.id}.description` as MessageKey)}</span>
            </button>
          ))}
        </div>
        <p className="footnote">{t('settings.experience.safe')}</p>
      </Group>
      {confirm ? (
        <Modal title={t('experience.confirm.title', { level: t(`experience.${confirm}.name` as MessageKey) })} onClose={() => setConfirm(null)}>
          <p className="modal__text">{t(`experience.${confirm}.explain` as MessageKey)}</p>
          <p className="modal__text">{t('experience.confirm.safe')}</p>
          <div className="modal__actions" data-nav-row="experience-confirm">
            <Button
              variant="primary"
              autoFocus
              navId="experience:enable"
              onClick={() => {
                if (hasPin) {
                  setAskPin(confirm);
                  setConfirm(null);
                } else void apply(confirm);
              }}
            >
              {t('experience.confirm.enable')}
            </Button>
            <Button navId="experience:cancel" onClick={() => setConfirm(null)}>
              {t('common.cancel')}
            </Button>
          </div>
        </Modal>
      ) : null}
      {askPin ? <PinPad title={t('pin.enterTitle')} message={t('pin.enterMessage')} error={pinError} onSubmit={(pin) => void apply(askPin, pin)} onClose={() => (setAskPin(null), setPinError(undefined))} /> : null}
    </>
  );
}

/**
 * The About logo. In the Android TV app it is also the discreet way into the administrator
 * menu (Launcher Mode): five presses of OK within a few seconds. Elsewhere it is just the logo.
 */
function SecretLogo() {
  const presses = useRef<number[]>([]);
  if (!launcherAvailable()) return <LumioLogo size="2.5rem" />;
  const press = () => {
    const now = Date.now();
    presses.current = [...presses.current.filter((t) => now - t < 4000), now];
    if (presses.current.length >= 5) {
      presses.current = [];
      navigate(paths.admin());
    }
  };
  return (
    <button type="button" className="about__logo-button" data-nav="" data-nav-id="settings:about-logo" aria-label="LUMIO" onClick={press}>
      <LumioLogo size="2.5rem" />
    </button>
  );
}

function AboutSection() {
  const { t } = useT();
  const [introIssue] = useState(introProblem);
  return (
    <Group title={t('settings.about.title')}>
      <div className="about">
        <SecretLogo />
        <p className="about__tagline">{t('brand.tagline')}</p>
        <dl className="about__facts">
          <dt>{t('settings.about.version')}</dt>
          <dd>{__LUMIO_VERSION__}</dd>
        </dl>
        {introIssue ? (
          <p className="footnote" data-testid="intro-diagnostic">
            {t('settings.about.introIssue', { reason: `${introIssue.reason} · ${introIssue.platform} · mp4: ${introIssue.mp4}` })}
          </p>
        ) : null}
        <p className="footnote">{t('settings.about.legal')}</p>
        <p className="footnote">{t('settings.about.pictures', { credit: AVATAR_CREDIT })}</p>
        <Button icon="refresh" onClick={() => (sessionActions.resetOnboarding(), navigate(paths.onboarding()))}>
          {t('settings.about.showWelcome')}
        </Button>
      </div>
    </Group>
  );
}

/* ---------------------------------------------------------------- Advanced sections */

function SourcesSection() {
  const { t } = useT();
  const p = preferencesStore.use((s) => s.playback);
  const demo = addonStore.use(selectDemoActive);
  return (
    <>
      <Group title={t('settings.sources.smartPlay')} description={t('settings.sources.smartPlayHint')}>
        <Choice<Resolution>
          rowId="pref-maxres"
          label={t('settings.sources.maxQuality')}
          value={p.maxResolution}
          options={[
            { value: 2160, label: '4K' },
            { value: 1080, label: '1080p' },
            { value: 720, label: '720p' },
            { value: 480, label: '480p' },
          ]}
          onChange={(v) => setPreference('playback', { maxResolution: v })}
        />
        <Choice<number> rowId="pref-attempts" label={t('settings.sources.attempts')} value={p.maxAttempts} options={[1, 2, 3, 4, 5].map((n) => ({ value: n, label: String(n) }))} onChange={(v) => setPreference('playback', { maxAttempts: v })} />
        <Toggle checked={p.preferHdr} label={t('settings.sources.preferHdr')} description={t('settings.sources.preferHdrHint')} onChange={(v) => setPreference('playback', { preferHdr: v })} />
        <Toggle checked={p.hideNotWebReady} label={t('settings.sources.skipNotWebReady')} description={t('settings.sources.skipNotWebReadyHint')} onChange={(v) => setPreference('playback', { hideNotWebReady: v })} />
        <Toggle checked={p.manualSourceSelection} label={t('settings.sources.manual')} description={t('settings.sources.manualHint')} onChange={(v) => setPreference('playback', { manualSourceSelection: v })} />
      </Group>
      <Group title={t('settings.sources.languageTitle')} description={t('settings.sources.languageHint')}>
        <Button icon="discover" onClick={() => navigate(paths.settings('language'), { replace: true })}>
          {t('settings.language.title')}
        </Button>
      </Group>
      <Group title={t('settings.sources.demoTitle')} description={t('settings.sources.demoHint')}>
        <Toggle
          checked={demo}
          label={t('settings.sources.demo')}
          onChange={(v) => {
            try {
              if (v) void addonActions.enableDemo().then(() => resourceCache.invalidate());
              else addonActions.disableDemo();
              resourceCache.invalidate();
            } catch (e) {
              toast(e instanceof Error ? e.message : String(e), 'error');
            }
          }}
        />
      </Group>
    </>
  );
}

function PlaybackSection() {
  const { t } = useT();
  const p = preferencesStore.use((s) => s.playback);
  const caps = useMemo(() => getPlayback().engine.capabilities, []);
  return (
    <>
      <Group title={t('settings.playback.behaviour')}>
        <Toggle checked={p.autoplayNextEpisode} label={t('settings.playback.autoplay')} onChange={(v) => setPreference('playback', { autoplayNextEpisode: v })} />
      </Group>
      <Group title={t('settings.playback.decoding')} description={t('settings.playback.decodingHint')}>
        <p className="setting-static">{t('settings.playback.decodingBrowser')}</p>
      </Group>
      <Group title={t('settings.playback.capabilities')} description={t('settings.playback.capabilitiesHint')}>
        <ul className="caps">
          <li>
            <Icon name={caps.sourceKinds.includes('http') ? 'check' : 'close'} /> {t('settings.playback.capHttp', { formats: caps.containers.map((c) => c.toUpperCase()).join(', ') })}
          </li>
          <li>
            <Icon name="check" /> {t('settings.playback.capDemo')}
          </li>
          <li>
            <Icon name="close" /> {t('settings.playback.capTorrent')}
          </li>
          <li>
            <Icon name={caps.hdr ? 'check' : 'close'} /> {t('settings.playback.capHdr')}
          </li>
          <li>
            <Icon name="close" /> {t('settings.playback.capAudioTracks')}
          </li>
        </ul>
      </Group>
    </>
  );
}

function AddonsLinkSection() {
  const { t, tp } = useT();
  const installed = addonStore.use((s) => s.installed);
  return (
    <Group title={t('settings.addons.title')} description={tp('settings.addons.count', installed.length)}>
      <Button variant="primary" icon="addons" navId="settings:open-addons" onClick={() => navigate(paths.addons())}>
        {t('addons.manage')}
      </Button>
    </Group>
  );
}

/** LUMIO account (cloud): shown only when the cloud is set up. */
function CloudSection() {
  const { t, locale } = useT();
  const signedIn = cloudStore.use((s) => !!s.session);
  const profile = cloudStore.use((s) => s.profile);
  const syncing = cloudStore.use((s) => s.syncing);
  const lastError = cloudStore.use((s) => s.lastError);
  const last = cloudStore.use((s) => (s.profile ? s.lastSync[s.profile.id] : 0));
  if (!cloudEnabled()) return null;
  return (
    <Group title={t('cloud.title')} description={t('cloud.hint')}>
      {signedIn ? (
        <>
          <div className="info-card">
            {profile ? <ProfilePicture name={profile.name} avatar={profile.avatar} size="3.5rem" /> : <Icon name="user" size="1.75rem" />}
            <div>
              <strong>{profile ? t('cloud.signedIn', { profile: profile.name }) : t('cloud.signedInNoProfile')}</strong>
              <p>{syncing ? t('cloud.syncing') : lastError ? t('cloud.error') : last ? t('cloud.lastSync', { time: new Date(last).toLocaleString(locale === 'el' ? 'el-GR' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' }) }) : t('cloud.never')}</p>
            </div>
          </div>
          <div className="settings-actions" data-nav-row="settings-cloud">
            <Button variant="primary" icon="user" navId="settings-cloud:profiles" onClick={() => navigate(paths.profiles())}>
              {t('cloud.switchProfile')}
            </Button>
            {profile ? (
              <Button icon="refresh" navId="settings-cloud:sync" disabled={syncing} onClick={() => void syncNow()}>
                {t('cloud.syncNow')}
              </Button>
            ) : null}
            <Button navId="settings-cloud:signout" onClick={() => signOutOfCloud()}>
              {t('cloud.signOut')}
            </Button>
          </div>
        </>
      ) : (
        <p className="setting-static">{t('cloud.signInHint')}</p>
      )}
    </Group>
  );
}

function AccountSection() {
  const { t, locale } = useT();
  const account = sessionStore.use((s) => s.account);
  const importedAt = sessionStore.use((s) => s.accountImportedAt);
  const [open, setOpen] = useState(false);
  const linked = account.state === 'linked' ? account : null;
  return (
    <Group title={t('settings.account.title')} description={t('settings.account.plan')}>
      {linked ? (
        <div className="info-card">
          <Icon name="link" size="1.75rem" />
          <div>
            <strong>{linked.email ? t('account.linkedAs', { email: linked.email }) : t('account.linkedNoEmail')}</strong>
            {importedAt ? <p>{t('account.lastImport', { date: new Date(importedAt).toLocaleDateString(locale === 'el' ? 'el-GR' : 'en-GB') })}</p> : null}
          </div>
        </div>
      ) : null}
      {open ? (
        <>
          <p className="setting-static">{t('account.updateHint')}</p>
          <StremioSignIn
            navPrefix="settings-account"
            initialEmail={linked?.email ?? ''}
            onConfirm={(r) => {
              const n = addonActions.importFromAccount(r.addons);
              sessionActions.accountLinked(r.email);
              sessionActions.completeSourcesSetup();
              resourceCache.invalidate();
              setOpen(false);
              toast(t('account.imported', { count: n }), 'success');
              // Signed in to the LUMIO cloud too: choose who is watching.
              if (r.cloudSignedIn) navigate(paths.profiles());
            }}
            extraActions={
              <Button size="lg" navId="settings-account:cancel" onClick={() => setOpen(false)}>
                {t('common.cancel')}
              </Button>
            }
          />
        </>
      ) : (
        <div className="settings-actions" data-nav-row="settings-account">
          <Button variant="primary" icon="link" navId="settings-account:open" onClick={() => setOpen(true)}>
            {linked ? t('account.update') : t('account.connect')}
          </Button>
          {linked ? (
            <Button icon="trash" navId="settings-account:forget" onClick={() => sessionActions.forgetAccount()}>
              {t('account.forget')}
            </Button>
          ) : null}
        </div>
      )}
      {linked ? <ServicesPanel mode="settings" /> : null}
    </Group>
  );
}

function DiagnosticsLinkSection() {
  const { t } = useT();
  return (
    <Group title={t('settings.diagnostics.title')} description={t('settings.diagnostics.hint')}>
      <Button variant="primary" icon="alert" navId="settings:open-diagnostics" onClick={() => navigate(paths.diagnostics())}>
        {t('settings.diagnostics.open')}
      </Button>
    </Group>
  );
}

function StorageSection() {
  const { t } = useT();
  const [, bump] = useState(0);
  const usage = storage.usage();
  const total = usage.reduce((s, u) => s + u.bytes, 0);
  const lib = libraryStore.use((s) => s);
  const refresh = () => bump((n) => n + 1);
  return (
    <>
      <Group title={t('settings.storage.device')} description={t('settings.storage.used', { size: formatBytes(total) })}>
        <ul className="usage">
          {usage.map((u) => (
            <li key={u.key}>
              <span>{u.key}</span>
              <span>{formatBytes(u.bytes)}</span>
            </li>
          ))}
        </ul>
      </Group>
      <Group title={t('settings.storage.clear')}>
        <div className="settings-actions" data-nav-row="storage-actions">
          <Button icon="refresh" onClick={() => (resourceCache.clear(), httpClient.clearCache(), toast(t('settings.storage.cacheCleared'), 'success'))}>
            {t('settings.storage.clearCache')}
          </Button>
          <Button icon="search" onClick={() => (clearRecentSearches(), refresh(), toast(t('settings.storage.searchCleared'), 'success'))}>
            {t('settings.storage.clearSearch')}
          </Button>
          <Button icon="sources" onClick={() => (clearPlaybackHistory(), refresh(), toast(t('settings.storage.historyCleared'), 'success'))}>
            {t('settings.storage.clearHistory')}
          </Button>
        </div>
        <div className="settings-actions" data-nav-row="storage-danger">
          <Button variant="danger" icon="trash" disabled={lib.list.length === 0 && lib.continueWatching.length === 0} onClick={() => (libraryActions.clear(), refresh(), toast(t('settings.storage.libraryCleared')))}>
            {t('settings.storage.clearLibrary')}
          </Button>
          <Button variant="danger" icon="trash" onClick={() => (resetPreferences(), refresh(), toast(t('settings.storage.settingsReset')))}>
            {t('settings.storage.resetSettings')}
          </Button>
        </div>
      </Group>
    </>
  );
}

function SecuritySection() {
  const { t } = useT();
  const hasPin = experienceStore.use((s) => s.pin !== null);
  const [mode, setMode] = useState<'none' | 'set' | 'confirm' | 'remove'>('none');
  const [first, setFirst] = useState('');
  const [error, setError] = useState<string | undefined>();
  const close = () => (setMode('none'), setFirst(''), setError(undefined));
  if (!pinSupported()) {
    return (
      <Group title={t('settings.security.title')}>
        <p className="setting-static">{t('settings.security.unsupported')}</p>
      </Group>
    );
  }
  return (
    <Group title={t('settings.security.pin')} description={t('settings.security.pinHint')}>
      <p className="setting-static">{hasPin ? t('settings.security.pinOn') : t('settings.security.pinOff')}</p>
      <div className="settings-actions" data-nav-row="pin-actions">
        <Button icon="settings" navId="pin:set" onClick={() => setMode('set')}>
          {hasPin ? t('settings.security.changePin') : t('settings.security.setPin')}
        </Button>
        {hasPin ? (
          <Button variant="danger" icon="trash" navId="pin:remove" onClick={() => setMode('remove')}>
            {t('settings.security.removePin')}
          </Button>
        ) : null}
      </div>
      {mode === 'set' ? (
        <PinPad
          title={t('pin.newTitle')}
          onSubmit={(pin) => {
            setFirst(pin);
            setMode('confirm');
          }}
          onClose={close}
        />
      ) : null}
      {mode === 'confirm' ? (
        <PinPad
          title={t('pin.confirmTitle')}
          error={error}
          onSubmit={(pin) => {
            if (pin !== first) return setError(t('pin.mismatch'));
            void setPin(pin).then(() => {
              close();
              toast(t('pin.saved'), 'success');
            });
          }}
          onClose={close}
        />
      ) : null}
      {mode === 'remove' ? (
        <PinPad
          title={t('pin.enterTitle')}
          error={error}
          onSubmit={(pin) =>
            void removePin(pin).then((ok) => {
              if (ok) {
                close();
                toast(t('pin.removed'), 'success');
              } else setError(t('pin.wrong'));
            })
          }
          onClose={close}
        />
      ) : null}
    </Group>
  );
}

function DeveloperSection() {
  const { t } = useT();
  const a = preferencesStore.use((s) => s.appearance);
  return (
    <Group title={t('settings.developer.title')} description={t('settings.developer.hint')}>
      <Choice<TvPreview>
        rowId="pref-tv"
        label={t('settings.developer.preview')}
        value={a.tvPreview}
        options={[
          { value: 'responsive', label: t('settings.developer.fit') },
          { value: '1080p', label: '1920 × 1080' },
          { value: '4k', label: '3840 × 2160' },
        ]}
        onChange={(v) => setPreference('appearance', { tvPreview: v })}
      />
      <Toggle checked={a.showRemoteOverlay} label={t('settings.developer.remote')} description={t('settings.developer.remoteHint')} onChange={(v) => setPreference('appearance', { showRemoteOverlay: v })} />
    </Group>
  );
}

const RENDER: Record<string, () => ReactNode> = {
  language: () => <LanguageSection />,
  subtitles: () => <SubtitlesSection />,
  display: () => <DisplaySection />,
  experience: () => <ExperienceSection />,
  about: () => <AboutSection />,
  sources: () => <SourcesSection />,
  playback: () => <PlaybackSection />,
  addons: () => <AddonsLinkSection />,
  account: () => (
    <>
      <CloudSection />
      <AccountSection />
    </>
  ),
  diagnostics: () => <DiagnosticsLinkSection />,
  storage: () => <StorageSection />,
  security: () => <SecuritySection />,
  developer: () => <DeveloperSection />,
};

export function SettingsScreen({ section }: { section?: string }) {
  const { t } = useT();
  const level = experienceStore.use((s) => s.level);
  const visible = SECTIONS.filter((s) => levelAtLeast(level, s.min));
  const current = visible.some((s) => s.id === section) ? section! : 'language';
  const groups: { title: MessageKey; items: SectionDef[] }[] = [
    { title: 'settings.group.account', items: visible.filter((s) => s.group === 'account') },
    { title: 'settings.group.playback', items: visible.filter((s) => s.group === 'playback') },
    { title: 'settings.group.appearance', items: visible.filter((s) => s.group === 'appearance') },
    { title: 'settings.group.application', items: visible.filter((s) => s.group === 'application') },
    { title: 'settings.group.advanced', items: visible.filter((s) => s.group === 'advanced') },
    { title: 'settings.group.expert', items: visible.filter((s) => s.group === 'expert') },
  ];
  return (
    <Screen title={t('nav.settings')} className="screen--settings">
      <div className="settings">
        <div className="settings__nav" aria-label={t('settings.sections')} data-nav-zone="settings-nav" data-nav-trap-y="" data-nav-scroll="y">
          {groups
            .filter((g) => g.items.length)
            .map((g, gi) => (
              <div key={gi} className="settings__nav-group">
                {g.title ? <span className="settings__nav-heading">{t(g.title)}</span> : null}
                <ul>
                  {g.items.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        className={`settings__nav-item ${s.id === current ? 'is-active' : ''}`}
                        aria-current={s.id === current ? 'page' : undefined}
                        onClick={() => navigate(paths.settings(s.id), { replace: true })}
                        onFocus={() => s.id !== current && navigate(paths.settings(s.id), { replace: true })}
                        data-nav=""
                        data-nav-id={`settings:${s.id}`}
                        data-nav-autofocus={s.id === current ? '' : undefined}
                      >
                        <Icon name={s.icon} />
                        <span>{t(s.label)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
        </div>
        <div className="settings__panel" key={current} data-nav-zone="settings-panel" data-nav-trap-y="" data-nav-scroll="y">
          <h2 className="settings__panel-title">{t(SECTIONS.find((s) => s.id === current)!.label)}</h2>
          {RENDER[current]()}
        </div>
      </div>
    </Screen>
  );
}
