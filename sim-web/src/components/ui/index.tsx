import type { ButtonHTMLAttributes, ReactNode } from 'react';

// The portal's buttons, badges and cards (feed-mapper-portal/src/components/ui), kept small.

/**
 * Buttons (rule 6, docs/design/app/ui-rules): `primary` solid blue (one main action a page);
 * `outline` blue outline (a second action; `soft` is the same); `neutral` white with a grey ring
 * (an ordinary action; `secondary` is the same); `destructive` red outline (delete, retire, reject);
 * `danger` solid red only inside a confirm dialog; `ghost` plain. No solid orange (`warning` is kept
 * only so old callers still build: do not use it).
 */
type Variant = 'primary' | 'outline' | 'soft' | 'neutral' | 'secondary' | 'destructive' | 'danger' | 'warning' | 'ghost';

export const secondaryButtonClass =
  'bg-white text-gray-700 ring-1 ring-inset ring-gray-300 enabled:hover:bg-gray-50 disabled:text-gray-400 dark:bg-white/[0.07] dark:text-gray-100 dark:ring-gray-500 dark:enabled:hover:bg-white/[0.13] dark:enabled:hover:ring-gray-400 dark:disabled:bg-transparent dark:disabled:text-gray-500 dark:disabled:ring-gray-700';

export const softButtonClass =
  'bg-transparent text-brand-600 ring-1 ring-inset ring-brand-500/70 enabled:hover:bg-brand-50 dark:text-brand-300 dark:ring-brand-400/70 dark:enabled:hover:bg-brand-500/15 disabled:text-gray-500 disabled:ring-gray-300 dark:disabled:text-gray-400 dark:disabled:ring-gray-700';

export const destructiveButtonClass =
  'bg-white text-error-600 ring-[1.5px] ring-inset ring-error-500 enabled:hover:bg-error-50 disabled:text-gray-400 disabled:ring-gray-300 dark:bg-transparent dark:text-error-300 dark:ring-error-400 dark:enabled:hover:bg-error-500/15 dark:disabled:text-gray-500 dark:disabled:ring-gray-700';

const variantClasses: Record<Variant, string> = {
  outline: softButtonClass,
  neutral: secondaryButtonClass,
  destructive: destructiveButtonClass,
  primary: 'bg-brand-500 text-white enabled:hover:bg-brand-600 enabled:active:bg-brand-700 disabled:bg-gray-200 disabled:text-gray-500 dark:disabled:bg-gray-800 dark:disabled:text-gray-400',
  soft: softButtonClass,
  secondary: secondaryButtonClass,
  warning: 'bg-warning-500 text-white enabled:hover:bg-warning-600 disabled:bg-gray-200 disabled:text-gray-500 dark:disabled:bg-gray-800 dark:disabled:text-gray-400',
  danger: 'bg-error-500 text-white enabled:hover:bg-error-600 disabled:bg-gray-200 disabled:text-gray-500 dark:disabled:bg-gray-800 dark:disabled:text-gray-400',
  ghost:
    'bg-transparent text-gray-600 enabled:hover:bg-gray-100 disabled:text-gray-400 dark:text-gray-300 dark:enabled:hover:bg-gray-800',
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: 'xs' | 'sm' | 'md';
  loading?: boolean;
}

export function Button({ variant = 'primary', size = 'md', loading, disabled, className = '', children, ...rest }: ButtonProps) {
  const sizes = { xs: 'px-2 py-0.5 text-xs', sm: 'px-3 py-1.5 text-sm', md: 'px-4 py-2 text-sm' };
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      className={[
        'inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-colors focus:ring-3 focus:ring-brand-500/20 focus:outline-none disabled:cursor-not-allowed',
        variantClasses[variant],
        sizes[size],
        className,
      ].join(' ')}
    >
      {loading && <Spinner className="h-3.5 w-3.5" />}
      {children}
    </button>
  );
}

export type Tone = 'gray' | 'brand' | 'success' | 'error' | 'warning' | 'violet';

export const toneClasses: Record<Tone, string> = {
  gray: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
  brand: 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300',
  success: 'bg-success-50 text-success-700 dark:bg-success-500/15 dark:text-success-400',
  error: 'bg-error-50 text-error-700 dark:bg-error-500/15 dark:text-error-300',
  warning: 'bg-warning-50 text-warning-700 dark:bg-warning-500/15 dark:text-warning-400',
  violet: 'bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300',
};

export function Badge({ tone = 'gray', children, title, className = '' }: { tone?: Tone; children: ReactNode; title?: string; className?: string }) {
  return (
    <span
      title={title}
      className={['inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap', toneClasses[tone], className].join(' ')}
    >
      {children}
    </span>
  );
}

export function Card({ header, children, className = '' }: { header?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={['rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-gray-800 dark:bg-gray-900', className].join(' ')}>
      {header && <div className="border-b border-gray-100 px-5 py-3 dark:border-gray-800">{header}</div>}
      <div className="p-5">{children}</div>
    </div>
  );
}

export function Spinner({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg className={`animate-spin ${className}`} xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" aria-hidden="true">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
    </svg>
  );
}

export function ErrorBanner({ children, onClose }: { children: ReactNode; onClose?: () => void }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-error-200 bg-error-50 px-4 py-2.5 text-sm text-error-700 dark:border-error-500/30 dark:bg-error-500/10 dark:text-error-300">
      <span className="flex-1">{children}</span>
      {onClose && (
        <button type="button" onClick={onClose} className="cursor-pointer opacity-70 hover:opacity-100" aria-label="Dismiss">
          ✕
        </button>
      )}
    </div>
  );
}

/** A text, number or select input. */
export const inputClass =
  'rounded-lg border border-gray-300 bg-white px-2.5 py-1 text-sm dark:border-gray-500 dark:bg-gray-900 dark:text-gray-200';

/** An on/off switch. */
export function Toggle({ on, onChange, disabled, label }: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={[
        'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:bg-gray-200 disabled:text-gray-500 dark:disabled:bg-gray-800 dark:disabled:text-gray-400',
        // Off limits: grey with an edge, whichever way it is set (the knob says which).
        disabled ? 'bg-gray-200 ring-1 ring-gray-300 ring-inset dark:bg-gray-800 dark:ring-gray-600' : on ? 'bg-success-500' : 'bg-gray-300 dark:bg-gray-600',
      ].join(' ')}
    >
      <span className={['inline-block h-4 w-4 rounded-full bg-white shadow transition-transform', on ? 'translate-x-4.5' : 'translate-x-0.5'].join(' ')} />
    </button>
  );
}

export * from './rules';
export * from './RunRow';
export * from './ScrollList';
