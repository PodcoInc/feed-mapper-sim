import type { ReactNode } from 'react';
import { STATUS, StatusChip, type Status } from './StatusChip';

/**
 * Kept the same as the portal's StatusSummary (feed-mapper-portal src/components/ui/StatusSummary.tsx).
 *
 * What a site's tails stand at, said once: a big "N / M mapped", a bar with a segment per state as
 * wide as its count, and a chip per state.
 */
export type SummaryKey = Status | 'gone' | 'not_installed';

export const SUMMARY_ORDER: SummaryKey[] = [
  'matched',
  'to_confirm',
  'cannot_tell',
  'phases_unclear',
  'conflict',
  'not_connected',
  'no_head',
  'gone',
  'not_tested',
  'not_installed',
];

export const SUMMARY_LABEL: Record<SummaryKey, string> = {
  ...(Object.fromEntries(Object.entries(STATUS).map(([k, s]) => [k, s.label])) as Record<Status, string>),
  // A result that no longer stands (newer run, replaced, cleared, not right): the cable needs measuring again.
  gone: 'Needs a new run',
  not_installed: 'Not installed',
};

/** The rule under the summary, word for word in the app and the portal. */
export const MAPPED_RULE = "Mapped: tails with a decided result (matched, or confirmed not connected), of all the site's tails, everyone's.";

export const mappedOf = (c: Partial<Record<SummaryKey, number>>) => (c.matched ?? 0) + (c.not_connected ?? 0);

/** A bar segment's look: a status's colour; no longer counts a grey ring; not installed solid grey. */
function segment(k: SummaryKey): { className: string; color?: string } {
  if (k === 'gone') return { className: 'bg-white ring-[1.5px] ring-gray-400 ring-inset dark:bg-gray-900 dark:ring-gray-500' };
  if (k === 'not_installed') return { className: 'bg-gray-200 dark:bg-gray-700' };
  return { className: '', color: STATUS[k].color };
}

/** The chip of a state that is not a status (no longer counts, not installed). */
function OtherChip({ k, detail, className = '' }: { k: 'gone' | 'not_installed'; detail: ReactNode; className?: string }) {
  const look =
    k === 'gone'
      ? 'bg-white text-gray-600 ring-[1.5px] ring-gray-400 ring-inset dark:bg-gray-900 dark:text-gray-300 dark:ring-gray-500'
      : 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-200';
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${look} ${className}`}>
      {k === 'gone' ? <span className="w-3 text-center text-[11px] leading-none font-bold">↻</span> : <span className="size-2.5 rounded-full border-2 border-current" aria-hidden />}
      {SUMMARY_LABEL[k]}
      <span className="font-normal">· {detail}</span>
    </span>
  );
}

/** A row that needs a new run, as a chip (the summary's look): "↻ Needs a new run · found A17-H". */
export function NewRunChip({ detail, className = '' }: { detail: ReactNode; className?: string }) {
  // One run of text (not flex columns), so a narrow card wraps it as words.
  return (
    <span className={`inline-block rounded-full bg-white px-2.5 py-0.5 text-xs font-medium text-gray-600 ring-[1.5px] ring-gray-400 ring-inset dark:bg-gray-900 dark:text-gray-300 dark:ring-gray-500 ${className}`}>
      <b className="font-bold">↻</b> {SUMMARY_LABEL.gone}
      <span className="font-normal"> · {detail}</span>
    </span>
  );
}

export function SummaryChip({ k, n, className = '' }: { k: SummaryKey; n: number; className?: string }) {
  const detail = <b className={n ? 'font-bold' : 'font-normal'}>{n}</b>;
  return k === 'gone' || k === 'not_installed' ? <OtherChip k={k} detail={detail} className={className} /> : <StatusChip status={k} detail={detail} className={className} />;
}

export function StatusSummary({
  counts,
  size = 'md',
  shown,
  onShow,
  zeros = false,
  rule = false,
  right,
  noFilter = [],
  title,
}: {
  counts: Partial<Record<SummaryKey, number>>;
  /** sm: a home card; md: a page. */
  size?: 'sm' | 'md';
  /** The state the page shows only (its chip ringed). */
  shown?: SummaryKey | null;
  /** Chips as filters: a tap shows only that state; again, all. Without it the chips are words only. */
  onShow?: (k: SummaryKey | null) => void;
  /** Chips of states with none too (a page that keeps them in place). */
  zeros?: boolean;
  /** The rule line under it. */
  rule?: boolean;
  /** At the right of the big number (e.g. a link). */
  right?: ReactNode;
  /** States the view cannot show alone: their chips are words only, not buttons. */
  noFilter?: SummaryKey[];
  /** In place of the big "N / M mapped" (e.g. a run's own: "2 tails · what this run found"). */
  title?: ReactNode;
}) {
  const n = (k: SummaryKey) => counts[k] ?? 0;
  const total = SUMMARY_ORDER.reduce((a, k) => a + n(k), 0);
  const parts = SUMMARY_ORDER.filter((k) => n(k));
  const chips = SUMMARY_ORDER.filter((k) => n(k) || zeros);
  const chipCls = size === 'sm' ? '!px-2 text-[11px]' : '';
  return (
    <div>
      <div className="flex items-baseline gap-1.5">
        {title ?? (
          <>
            <b className={[size === 'sm' ? 'text-xl' : 'text-2xl', 'font-bold tracking-tight text-gray-900 dark:text-white'].join(' ')}>
              {mappedOf(counts)} / {total}
            </b>
            <span className="text-sm text-gray-600 dark:text-gray-300">mapped</span>
          </>
        )}
        {right && <span className="ml-auto self-center">{right}</span>}
      </div>
      {total > 0 && (
        <div className="mt-1.5 flex h-2 gap-0.5" aria-hidden>
          {parts.map((k) => {
            const s = segment(k);
            return <i key={k} className={`block min-w-1 rounded-full ${s.className}`} style={{ flexGrow: n(k), flexBasis: 0, ...(s.color ? { background: s.color } : {}) }} />;
          })}
        </div>
      )}
      {chips.length > 0 && (
        <div className={[size === 'sm' ? 'mt-2 gap-1' : 'mt-2.5 gap-1.5', 'flex flex-wrap'].join(' ')}>
          {chips.map((k) => {
            const chip = <SummaryChip k={k} n={n(k)} className={chipCls} />;
            if (!onShow || noFilter.includes(k)) return <span key={k} className="inline-flex">{chip}</span>;
            const on = shown === k;
            return (
              <button
                key={k}
                type="button"
                disabled={!n(k)}
                aria-pressed={on}
                onClick={() => onShow(on ? null : k)}
                className={['inline-flex rounded-full', n(k) ? 'cursor-pointer hover:brightness-95' : 'cursor-default', on ? 'ring-2 ring-brand-500 ring-offset-1 dark:ring-offset-gray-900' : ''].join(' ')}
              >
                {chip}
              </button>
            );
          })}
        </div>
      )}
      {rule && <p className="mt-2 text-[11px] text-gray-500 dark:text-gray-400">{MAPPED_RULE}</p>}
    </div>
  );
}
