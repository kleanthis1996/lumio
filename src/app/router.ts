import { focusManager } from '../navigation/focusManager';
import { createStore } from '../stores/createStore';

/**
 * Hash-based router: works from file://, static hosting, and inside an Android WebView
 * without server rewrites. Keeps its own stack so Back is predictable on TV.
 */

export type Route =
  | { name: 'home' }
  | { name: 'onboarding' }
  | { name: 'discover'; type?: string; genre?: string; mood?: string }
  | { name: 'diagnostics' }
  | { name: 'movies' }
  | { name: 'series' }
  | { name: 'search'; q?: string }
  | { name: 'details'; type: string; id: string }
  | { name: 'library'; tab?: string }
  | { name: 'addons' }
  | { name: 'settings'; section?: string }
  | { name: 'profiles' }
  | { name: 'admin' }
  | { name: 'player'; type: string; id: string; videoId: string; source?: string; fresh?: boolean; at?: number };

export function parsePath(path: string): Route {
  const [pathname, query = ''] = path.split('?');
  const parts = pathname.split('/').filter(Boolean).map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });
  const q = new URLSearchParams(query);
  switch (parts[0]) {
    case undefined:
    case 'home':
      return { name: 'home' };
    case 'onboarding':
      return { name: 'onboarding' };
    case 'discover':
      return { name: 'discover', type: parts[1], genre: q.get('genre') ?? undefined, mood: q.get('mood') ?? undefined };
    case 'diagnostics':
      return { name: 'diagnostics' };
    case 'profiles':
      return { name: 'profiles' };
    case 'movies':
      return { name: 'movies' };
    case 'series':
      return { name: 'series' };
    case 'search':
      return { name: 'search', q: q.get('q') ?? undefined };
    case 'details':
      return parts[1] && parts[2] ? { name: 'details', type: parts[1], id: parts[2] } : { name: 'home' };
    case 'library':
      return { name: 'library', tab: parts[1] };
    case 'addons':
      return { name: 'addons' };
    case 'settings':
      return { name: 'settings', section: parts[1] };
    case 'admin':
      return { name: 'admin' };
    case 'play':
      return parts[1] && parts[2] ? { name: 'player', type: parts[1], id: parts[2], videoId: parts[3] ?? parts[2], source: q.get('source') ?? undefined, ...(q.get('fresh') === '1' ? { fresh: true } : {}), ...atParam(q.get('at')) } : { name: 'home' };
    default:
      return { name: 'home' };
  }
}

const enc = encodeURIComponent;

/** `?at=<seconds>`: start here (sent from a phone: "Play on TV" continues where the phone was). */
function atParam(v: string | null): { at?: number } {
  const n = v === null ? NaN : Number(v);
  return Number.isFinite(n) && n >= 0 && n < 24 * 3600 ? { at: Math.floor(n) } : {};
}

export const paths = {
  home: () => '/',
  onboarding: () => '/onboarding',
  discover: (type?: string, genre?: string, mood?: string) => {
    const query = [genre ? `genre=${enc(genre)}` : '', mood ? `mood=${enc(mood)}` : ''].filter(Boolean).join('&');
    return `${type ? `/discover/${enc(type)}` : '/discover'}${query ? `?${query}` : ''}`;
  },
  diagnostics: () => '/diagnostics',
  profiles: () => '/profiles',
  /** Launcher Mode administration (reached from Settings → About, then the owner's PIN). */
  admin: () => '/admin',
  movies: () => '/movies',
  series: () => '/series',
  search: (q?: string) => (q ? `/search?q=${enc(q)}` : '/search'),
  details: (type: string, id: string) => `/details/${enc(type)}/${enc(id)}`,
  library: (tab?: string) => (tab ? `/library/${enc(tab)}` : '/library'),
  addons: () => '/addons',
  settings: (section?: string) => (section ? `/settings/${enc(section)}` : '/settings'),
  player: (type: string, id: string, videoId?: string, source?: string) =>
    `/play/${enc(type)}/${enc(id)}${videoId && videoId !== id ? `/${enc(videoId)}` : ''}${source ? `?source=${enc(source)}` : ''}`,
  /** Play from a given position (seconds), as asked by a phone. */
  playerAt: (type: string, id: string, videoId: string | undefined, at: number) => `/play/${enc(type)}/${enc(id)}${videoId && videoId !== id ? `/${enc(videoId)}` : ''}?at=${Math.max(0, Math.floor(at))}`,
  /** "Start from beginning": position 0, and every remembered source choice for this title forgotten. */
  playerFresh: (type: string, id: string, videoId?: string) => `/play/${enc(type)}/${enc(id)}${videoId && videoId !== id ? `/${enc(videoId)}` : ''}?fresh=1`,
};

interface RouterState {
  path: string;
  route: Route;
  /** True when the current entry was reached via Back. */
  wasBack: boolean;
}

function currentHashPath() {
  const h = typeof location !== 'undefined' ? location.hash.replace(/^#/, '') : '';
  return h || '/';
}

const initialPath = currentHashPath();
export const routerStore = createStore<RouterState>({ path: initialPath, route: parsePath(initialPath), wasBack: false });

const stack: string[] = [initialPath];

function apply(path: string, wasBack: boolean) {
  const prev = routerStore.getState().path;
  if (prev !== path) focusManager.saveRoute(prev);
  routerStore.setState({ path, route: parsePath(path), wasBack });
}

export function navigate(path: string, { replace = false } = {}) {
  if (path === routerStore.getState().path) return;
  if (replace) {
    stack[stack.length - 1] = path;
    history.replaceState(null, '', `#${path}`);
  } else {
    stack.push(path);
    history.pushState(null, '', `#${path}`);
  }
  apply(path, false);
}

/** Returns false only on the Home root, where Back has nowhere to go. */
export function goBack(): boolean {
  if (stack.length > 1) {
    history.back();
    return true;
  }
  const { route } = routerStore.getState();
  if (route.name === 'home') return false;
  navigate(paths.home(), { replace: true });
  return true;
}

export function canGoBack() {
  return stack.length > 1;
}

export function installRouter() {
  const onPop = () => {
    const path = currentHashPath();
    const wasBack = stack.length > 1 && stack[stack.length - 2] === path;
    if (wasBack) stack.pop();
    else stack.push(path);
    apply(path, wasBack);
  };
  window.addEventListener('popstate', onPop);
  focusManager.setFallbackBack(goBack);
  // Android TV host: the Activity intercepts the remote's Back key and asks the page first;
  // `false` means "at the root", so the host lets Android close the app.
  const w = window as unknown as { __lumioHandleBack?: () => boolean };
  w.__lumioHandleBack = () => focusManager.back();
  return () => {
    window.removeEventListener('popstate', onPop);
    delete w.__lumioHandleBack;
  };
}
