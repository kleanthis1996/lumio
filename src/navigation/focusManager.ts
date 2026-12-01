import { findNext, type Direction, type NavMemory, type NavNode } from './spatial';
import { exitApp, remoteKey } from '../platform/platform';

/**
 * DOM side of TV navigation.
 *
 * Markup contract:
 *   data-nav                 element is focusable by the D-pad
 *   data-nav-id="…"          stable id (used for focus memory/restoration)
 *   data-nav-row="…"         ancestor groups items into a horizontal row
 *   data-nav-zone="…"        ancestor groups a region (nav, content, player)
 *   data-nav-scope           ancestor traps focus (modals, player); the last one wins
 *   data-nav-autofocus       preferred initial focus inside a scope/screen
 *   data-nav-scroll="x|y"    scroll container that keeps the focused element visible
 *   data-nav-top             focusing this scrolls its y-container to the top (heroes)
 */

const FOCUSABLE = '[data-nav]:not([disabled]):not([aria-disabled="true"])';

export type BackHandler = () => boolean;

class FocusManager {
  private memory: NavMemory = { rowLast: {}, zoneLast: {} };
  private routeMemory = new Map<string, string>();
  private backHandlers: BackHandler[] = [];
  private fallbackBack: () => boolean = () => {
    history.back();
    return true;
  };
  private autoId = 0;
  private restoreToken = 0;
  enabled = true;
  smoothScroll = true;
  /** Last directional input source, for the dev overlay. */
  lastInput: string | null = null;

  install(): () => void {
    const onKey = (e: KeyboardEvent) => this.onKeyDown(e);
    const onKeyUp = (e: KeyboardEvent) => this.onKeyUp(e);
    const onFocus = (e: FocusEvent) => this.onFocusIn(e);
    // Pointer remotes (LG Magic Remote, mouse): pointing at an item focuses it, like the D-pad.
    const onPointer = (e: MouseEvent) => {
      if (!this.enabled || (e.movementX === 0 && e.movementY === 0)) return;
      const el = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(FOCUSABLE);
      if (!el || el === document.activeElement || !this.activeScope().contains(el)) return;
      el.focus({ preventScroll: true });
    };
    window.addEventListener('mousemove', onPointer, { passive: true });
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    document.addEventListener('focusin', onFocus);
    // "No lost focus": when the focused element is removed (screen/step change), recover.
    let pending: ReturnType<typeof setTimeout> | undefined;
    const observer = new MutationObserver(() => {
      if (pending) return;
      pending = setTimeout(() => {
        pending = undefined;
        const active = document.activeElement;
        const lost = !active || active === document.body || !active.isConnected || !this.activeScope().contains(active);
        if (lost && !this.restoring) this.focusDefault();
      }, 60);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mousemove', onPointer);
      document.removeEventListener('focusin', onFocus);
      observer.disconnect();
      clearTimeout(pending);
    };
  }

  setFallbackBack(fn: () => boolean) {
    this.fallbackBack = fn;
  }

  /** Register a Back handler (modal close, player exit…). Most recent wins. Return false to pass through. */
  pushBackHandler(handler: BackHandler): () => void {
    this.backHandlers.push(handler);
    return () => {
      this.backHandlers = this.backHandlers.filter((h) => h !== handler);
    };
  }

  /** Returns false when there was nothing to go back to (root screen) — the TV host then exits. */
  back(): boolean {
    for (let i = this.backHandlers.length - 1; i >= 0; i--) {
      if (this.backHandlers[i]()) return true;
    }
    return this.fallbackBack();
  }

  /* ---------------------------------------------------------------- scope & nodes */

  activeScope(): HTMLElement {
    const scopes = document.querySelectorAll<HTMLElement>('[data-nav-scope]');
    return scopes.length ? scopes[scopes.length - 1] : document.body;
  }

  idOf(el: HTMLElement): string {
    if (!el.dataset.navId) el.dataset.navId = `auto-${++this.autoId}`;
    return el.dataset.navId;
  }

  private isVisible(el: HTMLElement) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none';
  }

  focusables(scope = this.activeScope()): HTMLElement[] {
    return [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => this.isVisible(el));
  }

  private nodeOf(el: HTMLElement): NavNode {
    const r = el.getBoundingClientRect();
    return {
      id: this.idOf(el),
      rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
      row: el.closest<HTMLElement>('[data-nav-row]')?.dataset.navRow,
      zone: el.closest<HTMLElement>('[data-nav-zone]')?.dataset.navZone,
    };
  }

  current(): HTMLElement | null {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return null;
    if (!el.matches(FOCUSABLE) && !el.matches('input, textarea, select')) return null;
    if (!this.activeScope().contains(el)) return null;
    return el;
  }

  /* ---------------------------------------------------------------- movement */

