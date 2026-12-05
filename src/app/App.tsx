import { lazy, Suspense, useEffect, useState } from 'react';
import { startCastReceiver } from '../stores/cast';
import { PageLoader, Toasts } from '../components/feedback/Feedback';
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
import { chooseIntro, StartupIntro, type IntroMode } from '../brand/StartupIntro';
import { preferencesStore } from '../stores/preferences';
import { ProfilesScreen } from '../features/profiles/ProfilesScreen';
import { AdminScreen } from '../features/admin/AdminScreen';
import { onNativeAppEvent } from '../integrations/native/appEvents';
import { endAdminSession } from '../launcher/adminPin';
import { needsSync, syncDefaultServices } from '../services/serviceManager';
import { addonStore } from '../stores/addons';
import { resourceCache } from '../services/resource';
import { setStremioSessionHook } from '../integrations/stremio/account/account';
import { cloudEnabled, cloudSignInWithStremio, cloudStore, startCloudSync } from '../stores/cloud';

// LUMIO cloud (profiles and sync): a Stremio sign-in also signs the device in, when it is set up.
if (cloudEnabled()) setStremioSessionHook(cloudSignInWithStremio);

/*
 * Code splitting: screens that are not needed to reach and play content load on first use
 * (from the app's own files, so it takes milliseconds). On mid/high-tier devices they are also
 * fetched in idle time after start-up, so opening them is instant; low-tier devices skip that.
 */
const loadSettings = () => import('../features/settings/SettingsScreen');
const loadAddons = () => import('../features/addons/AddonsScreen');
const loadDiagnostics = () => import('../features/diagnostics/DiagnosticsScreen');
const SettingsScreen = lazy(() => loadSettings().then((m) => ({ default: m.SettingsScreen })));
const AddonsScreen = lazy(() => loadAddons().then((m) => ({ default: m.AddonsScreen })));
const DiagnosticsScreen = lazy(() => loadDiagnostics().then((m) => ({ default: m.DiagnosticsScreen })));

/** "Who's watching?" is shown once each time the app opens; this remembers it was, for this run. */
let askedWhoIsWatching = false;

const onboardedForCloud = () => sessionStore.getState().onboardingComplete && sessionStore.getState().sourcesSetUp;

function prefetchScreens() {
  if (!perfStore.getState().budget.prefetchScreens) return;
  const idle = (fn: () => void) => ('requestIdleCallback' in window ? window.requestIdleCallback(fn, { timeout: 5000 }) : setTimeout(fn, 2000));
  idle(() => [loadSettings, loadAddons, loadDiagnostics].forEach((f) => void f().catch(() => undefined)));
}

/** Identity of the mounted screen. Query/section changes inside a screen do not remount it. */
function screenKey(route: Route): string {
  switch (route.name) {
    case 'details':
      return `details:${route.type}:${route.id}`;
    case 'player':
      return `player:${route.id}:${route.videoId}:${route.source ?? ''}:${route.fresh ? 'fresh' : ''}:${route.at ?? ''}`;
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
    case 'admin':
      return <AdminScreen />;
    default:
      return <HomeScreen />;
  }
}

/** Never let a slow web-font download hold back the first screen. */
const FONT_WAIT_MS = 600;

function useBoot() {
  const booted = sessionStore.use((s) => s.booted);
  const [status, setStatus] = useState(() => t('splash.starting'));
  useEffect(() => {
    if (booted) return;
    let cancelled = false;
    (async () => {
      setStatus(t('splash.loading'));
      // Re-validate installed manifests in the background; never block start-up on the network.
      void addonActions.refreshAll();
      await Promise.race([document.fonts?.ready.catch(() => undefined), new Promise((r) => setTimeout(r, FONT_WAIT_MS))]);
      if (!cancelled) sessionActions.markBooted();
    })();
    return () => {
      cancelled = true;
    };
  }, [booted]);
  return { booted, status };
}

/**
 * Which intro to play, decided once per app start:
 *  - very first launch: the full intro (≈3.6 s);
 *  - later launches: the user's setting (short ≈1.2 s by default, full, or off);
 *  - reduced motion: none.
 * The intro overlays the app while it loads; any key skips it.
 */
