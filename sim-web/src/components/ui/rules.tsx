import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CopyButton } from './CopyButton';

/**
 * The shared UI rules (docs/design/app/ui-rules, rules 1–5), for the app's pages and the
 * simulator's. Kept the same as the portal's (feed-mapper-portal src/components/ui/rules.tsx): the
 * same words and formats in all three webs.
 */

const p2 = (n: number) => String(n).padStart(2, '0');
const parse = (iso: string | null | undefined): Date | null => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** A time in full, to the second: what a short one shows on hover (`title`). */
export function fullWhen(iso: string | null | undefined): string {
  const d = parse(iso);
  if (!d) return '';
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}

/** "12-07 12:08" this year, "2025-11-30 13:49" before: a time without seconds. */
export function dayTime(iso: string | null | undefined, now: Date = new Date()): string {
  const d = parse(iso);
  if (!d) return '—';
  const hm = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
  return d.getFullYear() === now.getFullYear() ? `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${hm}` : `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${hm}`;
}

/**
 * A time in a few characters (rule 3): within the hour "now" / "5 min ago" (`relative`, the
 * default); this year "12-07 12:08"; before "2025-11-30". A column of a table passes
 * `relative: false`, so one column never mixes "5 min ago" with dates. The full time goes in
 * `title` (fullWhen, or the When component).
 */
export function shortWhen(iso: string | null | undefined, { relative = true, now = new Date() }: { relative?: boolean; now?: Date } = {}): string {
  const d = parse(iso);
  if (!d) return '—';
  const s = Math.round((now.getTime() - d.getTime()) / 1000);
  if (relative && s >= 0 && s < 3600) return s < 60 ? 'now' : `${Math.floor(s / 60)} min ago`;
  if (d.getFullYear() === now.getFullYear()) return dayTime(iso, now);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

/** shortWhen with the full time on hover. */
export function When({ at, relative = true, className = '' }: { at: string | null | undefined; relative?: boolean; className?: string }) {
  return (
    <time dateTime={at ?? undefined} title={fullWhen(at)} className={className}>
      {shortWhen(at, { relative })}
    </time>
  );
}

/** A run's name (rule 2): "Run 12-07 12:08", from when it was queued; its id goes beside it (RunId). */
export function runName(run: { queued_at?: string | null } | null | undefined): string {
  return run?.queued_at ? `Run ${dayTime(run.queued_at)}` : 'Run';
}

/** A run's id, short (its first 12 hex digits), small and in mono, with copy. */
export function RunId({ id, className = '' }: { id: string; className?: string }) {
  const short = id.replace(/-/g, '').slice(0, 12);
  return (
    <span className={`inline-flex items-center gap-0.5 align-middle font-mono text-xs font-normal text-gray-500 dark:text-gray-400 ${className}`}>
      {short}
      <CopyButton text={id} label="Copy the run's id" className="!h-5 !w-5" />
    </span>
  );
}

/** The back link (rule 1): "‹ X" at the top left, blue and bold, X where it goes. */
export function BackLink({ to, label, className = '' }: { to: string; label: string; className?: string }) {
  return (
    <Link to={to} className={`text-sm font-semibold text-brand-600 hover:underline dark:text-brand-400 ${className}`}>
      ‹ {label}
    </Link>
  );
}

/** A head's mark: a square with a block. */
export const HeadMark = ({ className = 'h-3.5 w-3' }: { className?: string }) => (
  <svg viewBox="0 0 16 18" className={`shrink-0 ${className}`} aria-hidden>
    <rect x="1" y="1" width="14" height="16" rx="2" fill="none" stroke="#465fff" strokeWidth="1.8" />
    <rect x="5" y="4" width="6" height="5" rx="1" fill="#465fff" />
  </svg>
);

/** A tail's mark: a round socket. */
export const TailMark = ({ className = 'h-3.5 w-3' }: { className?: string }) => (
  <svg viewBox="0 0 16 18" className={`shrink-0 ${className}`} aria-hidden>
    <circle cx="8" cy="9" r="7" fill="none" stroke="#f79009" strokeWidth="1.8" />
    <rect x="5" y="6" width="2" height="5" fill="#f79009" />
    <rect x="9" y="6" width="2" height="5" fill="#f79009" />
  </svg>
);

/** A cable end's side (rule 4): its mark and HEAD / TAIL, head on blue, tail on orange. */
export function SideBadge({ side, className = '' }: { side: 'head' | 'tail' | string; className?: string }) {
  const head = side === 'head';
  return (
    <span
      className={[
        'inline-flex shrink-0 items-center gap-1 rounded-md py-px pr-1.5 pl-1 text-[10.5px] font-bold tracking-wide',
        head ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/20 dark:text-brand-300' : 'bg-warning-50 text-warning-700 dark:bg-warning-500/20 dark:text-warning-400',
        className,
      ].join(' ')}
    >
      {head ? <HeadMark /> : <TailMark />}
      {head ? 'HEAD' : 'TAIL'}
    </span>
  );
}

/**
 * A device's connection (rule 5): "● Online" / "● Offline" (red words when that is a problem);
 * its state only when it is not active ("Maintenance").
 */
export function ConnLabel({ online, state, problem = false, className = '' }: { online: boolean; state?: string | null; problem?: boolean; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs whitespace-nowrap ${className}`}>
      <span className={['size-1.5 shrink-0 rounded-full', online ? 'bg-success-500' : 'bg-gray-400'].join(' ')} aria-hidden />
      <span className={online ? 'text-gray-700 dark:text-gray-200' : problem ? 'font-medium text-error-600 dark:text-error-400' : 'text-gray-600 dark:text-gray-300'}>{online ? 'Online' : 'Offline'}</span>
      {state && state !== 'active' && <StateTag>{state === 'maintenance' ? 'Maintenance' : state}</StateTag>}
    </span>
  );
}

function StateTag({ children }: { children: ReactNode }) {
  return <span className="rounded-full bg-gray-100 px-2 py-px text-[11px] font-medium text-gray-700 dark:bg-gray-800 dark:text-gray-300">{children}</span>;
}

/**
 * A board's column title (rule 9): the column in small capitals, what it shows in plain words:
 * "HEADS · current now".
 */
export function ColTitle({ main, sub, subTitle, className = '', right }: { main: string; sub?: string; subTitle?: string; className?: string; right?: ReactNode }) {
  return (
    <div className={`text-[11px] font-semibold tracking-wide text-gray-500 dark:text-gray-400 ${right ? 'flex flex-wrap items-center gap-x-1 gap-y-1' : ''} ${className}`}>
      <span className="uppercase">{main}</span>
      {sub && (
        <span className="font-normal tracking-normal" title={subTitle}>
          {' · '}
          {sub}
        </span>
      )}
      {right && <span className="ml-auto">{right}</span>}
    </div>
  );
}

/**
 * "To settle" in one look (rule 10): a tinted brand row, "→ Settle 2 tails ›". The classes for the
 * row (a Link or, inside a link, a span), and its words.
 */
export const settleRowClass =
  'flex items-center gap-2 rounded-lg border border-brand-100 bg-brand-50 px-3 py-2 text-[13px] font-semibold text-brand-700 hover:bg-brand-100 dark:border-brand-500/35 dark:bg-brand-500/15 dark:text-brand-300 dark:hover:bg-brand-500/25';
export function SettleWords({ n }: { n: number }) {
  return (
    <>
      <span aria-hidden>→</span>
      <span className="min-w-0 flex-1">
        Settle {n} tail{n === 1 ? '' : 's'}
      </span>
      <span className="text-lg leading-none" aria-hidden>
        ›
      </span>
    </>
  );
}
