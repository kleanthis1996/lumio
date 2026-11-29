import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useBackHandler } from '../../hooks/useNav';
import { focusManager } from '../../navigation/focusManager';

/**
 * Accessible modal dialog with a focus trap (data-nav-scope), Back-to-close, and focus
 * restoration to the element that opened it.
 */
export function Modal({ title, onClose, children, wide, side, labelledBy }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; /** Slides in from the right edge (filters, options). */ side?: boolean; labelledBy?: string }) {
  const opener = useRef<HTMLElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);

  useBackHandler(() => {
    onClose();
    return true;
  });

  useEffect(() => {
    opener.current = document.activeElement as HTMLElement | null;
    const raf = requestAnimationFrame(() => {
      if (panel.current) focusManager.focusDefault(panel.current);
    });
    return () => {
      cancelAnimationFrame(raf);
      const el = opener.current;
      requestAnimationFrame(() => {
        if (el?.isConnected) focusManager.focus(el);
        else focusManager.ensureFocus();
      });
    };
  }, []);

  const headingId = labelledBy ?? `modal-${title.replace(/\W+/g, '-').toLowerCase()}`;
  // Rendered at the stage level so no screen layer (hero, trailer, rows) can sit above it.
  const host = (document.querySelector('.stage') as HTMLElement | null) ?? document.body;
  return createPortal(
    <div className={`modal-backdrop ${side ? 'modal-backdrop--side' : ''}`} data-nav-scope="" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={panel} className={`modal ${wide ? 'modal--wide' : ''} ${side ? 'modal--side' : ''}`} data-nav-scroll="y" role="dialog" aria-modal="true" aria-labelledby={headingId}>
        <h2 id={headingId} className="modal__title">
          {title}
        </h2>
        <div className="modal__body">{children}</div>
      </div>
    </div>,
    host,
  );
}
