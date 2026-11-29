import { useEffect, useRef } from 'react';
import { focusManager } from '../navigation/focusManager';

/** Register a Back handler while `active`. Return true from the handler to consume Back. */
export function useBackHandler(handler: () => boolean, active = true) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!active) return;
    return focusManager.pushBackHandler(() => ref.current());
  }, [active]);
}

/** Focus the default element of the active scope after mount (and when `deps` change). */
export function useInitialFocus(enabled = true, key?: unknown) {
  useEffect(() => {
    if (!enabled) return;
    const id = requestAnimationFrame(() => focusManager.ensureFocus());
    return () => cancelAnimationFrame(id);
  }, [enabled, key]);
}
