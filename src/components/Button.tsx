import { Loader2 } from './win95/icons';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'lg';

/** Windows 95 push buttons: raised bevel, sunken while pressed; "primary" is the default button with the black frame. */
const VARIANT: Record<Variant, string> = {
  primary: 'is-primary',
  secondary: '',
  ghost: 'is-ghost',
  danger: 'is-danger',
};
const SIZE: Record<Size, string> = {
  sm: 'min-h-8 px-3 text-[13px] gap-1.5',
  md: 'min-h-11 sm:min-h-10 px-4 text-sm gap-2',
  lg: 'min-h-12 px-6 text-[15px] gap-2.5',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  icon?: ReactNode;
  loading?: boolean;
}

export function Button({ variant = 'secondary', size = 'md', icon, loading, className = '', children, disabled, type = 'button', ...rest }: ButtonProps) {
  return (
    <button type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={`w95-btn select-none ${VARIANT[variant]} ${SIZE[size]} ${className}`} {...rest}>
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
}