  move(dir: Direction): boolean {
    const scope = this.activeScope();
    const cur = this.current();
    if (!cur) return this.focusDefault(scope);
    const els = this.focusables(scope);
    const nodes = els.map((el) => this.nodeOf(el));
    const next = findNext(this.nodeOf(cur), nodes, dir, this.memory);
    let el = next ? els.find((e) => e.dataset.navId === next.id) : undefined;
    const vertical = dir === 'up' || dir === 'down';
    // A region marked data-nav-trap-y (e.g. a settings panel) is left vertically only towards the
    // top navigation bar — never sideways into a neighbouring column that happens to be lower.
    const trap = vertical ? cur.closest<HTMLElement>('[data-nav-trap-y]') : null;
    if (el && trap && !trap.contains(el) && !el.closest('[data-nav-zone="nav"]')) el = undefined;
    // Nothing more to focus that way, but content continues (text, previews): scroll to show it.
    if (vertical && (!el || (dir === 'up' && el.closest('[data-nav-zone="nav"]')))) {
      if (this.scrollFurther(cur, dir)) return true;
    }
    if (!el) return false;
    // Entering a zone that declares a preferred element (e.g. the top bar's current page).
    const toZone = el.closest<HTMLElement>('[data-nav-zone]');
    if (toZone && toZone !== cur.closest('[data-nav-zone]')) {
      const preferred = toZone.querySelector<HTMLElement>('[data-nav-preferred]');
      if (preferred && els.includes(preferred)) el = preferred;
    }
    this.focus(el);
    return true;
  }

  focus(el: HTMLElement) {
    el.focus({ preventScroll: true });
    this.ensureVisible(el);
  }

  focusById(id: string): boolean {
    const el = document.querySelector<HTMLElement>(`[data-nav-id="${CSS.escape(id)}"]`);
    if (!el || !this.isVisible(el) || !this.activeScope().contains(el)) return false;
    this.focus(el);
    return true;
  }

  focusDefault(scope = this.activeScope()): boolean {
    const preferred = scope.querySelector<HTMLElement>(`[data-nav-autofocus]${FOCUSABLE.slice('[data-nav]'.length)}`);
    const target = preferred && this.isVisible(preferred) ? preferred : (this.focusables(scope).find((el) => el.closest('[data-nav-zone="content"]')) ?? this.focusables(scope)[0]);
    if (!target) return false;
    this.focus(target);
    return true;
  }

  /** Ensure something sensible is focused (called after renders/route changes). */
  ensureFocus() {
    if (!this.current()) this.focusDefault();
  }

  /* ---------------------------------------------------------------- route focus restoration */

  /** The nav id that will be restored for a route (lets lazily rendered rows include it). */
  savedFocus(routeKey: string): string | undefined {
    return this.routeMemory.get(routeKey);
  }

  saveRoute(routeKey: string) {
    const cur = this.current();
    if (cur?.dataset.navId) this.routeMemory.set(routeKey, cur.dataset.navId);
  }

  /**
   * Restore focus for a route. Content may still be loading, so retry for a short while
   * before falling back to the screen's default focus.
   */
  restoreRoute(routeKey: string, { preferSaved = true } = {}) {
    const token = ++this.restoreToken;
    const saved = preferSaved ? this.routeMemory.get(routeKey) : undefined;
    const started = performance.now();
    this.restoring = true;
    const done = () => {
      if (token === this.restoreToken) this.restoring = false;
    };
    const attempt = () => {
      if (token !== this.restoreToken) return;
      const waited = performance.now() - started;
      if (saved && this.focusById(saved)) return done();
      if (saved && waited < 1500) return void requestAnimationFrame(attempt);
      // The user already moved somewhere inside the screen — respect it.
      const cur = this.current();
      if (cur && waited > 0 && cur.closest('[data-nav-zone="content"], [data-nav-scope]') && !cur.closest('[data-nav-zone="nav"]')) return done();
      // While the page still shows loading placeholders, only its chosen first item will do:
      // never settle on "Back" just because the titles are a moment late.
      const busy = !!document.querySelector('[data-nav-zone="content"] .skeleton, [data-nav-zone="content"] [aria-busy="true"]');
      if (this.focusPreferred(!busy && waited > 400)) return done();
      if (waited < (busy ? 8000 : 2500)) return void requestAnimationFrame(attempt);
      if (!this.current()) this.focusDefault();
      done();
    };
    requestAnimationFrame(attempt);
  }

  /** Focus the screen's autofocus element or first content element. False if none rendered yet. */
  private focusPreferred(allowFirstContent: boolean): boolean {
    const scope = this.activeScope();
    const candidates = this.focusables(scope).filter((el) => !el.closest('[data-nav-zone="nav"]'));
    const target = candidates.find((el) => el.hasAttribute('data-nav-autofocus')) ?? (allowFirstContent ? candidates[0] : undefined);
    if (target) {
      this.focus(target);
      return true;
    }
    return false;
  }

  /** True while a screen is waiting for its content to restore focus. */
  restoring = false;

  /* ---------------------------------------------------------------- events */

