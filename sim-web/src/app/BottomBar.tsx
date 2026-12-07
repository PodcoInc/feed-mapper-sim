import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

export interface BarAction {
  label: ReactNode;
  to?: string;
  onClick?: () => void;
  disabled?: boolean;
  loading?: boolean;
}

const PRIMARY = 'flex flex-[1.4] items-center justify-center rounded-xl bg-brand-600 py-3 text-base font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-gray-200 disabled:hover:bg-gray-200 disabled:text-gray-500 dark:disabled:bg-gray-800 dark:disabled:hover:bg-gray-800 dark:disabled:text-gray-400';
const SECONDARY =
  'flex flex-1 items-center justify-center rounded-xl border-[1.5px] border-brand-500 bg-white py-3 text-base font-semibold text-brand-600 hover:bg-brand-50 disabled:cursor-default disabled:border-gray-300 disabled:text-gray-400 dark:bg-gray-900 dark:text-brand-400 dark:hover:bg-brand-500/10';

function Action({ a, cls }: { a: BarAction; cls: string }) {
  const body = a.loading ? <span className="size-5 animate-spin rounded-full border-2 border-current border-t-transparent" /> : a.label;
  return a.to && !a.disabled ? (
    <Link to={a.to} onClick={a.onClick} className={cls}>
      {body}
    </Link>
  ) : (
    <button type="button" disabled={a.disabled || a.loading} onClick={a.onClick} className={`cursor-pointer ${cls}`}>
      {body}
    </button>
  );
}

/**
 * A page's bottom bar, the same everywhere: the page's main action solid on the right, a second one
 * outlined on its left; lines above them (`top`: what waits, what runs) and a note under them. Back
 * is never here: it is the ‹ at the top left.
 */
export function BottomBar({ primary, secondary, top, note, hidden }: { primary?: BarAction; secondary?: BarAction; top?: ReactNode; note?: ReactNode; hidden?: boolean }) {
  return (
    <div className={['fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white px-4 py-3 dark:border-gray-800 dark:bg-gray-900', hidden ? 'hidden' : 'app-bar'].join(' ')}>
      <div className="mx-auto max-w-xl">
        {top}
        {(primary || secondary) && (
          <div className="flex gap-2">
            {secondary && <Action a={secondary} cls={SECONDARY} />}
            {primary && <Action a={primary} cls={PRIMARY} />}
          </div>
        )}
        {note && <div className="mt-1.5 text-center text-xs text-gray-500 dark:text-gray-400">{note}</div>}
      </div>
    </div>
  );
}