function initialIntro(): IntroMode | null {
  const a = preferencesStore.getState().appearance;
  return chooseIntro({ reduceMotion: a.reduceMotion, firstLaunch: !sessionStore.getState().onboardingComplete, setting: a.startupAnimation });
}

export function App() {
  const { booted, status } = useBoot();
  const [intro, setIntro] = useState<IntroMode | null>(initialIntro);
  const [introSound] = useState(() => preferencesStore.getState().appearance.startupSound);
  const lite = perfStore.use((s) => s.tier === 'low');
  // Whatever happens inside the intro, the app is never held behind it for long.
  useEffect(() => {
    if (!intro) return;
    const id = setTimeout(() => setIntro(null), 15_000);
    return () => clearTimeout(id);
  }, [intro]);
  const { locale } = useT();
  const chosenLanguage = i18nStore.use((s) => s.chosen);
  const route = routerStore.use((s) => s.route);
  const wasBack = routerStore.use((s) => s.wasBack);
  const onboarded = sessionStore.use((s) => s.onboardingComplete && s.sourcesSetUp);
  const key = screenKey(route);

  useEffect(() => focusManager.install(), []);
  // LUMIO account: keep the profile in sync, and ask "Who's watching?" when none is chosen here.
  const cloudSignedIn = cloudStore.use((s) => !!s.session);
  const cloudProfile = cloudStore.use((s) => s.profile);
  useEffect(() => (booted && cloudSignedIn ? startCloudSync() : undefined), [booted, cloudSignedIn]);
  // "Play on TV": TVs signed in to the LUMIO account listen for the account's phones and tablets.
  useEffect(() => (booted && cloudSignedIn ? startCastReceiver() : undefined), [booted, cloudSignedIn]);
  useEffect(() => {
    if (!booted || !onboardedForCloud() || !cloudSignedIn || route.name === 'player' || route.name === 'onboarding') return;
    if (route.name === 'profiles') {
      askedWhoIsWatching = true;
      return;
    }
    // Every time LUMIO opens (after the intro), and whenever no profile is chosen here.
    if (!askedWhoIsWatching || !cloudProfile) {
      askedWhoIsWatching = true;
      navigate(paths.profiles(), { replace: true });
    }
  }, [booted, cloudSignedIn, cloudProfile, route.name]);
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

  // LUMIO's mandatory services (src/config/LUMIO_DEFAULT_SERVICES.json): on every start, for
  // anyone set up with their own account, until they are in place and the package is current.
  useEffect(() => {
    if (!booted || !onboarded) return;
    if (!addonStore.getState().installed.some((a) => a.origin !== 'demo') || !needsSync()) return;
    const before = addonStore.getState().installed.length;
    void syncDefaultServices().then(() => {
      if (addonStore.getState().installed.length !== before) resourceCache.invalidate();
    });
  }, [booted, onboarded]);

  // Launcher Mode: HOME pressed while LUMIO is the home screen → LUMIO's own Home page.
  useEffect(
    () =>
      onNativeAppEvent('home', () => {
        endAdminSession();
        if (routerStore.getState().route.name !== 'home') navigate(paths.home());
      }),
    [],
  );

  // Focus restoration: returning via Back restores the previously focused item.
  useEffect(() => {
    if (!booted) return;
    // A page opened from the top menu: the remote stays on that menu button.
    const fromMenu = !wasBack && !!document.activeElement?.closest('[data-nav-zone="nav"]');
    if (fromMenu) return;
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
  else if (route.name === 'profiles') content = <ProfilesScreen />;
  else if (route.name === 'player') content = <PlayerScreen key={key} type={route.type} id={route.id} videoId={route.videoId} source={route.source} fresh={route.fresh} at={route.at} />;
  else
    content = (
      <div className="app">
        <TopNav />
        <div className="app__content" key={key}>
          <Suspense fallback={<PageLoader />}>{renderScreen(route)}</Suspense>
        </div>
      </div>
    );

  return (
    <>
      <TvStage>
        {content}
        {intro ? <StartupIntro mode={intro} sound={introSound} lite={lite} onDone={() => setIntro(null)} /> : null}
        <Toasts />
      </TvStage>
      {__DEV__ || booted ? <RemoteOverlay /> : null}
    </>
  );
}
