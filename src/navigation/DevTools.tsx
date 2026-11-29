import { useEffect, useState, type ReactNode } from 'react';
import { Icon, type IconName } from '../components/icons';
import { preferencesStore, setPreference, TEXT_SCALE } from '../stores/preferences';
import { useT } from '../i18n';
import { experienceStore } from '../stores/experience';
import { uiStore } from '../stores/ui';
import { focusManager } from './focusManager';

/**
 * Development-only on-screen remote. Buttons never take focus (mousedown is prevented),
 * so they drive the focus manager exactly like a hardware D-pad would.
 */
export function RemoteOverlay() {
  const { t } = useT();
  const pref = preferencesStore.use((s) => s.appearance.showRemoteOverlay);
  const expert = experienceStore.use((s) => s.level === 'expert');
  // Developer tool: dev builds, or Expert mode with the toggle on.
  const enabled = pref && (__DEV__ || expert);
  const open = uiStore.use((s) => s.remoteOverlayOpen);
  const preview = preferencesStore.use((s) => s.appearance.tvPreview);
  const [last, setLast] = useState<string>('—');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => setLast(e.key === ' ' ? 'Space' : e.key);
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  if (!enabled) return null;

  const press = (key: string) => {
    setLast(`${key} (remote)`);
    // Dispatch a real keyboard event so player shortcuts and the focus manager both see it.
    const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    (document.activeElement ?? document.body).dispatchEvent(ev);
    if (key === 'Enter' && !ev.defaultPrevented) {
      const el = focusManager.current();
      if (el) el.click();
    }
  };

  const Key = ({ k, icon, label, className }: { k: string; icon?: IconName; label: string; className?: string }) => (
    <button type="button" tabIndex={-1} className={`remote__key ${className ?? ''}`} aria-label={label} title={label} onMouseDown={(e) => e.preventDefault()} onClick={() => press(k)}>
      {icon ? <Icon name={icon} size="1.25rem" /> : label}
    </button>
  );

  if (!open) {
    return (
      <button type="button" tabIndex={-1} className="remote remote--collapsed" onMouseDown={(e) => e.preventDefault()} onClick={() => uiStore.setState({ remoteOverlayOpen: true })} aria-label={t('remote.show')}>
        <Icon name="remote" />
      </button>
    );
  }

  return (
    <aside className="remote" aria-label={t('remote.title')}>
      <div className="remote__head">
        <span>{t('remote.title')}</span>
        <button type="button" tabIndex={-1} className="remote__close" onMouseDown={(e) => e.preventDefault()} onClick={() => uiStore.setState({ remoteOverlayOpen: false })} aria-label={t('remote.hide')}>
          <Icon name="close" size="1rem" />
        </button>
      </div>
      <div className="remote__pad">
        <span />
        <Key k="ArrowUp" icon="up" label={t('remote.up')} />
        <span />
        <Key k="ArrowLeft" icon="back" label={t('remote.left')} />
        <Key k="Enter" label="OK" className="remote__ok" />
        <Key k="ArrowRight" icon="forward" label={t('remote.right')} />
        <span />
        <Key k="ArrowDown" icon="chevronDown" label={t('remote.down')} />
        <span />
      </div>
      <div className="remote__row">
        <Key k="Escape" label={t('common.back')} />
        <Key k=" " label={t('remote.playPause')} />
      </div>
      <div className="remote__row remote__row--preview">
        {(['responsive', '1080p', '4k'] as const).map((p) => (
          <button key={p} type="button" tabIndex={-1} className={`remote__preview ${preview === p ? 'is-on' : ''}`} onMouseDown={(e) => e.preventDefault()} onClick={() => setPreference('appearance', { tvPreview: p })}>
            {p === 'responsive' ? t('settings.developer.fit') : p.toUpperCase()}
          </button>
        ))}
      </div>
      <div className="remote__last">{t('remote.lastKey', { key: last })}</div>
    </aside>
  );
}

const CANVAS = { '1080p': { w: 1920, h: 1080, font: 16 }, '4k': { w: 3840, h: 2160, font: 32 } } as const;

/**
 * TV stage: in "responsive" mode the UI fills the window and scales its rem base with the
 * viewport width; in 1080p/4K mode it renders on a fixed canvas scaled to fit the window.
 */
export function TvStage({ children }: { children: ReactNode }) {
  const preview = preferencesStore.use((s) => s.appearance.tvPreview);
  const reduceMotion = preferencesStore.use((s) => s.appearance.reduceMotion);
  const textScale = TEXT_SCALE[preferencesStore.use((s) => s.appearance.textSize)];
  const [win, setWin] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));

  useEffect(() => {
    const onResize = () => setWin({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    const html = document.documentElement;
    html.dataset.reduceMotion = String(reduceMotion);
    focusManager.smoothScroll = !reduceMotion;
    if (preview === 'responsive') {
      // 16px at 1920 wide; never below 10px (debug windows) or above 32px (4K).
      html.style.fontSize = `clamp(${10 * textScale}px, ${((100 / 120) * textScale).toFixed(4)}vw, ${32 * textScale}px)`;
    } else {
      html.style.fontSize = `${CANVAS[preview].font * textScale}px`;
    }
    html.dataset.tvPreview = preview;
    html.dataset.textSize = String(textScale);
  }, [preview, reduceMotion, textScale]);

  if (preview === 'responsive') return <div className="stage stage--responsive">{children}</div>;
  const c = CANVAS[preview];
  const scale = Math.min(win.w / c.w, win.h / c.h);
  return (
    <div className="stage-viewport">
      <div className="stage stage--fixed" style={{ width: c.w, height: c.h, transform: `translate(-50%, -50%) scale(${scale})` }}>
        {children}
        <div className="stage__label">
          {c.w} × {c.h} · {Math.round(scale * 100)}%
        </div>
      </div>
    </div>
  );
}