  private onFocusIn(e: FocusEvent) {
    const el = e.target as HTMLElement;
    if (!el?.matches?.(FOCUSABLE)) return;
    const node = this.nodeOf(el);
    if (node.row) this.memory.rowLast[node.row] = node.id;
    if (node.zone) this.memory.zoneLast[node.zone] = node.id;
  }

  /** Handles a remote/keyboard key. Exposed so the dev remote overlay can drive it. */
  handleKey(key: string, e?: KeyboardEvent): boolean {
    const target = document.activeElement as HTMLElement | null;
    const editable = !!target && (target.matches('input, textarea, select') || target.isContentEditable);
    const dirs: Record<string, Direction> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
    this.lastInput = key;

    if (key in dirs) {
      const dir = dirs[key];
      if (editable && target instanceof HTMLInputElement && (dir === 'left' || dir === 'right')) {
        const atStart = target.selectionStart === 0 && target.selectionEnd === 0;
        const atEnd = target.selectionStart === target.value.length;
        if ((dir === 'left' && !atStart) || (dir === 'right' && !atEnd)) return false;
      }
      this.move(dir);
      return true;
    }
    if (key === 'Escape' || key === 'GoBack' || key === 'BrowserBack' || (key === 'Backspace' && !editable)) {
      // Nothing left to go back to (Home root): on LG webOS the app closes itself.
      if (!this.back() && key === 'GoBack') exitApp();
      return true;
    }
    if (key === 'Enter') {
      const cur = this.current();
      if (!cur) {
        this.focusDefault();
        return true;
      }
      // Native buttons/links/inputs activate themselves; synthesise for others.
      if (!e || !cur.matches('button, a[href], input, select, textarea, summary')) {
        cur.click();
        return true;
      }
    }
    return false;
  }

  /**
   * Long press of OK on elements marked data-long-press (TV remotes repeat keydown while OK is
   * held; LG and Android TV both deliver Enter). For those elements the normal action runs on
   * release, so a short press never triggers the long-press action and vice versa.
   */
  static LONG_PRESS_MS = 650;
  private longPress: { el: HTMLElement; timer: ReturnType<typeof setTimeout>; fired: boolean } | null = null;

  private onKeyDown(e: KeyboardEvent) {
    if (!this.enabled || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Enter') {
      const cur = this.current();
      if (cur?.hasAttribute('data-long-press')) {
        e.preventDefault();
        if (!e.repeat && !this.longPress) {
          const state = { el: cur, fired: false, timer: setTimeout(() => {
            state.fired = true;
            cur.dispatchEvent(new CustomEvent('lumio-longpress', { bubbles: true }));
          }, FocusManager.LONG_PRESS_MS) };
          this.longPress = state;
        }
        return;
      }
    }
    if (this.handleKey(remoteKey(e), e)) e.preventDefault();
  }

  private onKeyUp(e: KeyboardEvent) {
    if (e.key !== 'Enter' || !this.longPress) return;
    const { el, timer, fired } = this.longPress;
    this.longPress = null;
    clearTimeout(timer);
    e.preventDefault();
    if (!fired && el.isConnected) el.click();
  }

  /* ---------------------------------------------------------------- scrolling */

  /** Scrolls the vertical container by part of a screen if it has more content that way. */
  private scrollFurther(from: HTMLElement, dir: 'up' | 'down'): boolean {
    const track = from.closest<HTMLElement>('[data-nav-scroll="y"]');
    if (!track) return false;
    const room = dir === 'down' ? track.scrollHeight - track.clientHeight - track.scrollTop : track.scrollTop;
    if (room < 4) return false;
    const step = Math.min(room, track.clientHeight * 0.5);
    track.scrollBy({ top: dir === 'down' ? step : -step, behavior: this.smoothScroll ? 'smooth' : 'auto' });
    return true;
  }

  ensureVisible(el: HTMLElement) {
    const behavior: ScrollBehavior = this.smoothScroll ? 'smooth' : 'auto';
    const xTrack = el.closest<HTMLElement>('[data-nav-scroll="x"]');
    if (xTrack) {
      const t = xTrack.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const pad = Math.min(t.width * 0.08, 96);
      if (r.left < t.left + pad) xTrack.scrollBy({ left: r.left - t.left - pad, behavior });
      else if (r.right > t.right - pad) xTrack.scrollBy({ left: r.right - t.right + pad, behavior });
    }
    const yTrack = el.closest<HTMLElement>('[data-nav-scroll="y"]');
    if (yTrack) {
      if (el.closest('[data-nav-top]')) {
        yTrack.scrollTo({ top: 0, behavior });
        return;
      }
      const anchor = el.closest<HTMLElement>('[data-nav-row-section]') ?? el;
      const t = yTrack.getBoundingClientRect();
      const r = anchor.getBoundingClientRect();
      const topPad = t.height * 0.12;
      const bottomPad = t.height * 0.08;
      if (r.top < t.top + topPad || r.bottom > t.bottom - bottomPad) {
        const delta = r.top - t.top - topPad;
        yTrack.scrollBy({ top: delta, behavior });
      }
    }
  }
}

export const focusManager = new FocusManager();
