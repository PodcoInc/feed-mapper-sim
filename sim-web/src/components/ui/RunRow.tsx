import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { STATUS } from '../../app/StatusChip';
import { CopyButton } from './CopyButton';
import { fullWhen, runName } from './rules';

/**
 * One run as one row (H4, docs/design/app/ui-rules), the same words and marks as the portal's run
 * lines (feed-mapper-portal src/admin/RunLines.tsx): its name (Run 12-07 12:08) and id, who ran it,
 * its state, what it found for its tails (a small bar and "N tails: ? 3 · ≈ 5", with a ↻ tag when a
 * newer run took over some and a ✓ one when some were settled from it), how long it took, and
 * "Open ›". `wide`: one line (the simulator's Runs tab, as the portal); `compact`: two lines on a
 * phone (the app's History), the whole card the link.
 */

/** What the run found for a tail, in three groups. */
export type Found = 'head' | 'unclear' | 'none';
export const FOUND: Record<Found, { mark: string; color: string; word: string; short: string }> = {
  head: { mark: '?', color: STATUS.to_confirm.color, word: 'found a head', short: 'found' },
  unclear: { mark: '≈', color: STATUS.cannot_tell.color, word: 'could not tell', short: 'cannot tell' },
  none: { mark: '✕', color: STATUS.no_head.color, word: 'no head', short: 'no head' },
};
/** A tail's group from the run's outcome for it (matched, inconclusive, no_match). */
export const foundOf = (outcome: string | null | undefined): Found => (outcome === 'matched' ? 'head' : outcome === 'inconclusive' ? 'unclear' : 'none');

export interface RunTally {
  /** Tails by what the run found. */
  found: Record<Found, number>;
  /** Tails a newer run took over (outdated or replaced). */
  newer: number;
  /** Tails settled from this run (confirmed or decided). */
  settled: number;
}

/** A small tag for what came after the run: a newer run (grey ring), or a person settling it (green ring). */
export function LaterTag({ kind, children, title }: { kind: 'newer' | 'settled'; children: ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className={[
        'inline-block min-w-0 shrink-0 truncate rounded-full border-[1.5px] bg-white px-2 text-[11px] font-semibold whitespace-nowrap dark:bg-gray-900',
        kind === 'newer' ? 'border-gray-400 text-gray-600 dark:border-gray-500 dark:text-gray-300' : 'border-success-500 text-success-700 dark:text-success-400',
      ].join(' ')}
    >
      {children}
    </span>
  );
}

/** "8 tails: ? 3 · ≈ 5" with its bar, and the ↻ / ✓ tags; `noResult`: how many tails it was to test. */
export function RunTails({ tally, noResult }: { tally: RunTally | null; noResult?: number }) {
  if (!tally) return <span className="text-gray-500 dark:text-gray-400">{noResult ? `${noResult} tail${noResult === 1 ? '' : 's'}, no result` : '—'}</span>;
  const { found: n, newer, settled } = tally;
  const parts = (Object.keys(n) as Found[]).filter((k) => n[k]);
  const total = n.head + n.unclear + n.none;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <span className="flex h-[7px] w-24 shrink-0 gap-0.5" aria-hidden>
        {parts.map((k) => (
          <span key={k} className="min-w-[3px] rounded-full" style={{ flex: `${n[k]} 0 0`, background: FOUND[k].color }} />
        ))}
      </span>
      <span className="shrink-0 whitespace-nowrap text-gray-700 dark:text-gray-200" title={parts.map((k) => `${n[k]} ${FOUND[k].word}`).join(', ')}>
        {total} tail{total === 1 ? '' : 's'}:{' '}
        {/* Each count with its word (a mark alone had to be learned). */}
        {parts.map((k, i) => (
          <span key={k}>
            {i > 0 && ' · '}
            {/* The mark in its state's colour; the words in the text colour (coloured words read as links). */}
            <span className="font-semibold" style={{ color: FOUND[k].color }}>
              {FOUND[k].mark}
            </span>{' '}
            {FOUND[k].short} {n[k]}
          </span>
        ))}
      </span>
      {newer > 0 && (
        <LaterTag kind="newer" title={newer === total ? `All ${total} tails have a newer run` : `${newer} of ${total} tails have a newer run`}>
          {newer === total ? (total === 1 ? '↻ Newer run' : '↻ all newer') : `↻ ${newer} newer`}
        </LaterTag>
      )}
      {settled > 0 && (
        <LaterTag kind="settled" title={`${settled} of ${total} tails were confirmed or decided later, from this run`}>
          ✓ {settled} settled
        </LaterTag>
      )}
    </span>
  );
}

