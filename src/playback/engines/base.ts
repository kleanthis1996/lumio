import type { EngineState } from '../types';

export const INITIAL_ENGINE_STATE: EngineState = {
  status: 'idle',
  position: 0,
  duration: 0,
  buffered: 0,
  volume: 1,
  muted: false,
  simulated: false,
  audioTracks: [],
};

export class EngineEmitter {
  protected state: EngineState = { ...INITIAL_ENGINE_STATE };
  private listeners = new Set<(s: EngineState) => void>();

  getState() {
    return this.state;
  }

  subscribe(listener: (s: EngineState) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  protected emit(patch: Partial<EngineState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l(this.state));
  }
}
