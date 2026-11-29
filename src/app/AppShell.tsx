import { useEffect, useRef, type ReactNode } from 'react';
import { LumioMark } from '../brand/LumioLogo';
import { Button } from '../components/buttons/Button';
import { DemoBadge } from '../components/feedback/Feedback';
import { Icon, type IconName } from '../components/icons';
import { useT, type MessageKey } from '../i18n';
import { addonStore, selectDemoActive } from '../stores/addons';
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
  { id: 'ai', key: 'nav.ai', icon: 'sparkle', path: paths.ai(), match: ['ai'] },
  { id: 'library', key: 'nav.myList', path: paths.library(), match: ['library'] },
];
const END: NavItem[] = [
  { id: 'search', key: 'nav.search', icon: 'search', path: paths.search(), match: ['search'] },
  { id: 'settings', key: 'nav.settings', icon: 'settings', path: paths.settings(), match: ['settings', 'addons', 'diagnostics'] },
];

function NavButton({ item, active }: { item: NavItem; active: boolean }) {
  const { t } = useT();
  return (
    <button
      type="button"
      className={`topnav__item ${active ? 'is-active' : ''}`}
      aria-current={active ? 'page' : undefined}
      onClick={() => navigate(item.path)}
      data-nav=""
      data-nav-id={`nav:${item.id}`}
      data-nav-preferred={active ? '' : undefined}
    >
      {item.icon ? <Icon name={item.icon} size="1.35em" /> : null}
      <span>{t(item.key)}</span>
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
          <LumioMark size="2.25rem" />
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
