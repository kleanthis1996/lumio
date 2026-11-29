import type { ReactElement } from './react';

export function jsx(type: unknown, props: unknown, key?: string): ReactElement;
export function jsxs(type: unknown, props: unknown, key?: string): ReactElement;
export const Fragment: unique symbol;

export namespace JSX {
  type Element = ReactElement;
  interface ElementChildrenAttribute {
    children: object;
  }
  interface IntrinsicAttributes {
    key?: string | number | null;
  }
  /* eslint-disable @typescript-eslint/no-explicit-any */
  type Handler = (event: any) => void;
  interface IntrinsicProps {
    [prop: string]: unknown;
    onClick?: Handler;
    onChange?: Handler;
    onKeyDown?: Handler;
    onMouseDown?: Handler;
    onMouseMove?: Handler;
    onSubmit?: Handler;
    onFocus?: Handler;
    onError?: Handler;
  }
  interface IntrinsicElements {
    [tag: string]: IntrinsicProps;
  }
}
