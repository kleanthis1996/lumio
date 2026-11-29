import type { ReactNode } from 'react';
import { Icon, type IconName } from '../icons';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export interface ButtonProps {
  children?: ReactNode;
  onClick?: () => void;
  variant?: ButtonVariant;
  icon?: IconName;
  iconOnly?: boolean;
  label?: string;
  size?: 'md' | 'lg';
  navId?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  pressed?: boolean;
  className?: string;
  type?: 'button' | 'submit';
}

export function Button({ children, onClick, variant = 'secondary', icon, iconOnly, label, size = 'md', navId, autoFocus, disabled, pressed, className, type = 'button' }: ButtonProps) {
  return (
    <button
      type={type}
      className={`btn btn--${variant} btn--${size} ${iconOnly ? 'btn--icon' : ''} ${className ?? ''}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={iconOnly ? label : undefined}
      aria-pressed={pressed}
      data-caption={iconOnly ? label : undefined}
      data-nav=""
      data-nav-id={navId}
      data-nav-autofocus={autoFocus ? '' : undefined}
    >
      {icon ? <Icon name={icon} /> : null}
      {!iconOnly && children ? <span className="btn__label">{children}</span> : null}
    </button>
  );
}

export function Chip({ children, selected, onClick, navId }: { children: ReactNode; selected?: boolean; onClick: () => void; navId?: string }) {
  return (
    <button type="button" className={`chip ${selected ? 'is-selected' : ''}`} aria-pressed={selected} onClick={onClick} data-nav="" data-nav-id={navId}>
      {selected ? <Icon name="check" size="1.1em" /> : null}
      <span>{children}</span>
    </button>
  );
}

export function Toggle({ checked, onChange, label, description, navId }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string; navId?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} className="setting-toggle" onClick={() => onChange(!checked)} data-nav="" data-nav-id={navId}>
      <span className="setting-toggle__text">
        <span className="setting-toggle__label">{label}</span>
        {description ? <span className="setting-toggle__desc">{description}</span> : null}
      </span>
      <span className={`switch ${checked ? 'is-on' : ''}`} aria-hidden="true">
        <span className="switch__thumb" />
      </span>
    </button>
  );
}
