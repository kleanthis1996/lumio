import { lazy, Suspense, useEffect, useState } from 'react';
import { Toasts } from '../components/feedback/Feedback';
import { DetailsScreen } from '../features/details/DetailsScreen';
import { DiscoverHub } from '../features/discover/DiscoverHub';
import { MoviesScreen, SeriesScreen } from '../features/discover/TypeScreens';
import { HomeScreen } from '../features/home/HomeScreen';
import { LibraryScreen } from '../features/library/LibraryScreen';
import { Onboarding, Splash } from '../features/onboarding/Onboarding';
import { PlayerScreen } from '../features/playback/PlayerScreen';
import { SearchScreen } from '../features/search/SearchScreen';
import { RemoteOverlay, TvStage } from '../navigation/DevTools';
import { focusManager } from '../navigation/focusManager';
import { addonActions } from '../stores/addons';
import { sessionActions, sessionStore } from '../stores/session';
import { TopNav } from './AppShell';
import { i18nStore, t, useT } from '../i18n';
import { disposePlayback } from '../stores/playback';
import { navigate, paths, routerStore, type Route } from './router';
import { perfActions, perfStore } from '../stores/performance';

/*
 * Code splitting: screens that are not needed to reach and play content load on first use
 * (from the app's own files, so it takes milliseconds). On mid/high-tier devices they are also
 * fetched in idle time after start-up, so opening them is instant; low-tier devices skip that.
 */
const loadSettings = () => import('../features/settings/SettingsScreen');
const loadAddons = () => import('../features/addons/AddonsScreen');
const loadAi = () => import('../features/ai/AiScreen');
const loadDiagnostics = () => import('../features/diagnostics/DiagnosticsScreen');
const SettingsScreen = lazy(() => loadSettings().then((m) => ({ default: m.SettingsScreen })));
const AddonsScreen = lazy(() => loadAddons().then((m) => ({ default: m.AddonsScreen })));
const AiScreen = lazy(() => loadAi().then((m) => ({ default: m.AiScreen })));
const DiagnosticsScreen = lazy(() => loadDiagnostics().then((m) => ({ default: m.DiagnosticsScreen })));

function prefetchScreens() {
  if (!perfStore.getState().budget.prefetchScreens) return;
  const idle = (fn: () => void) => ('requestIdleCallback' in window ? window.requestIdleCallback(fn, { timeout: 5000 }) : setTimeout(fn, 2000));
  idle(() => [loadSettings, loadAddons, loadAi, loadDiagnostics].forEach((f) => void f().catch(() => undefined)));
}

/** Identity of the mounted screen. Query/section changes inside a screen do not remount it. */
function screenKey(route: Route): string {
  switch (route.name) {
    case 'details':
      return `details:${route.type}:${route.id}`;
    case 'player':
      return `player:${route.id}:${route.videoId}:${route.source ?? ''}`;
    case 'discover':
      // The Movies/Series filter changes the address but keeps the screen (and focus) in place.
      return `discover:${route.genre ?? ''}:${route.mood ?? ''}`;
    default:
      return route.name;
  }
}

function renderScreen(route: Route) {
  switch (route.name) {
    case 'home':
      return <HomeScreen />;
    case 'discover':
      return <DiscoverHub type={route.type} genre={route.genre} mood={route.mood} />;
    case 'ai':
      return <AiScreen initialQuery={route.q} />;
    case 'diagnostics':
      return <DiagnosticsScreen />;
    case 'movies':
      return <MoviesScreen />;
    case 'series':
      return <SeriesScreen />;
    case 'search':
      return <SearchScreen initialQuery={route.q} />;
    case 'details':
      return <DetailsScreen type={route.type} id={route.id} />;
    case 'library':
      return <LibraryScreen initialTab={route.tab} />;
    case 'addons':
      return <AddonsScreen />;
    case 'settings':
      return <SettingsScreen section={route.section} />;
    default:
      return <HomeScreen />;
  }
}

/** The brand intro plays in full only on the very first launch; later starts never wait for it. */
const FIRST_LAUNCH_SPLASH_MS = 1100;
/** Never let a slow web-font download hold back the first screen. */
const FONT_WAIT_MS = 600;

function useBoot() {
  const booted = sessionStore.use((s) => s.booted);
  const [status, setStatus] = useState(() => t('splash.starting'));
  useEffect(() => {
    if (booted) return;
    const started = performance.now();
    let cancelled = false;
    (async () => {
      setStatus(t('splash.loading'));
      // Re-validate installed manifests in the background; never block start-up on the network.
      void addonActions.refreshAll();
      await Promise.race([document.fonts?.ready.catch(() => undefined), new Promise((r) => setTimeout(r, FONT_WAIT_MS))]);
      const minimum = sessionStore.getState().onboardingComplete ? 0 : FIRST_LAUNCH_SPLASH_MS;
      const wait = Math.max(0, minimum - (performance.now() - started));
      if (wait) await new Promise((r) => setTimeout(r, wait));
      if (!cancelled) sessionActions.markBooted();
    })();
    return () => {
      cancelled = true;
    };
  }, [booted]);
  return { booted, status };
}

export function App() {
  const { booted, status } = useBoot();
  const { locale } = useT();
  const chosenLanguage = i18nStore.use((s) => s.chosen);
  const route = routerStore.use((s) => s.route);
  const wasBack = routerStore.use((s) => s.wasBack);
  const onboarded = sessionStore.use((s) => s.onboardingComplete && s.sourcesSetUp);
  const key = screenKey(route);

  useEffect(() => focusManager.install(), []);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  // Application lifecycle: release the player and its timers when the page/app goes away.
  useEffect(() => {
    const onHide = () => disposePlayback();
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, []);

  useEffect(() => {
    if (booted && (!onboarded || !chosenLanguage) && route.name !== 'onboarding') navigate(paths.onboarding(), { replace: true });
    if (booted && onboarded && chosenLanguage && route.name === 'onboarding') navigate(paths.home(), { replace: true });
  }, [booted, onboarded, chosenLanguage, route.name]);

  // Focus restoration: returning via Back restores the previously focused item.
  useEffect(() => {
    if (!booted) return;
    focusManager.restoreRoute(routerStore.getState().path, { preferSaved: wasBack });
  }, [key, booted]);

  // "First usable screen": the first frame after boot in which something can take remote input.
  useEffect(() => {
    if (!booted) return;
    let frames = 0;
    const check = () => {
      if (document.activeElement && document.activeElement !== document.body) {
        perfActions.markFirstUsable();
        prefetchScreens();
      } else if (++frames < 600) requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  }, [booted]);

  let content;
  if (!booted) content = <Splash status={status} />;
  else if (route.name === 'onboarding' || !onboarded || !chosenLanguage) content = <Onboarding />;
  else if (route.name === 'player') content = <PlayerScreen key={key} type={route.type} id={route.id} videoId={route.videoId} source={route.source} />;
  else
    content = (
      <div className="app">
        <TopNav />
        <div className="app__content" key={key}>
          <Suspense fallback={<div className="screen-loading" aria-busy="true" />}>{renderScreen(route)}</Suspense>
        </div>
      </div>
    );

  return (
    <>
      <TvStage>
        {content}
        <Toasts />
      </TvStage>
      {__DEV__ || booted ? <RemoteOverlay /> : null}
    </>
  );
}
