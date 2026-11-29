// Minimal React 19 declarations for OFFLINE type-checking only (see tsconfig.offline.json).
// Intrinsic element props are untyped here; real projects use @types/react.
export type ReactNode = ReactElement | string | number | bigint | boolean | null | undefined | Iterable<ReactNode>;
export interface ReactElement {
  type: unknown;
  props: unknown;
  key: string | null;
}
export type CSSProperties = Record<string, string | number | undefined>;
export type Dispatch<A> = (value: A) => void;
export type SetStateAction<S> = S | ((prev: S) => S);
export interface RefObject<T> {
  current: T;
}
export type EffectCallback = () => void | (() => void);
export type DependencyList = readonly unknown[];

export function useState<S>(initial: S | (() => S)): [S, Dispatch<SetStateAction<S>>];
export function useState<S = undefined>(): [S | undefined, Dispatch<SetStateAction<S | undefined>>];
export function useEffect(effect: EffectCallback, deps?: DependencyList): void;
export function useLayoutEffect(effect: EffectCallback, deps?: DependencyList): void;
export function useMemo<T>(factory: () => T, deps: DependencyList): T;
export function useCallback<T extends (...args: never[]) => unknown>(callback: T, deps: DependencyList): T;
export function useRef<T>(initial: T): RefObject<T>;
export type Ref<T> = RefObject<T | null> | ((instance: T | null) => void) | null;
export function useId(): string;
export function useSyncExternalStore<T>(subscribe: (onChange: () => void) => () => void, getSnapshot: () => T, getServerSnapshot?: () => T): T;
export function StrictMode(props: { children?: ReactNode }): ReactElement;
export function lazy<T>(factory: () => Promise<{ default: T }>): T;
export function Suspense(props: { fallback?: ReactNode; children?: ReactNode }): ReactElement;
export class Component<P = object, S = object> {
  constructor(props: P);
  readonly props: Readonly<P>;
  state: Readonly<S>;
  setState(state: Partial<S>): void;
  render(): ReactNode;
  componentDidCatch?(error: Error, info: unknown): void;
}
