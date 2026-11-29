import { createStore } from './createStore';

export interface Toast {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
}

interface UiState {
  toasts: Toast[];
  remoteOverlayOpen: boolean;
  navHidden: boolean;
}

export const uiStore = createStore<UiState>({ toasts: [], remoteOverlayOpen: true, navHidden: false });

let toastId = 0;

export function toast(message: string, tone: Toast['tone'] = 'info', ms = 3200) {
  const id = ++toastId;
  uiStore.setState((s) => ({ toasts: [...s.toasts.slice(-2), { id, message, tone }] }));
  setTimeout(() => uiStore.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), ms);
}