export interface RunRowData {
  id: string;
  /** Its short id, as shown (e.g. the first 12 hex digits). */
  shortId: string;
  queued_at: string;
  /** Who ran it, in words; none to leave it out. */
  user?: string;
  /** Its state, as a chip or words (the page's own). */
  state?: ReactNode;
  tally: RunTally | null;
  /** How many tails it was to test, when it has no result. */
  tailCount?: number;
  /** Why it failed, in words (in place of the tails). */
  failure?: string | null;
  /** How long it took, in words. */
  took?: string;
  /** Its page. */
  to: string;
}

export function RunRow({
  run,
  layout,
  extra,
  expand,
  right,
  lead,
  below,
  className = '',
  extraPlacement = 'inline',
  defaultOpen = false,
  openLabel,
}: {
  run: RunRowData;
  layout: 'wide' | 'compact';
  /** After the tails' summary: e.g. the simulator's SIM score. */
  extra?: ReactNode;
  /** Wide: what opens under the row on a click (its tails). */
  expand?: ReactNode;
  /** Compact: at the top right, in place of the state (e.g. "1 waits for you ›"). */
  right?: ReactNode;
  /** Compact: before the name (e.g. a progress ring). */
  lead?: ReactNode;
  /** Compact: under the summary (e.g. "→ Settle 2 tails ›"). */
  below?: ReactNode;
  /** Compact: the card's own look (stripe, fill). */
  className?: string;
  /** Wide: `extra` inside the Tails cell (inline), or on a line of its own under the row, from the name's column to Open (below). */
  extraPlacement?: 'inline' | 'below';
  /** Wide: the expand open from the start (e.g. the run a link points at). */
  defaultOpen?: boolean;
  /** Wide: the run link's words ("Open as FX Ann ›"). */
  openLabel?: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const name = (
    <b className="text-gray-900 dark:text-white" title={fullWhen(run.queued_at)}>
      {runName(run)}
    </b>
  );
  const tails = run.failure ? <span className="block truncate text-error-700 dark:text-error-300">{run.failure}</span> : <RunTails tally={run.tally} noResult={run.tailCount} />;
  if (layout === 'compact')
    return (
      <Link
        to={run.to}
        className={['mb-2.5 block rounded-2xl border border-l-4 border-gray-200 p-3 shadow-sm hover:shadow-md dark:border-gray-700', className].join(' ')}
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          {lead}
          <div className="min-w-0">
            <div className="flex min-w-0 items-baseline gap-1">
              <span className="shrink-0 whitespace-nowrap">{name}</span>
              {run.user && (
                <span className="min-w-0 truncate text-gray-500 dark:text-gray-400" title={run.user}>
                  · {run.user}
                </span>
              )}
            </div>
            <div className="font-mono text-[11px] text-gray-500 dark:text-gray-400">{run.shortId}</div>
          </div>
          <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs font-semibold">
            {right ?? run.state}
            <span className="text-base leading-none font-normal text-gray-400">›</span>
          </span>
        </div>
        {below}
        {(run.tally || run.failure || extra) && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            {tails}
            {extra}
          </div>
        )}
      </Link>
    );
  return (
    <div className="border-b border-gray-100 last:border-0 dark:border-gray-800">
      <div
        role={expand ? 'button' : undefined}
        tabIndex={expand ? 0 : undefined}
        aria-expanded={expand ? open : undefined}
        onClick={expand ? () => setOpen((o) => !o) : undefined}
        onKeyDown={expand ? (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setOpen((o) => !o)) : undefined}
        className={['grid items-center gap-3 px-4 py-2.5 text-sm', expand ? 'cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800' : ''].join(' ')}
        // Narrow (a side panel): Submitted gives way first (9–13rem), Tails keeps at least 8rem.
        // The Open column wider when its words are the page's own ("Open as FX Ann ›"): one fixed
        // width, so the columns line up row under row (a longer label is cut, in full on hover).
        style={{ gridTemplateColumns: `1rem minmax(9rem,13rem) ${run.user ? '9rem ' : ''}6.5rem minmax(8rem,1fr) 4.5rem ${openLabel ? '9.5rem' : '4.5rem'}` }}
      >
        <span className="text-xs text-gray-500 dark:text-gray-400">{expand ? (open ? '▾' : '▸') : ''}</span>
        <span className="min-w-0">
          <span className="block truncate">{name}</span>
          <span className="flex items-center gap-1 font-mono text-[11px] text-gray-500 dark:text-gray-400" onClick={(e) => e.stopPropagation()}>
            {run.shortId}
            <CopyButton text={run.id} label="Copy run id" />
          </span>
        </span>
        {run.user && <span className="min-w-0 truncate text-gray-700 dark:text-gray-300">{run.user}</span>}
        <span className="min-w-0">{run.state}</span>
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          {tails}
          {extraPlacement === 'inline' && extra}
        </span>
        <span className="text-right whitespace-nowrap text-gray-500 dark:text-gray-400">{run.took ?? ''}</span>
        <Link
          to={run.to}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          title={typeof openLabel === 'string' ? openLabel : undefined}
          className="-my-2.5 -mr-4 flex min-w-0 items-center justify-end self-stretch py-2.5 pr-4 pl-2 text-sm font-semibold whitespace-nowrap text-brand-600 hover:bg-brand-50 hover:underline dark:text-brand-400 dark:hover:bg-brand-500/15"
        >
          <span className="min-w-0 truncate">{openLabel ?? 'Open ›'}</span>
        </Link>
        {/* Under the row, from the Tails column to Open: room for a wide extra (the simulator's scores). */}
        {extra && extraPlacement === 'below' && (
          <span className="-mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5" style={{ gridColumn: '2 / -1' }}>
            {extra}
          </span>
        )}
      </div>
      {expand && open && <div className="border-t border-gray-100 bg-gray-50 px-4 py-2 pl-11 dark:border-gray-800 dark:bg-gray-800">{expand}</div>}
    </div>
  );
}

/** The header of a list of wide rows, the same columns. */
export function RunRowsHeader({ user = true, openWide = false }: { user?: boolean; /** The rows give an openLabel: the wider Open column (9.5rem), as theirs. */ openWide?: boolean }) {
  return (
    <div
      className="grid items-center gap-3 border-b border-gray-100 px-4 py-2.5 text-xs font-medium text-gray-500 dark:border-gray-800 dark:text-gray-400"
      style={{ gridTemplateColumns: `1rem minmax(9rem,13rem) ${user ? '9rem ' : ''}6.5rem minmax(8rem,1fr) 4.5rem ${openWide ? '9.5rem' : '4.5rem'}` }}
    >
      <span />
      <span>Submitted</span>
      {user && <span>User</span>}
      <span>State</span>
      <span title="What the run found for its tails, as it found them">Tails</span>
      <span className="text-right" title="From being submitted to its end (queue included)">
        Took
      </span>
      <span className="sr-only">Open</span>
    </div>
  );
}
