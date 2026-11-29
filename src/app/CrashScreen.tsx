import { Component, type ReactNode } from 'react';

/**
 * Last line of defence: if a screen crashes, show what happened and a way out instead of a
 * black screen. The message is shown as text (it helps to fix the problem from a TV photo).
 */
export class CrashBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error) {
    console.error('[LUMIO] crashed:', error);
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const el = document.documentElement.lang === 'el';
    return (
      <div className="crash" role="alert">
        <h1 className="crash__title">{el ? 'Κάτι πήγε στραβά' : 'Something went wrong'}</h1>
        <p className="crash__message">{el ? 'Το LUMIO πρέπει να ξεκινήσει ξανά.' : 'LUMIO needs to start again.'}</p>
        <button type="button" className="btn btn--primary btn--lg" autoFocus onClick={() => location.reload()}>
          <span className="btn__label">{el ? 'Επανεκκίνηση' : 'Restart'}</span>
        </button>
        <p className="crash__detail">{String(error.message).slice(0, 300)}</p>
      </div>
    );
  }
}
