import { useEffect, useRef, type ReactNode } from 'react';
import { LumioLogo } from '../brand/LumioLogo';
import { Button } from '../components/buttons/Button';
import { DemoBadge } from '../components/feedback/Feedback';
import { Icon, type IconName } from '../components/icons';
import { useT, type MessageKey } from '../i18n';
import { addonStore, selectDemoActive } from '../stores/addons';
import { cloudEnabled, cloudStore } from '../stores/cloud';
import { ProfilePicture } from '../components/ProfilePicture';
import { uiStore } from '../stores/ui';
import { goBack, navigate, paths, routerStore, type Route } from './router';

interface NavItem {
  key: MessageKey;
  icon?: IconName;
  path: string;
  match: Route['name'][];
  id: string;
}

/** The same simple navigation in every experience level. Technical tools live in Settings. */
const MAIN: NavItem[] = [
  { id: 'home', key: 'nav.home', path: paths.home(), match: ['home'] },
  { id: 'movies', key: 'nav.movies', path: paths.movies(), match: ['movies'] },
  { id: 'series', key: 'nav.series', path: paths.series(), match: ['series'] },
  { id: 'discover', key: 'nav.discover', path: paths.discover(), match: ['discover'] },
  { id: 'library', key: 'nav.myList', path: paths.library(), match: ['library'] },
];
const END: NavItem[] = [
  { id: 'search', key: 'nav.search', icon: 'search', path: paths.search(), match: ['search'] },
  { id: 'settings', key: 'nav.settings', icon: 'settings', path: paths.settings(), match: ['settings', 'addons', 'diagnostics'] },
];

function NavButton({ item, active }: { item: NavItem; active: boolean }) {
  const { t } = useT();
  // Search and Settings are round icon buttons; their name shows when selected.
  return (
    <button
      type="button"
      className={`topnav__item ${item.icon ? 'topnav__item--icon' : ''} ${active ? 'is-active' : ''}`}
      data-caption={item.icon ? t(item.key) : undefined}
      aria-current={active ? 'page' : undefined}
      onClick={() => navigate(item.path)}
      data-nav=""
      data-nav-id={`nav:${item.id}`}
      data-nav-preferred={active ? '' : undefined}
    >
      {item.icon ? <Icon name={item.icon} size="1.6rem" /> : null}
      <span className={item.icon ? 'sr-only' : undefined}>{t(item.key)}</span>
    </button>
  );
}

/** Who is watching: the profile's picture at the end of the bar; opens "Who's watching?". */
function ProfileButton({ active }: { active: boolean }) {
  const { t } = useT();
  const signedIn = cloudStore.use((s) => !!s.session);
  const profile = cloudStore.use((s) => s.profile);
  if (!cloudEnabled() || !signedIn) return null;
  return (
    <button
      type="button"
      className={`topnav__profile ${active ? 'is-active' : ''}`}
      onClick={() => navigate(paths.profiles())}
      data-nav=""
      data-nav-id="nav:profile"
      aria-label={profile ? t('nav.profile', { name: profile.name }) : t('cloud.switchProfile')}
    >
      {profile ? <ProfilePicture name={profile.name} avatar={profile.avatar} size="3rem" /> : <Icon name="user" size="1.6em" />}
    </button>
  );
}

export function TopNav() {
  const route = routerStore.use((s) => s.route.name);
  const hidden = uiStore.use((s) => s.navHidden);
  const demo = addonStore.use(selectDemoActive);
  const { t } = useT();
  return (
    <header className={`topnav ${hidden ? 'is-scrolled' : ''}`} data-nav-zone="nav">
      <nav className="topnav__bar" aria-label={t('nav.label')} data-nav-row="topnav">
        <span className="topnav__logo" aria-label="LUMIO">
          <LumioLogo size="1.9rem" />
        </span>
        <div className="topnav__main">
          {MAIN.map((item) => (
            <NavButton key={item.id} item={item} active={item.match.includes(route)} />
          ))}
        </div>
        <div className="topnav__end">
          {demo ? <DemoBadge /> : null}
          {END.map((item) => (
            <NavButton key={item.id} item={item} active={item.match.includes(route)} />
          ))}
          <ProfileButton active={route === 'profiles'} />
        </div>
      </nav>
    </header>
  );
}

export function Screen({ children, className, title, actions, back }: { children: ReactNode; className?: string; title?: string; actions?: ReactNode; back?: boolean }) {
  const { t } = useT();
  const last = useRef(false);
  // A new screen starts at the top: the navigation bar is visible again.
  useEffect(() => {
    uiStore.setState({ navHidden: false });
  }, []);
  return (
    <main
      className={`screen ${className ?? ''}`}
      data-nav-zone="content"
      data-nav-scroll="y"
      onScroll={(e: { currentTarget: HTMLElement }) => {
        const scrolled = e.currentTarget.scrollTop > 48;
        if (scrolled !== last.current) {
          last.current = scrolled;
          uiStore.setState({ navHidden: scrolled });
        }
      }}
    >
      {title || back ? (
        <header className="screen__header" data-nav-row="screen-header">
          {back ? (
            <Button icon="back" navId="screen:back" onClick={goBack}>
              {t('common.back')}
            </Button>
          ) : null}
          {title ? <h1 className="screen__title">{title}</h1> : null}
          <div className="screen__actions">{actions}</div>
        </header>
      ) : null}
      {children}
    </main>
  );
}
