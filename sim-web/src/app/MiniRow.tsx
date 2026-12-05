import { useState, type ReactNode } from 'react';
import type { EndResult, ResultRow } from '../api/app';
import { chColor } from './channels';
import { GoneChip, goneKey, type LineKey } from './lineStates';
import { EndBox, Wires, type WireLabel, type WireLine } from './Wires';
import { shortReason } from './explain';
import { STATUS, StatusChip, statusOfEnd, statusOfOutcome, type Status } from './StatusChip';

const NO_READING: Record<string, string> = {
  no_current: 'no current',
  clipped: "above the CT's range",
  capture_missing: 'recording missing',
};
/** At most this many candidate heads are drawn; the rest say "+n". */
const MAX_FORK = 3;

/**
 * One tail in a list, drawn small: head box ─ strands ─ tail box (the map's looks), from the run's data when `end`
 * is given (else from the results row). A cable: one strand per channel pair, crossing as the
 * channel map says (one strand for one phase). Cannot tell: a dashed fork to each candidate (up to
 * three, then "+n"), with whom a candidate is matched to. Phases unclear with one head: one orange
 * dashed line. The state's round badge sits in the middle (the map's LineBadge). No head: its ✕
 * badge by the tail, no line. No reading: a short line with ≈ and its word. An answer that no longer
 * counts is grey. `actions`: inline ✓ / ✕ (Not right asks once more).
 */
export function MiniRow({
  row,
  end,
  runAt,
  status: given,
  onOpen,
  actions,
}: {
  row: ResultRow;
  end?: EndResult;
  runAt?: string;
  /** The chip's status when the caller knows better (e.g. same as confirmed). */
  status?: Status;
  onOpen: () => void;
  actions?: { busy: boolean; onConfirm: () => void; onReject: () => void };
}) {
  const [rejecting, setRejecting] = useState(false);
  const gone = end ? goneKey(end.standing) : null;
  const settledHere = end?.standing === 'confirmed' || end?.standing === 'decided';
  const status: Status =
    given ?? (end && !settledHere ? (row.status === 'conflict' && end.standing === 'waiting' ? 'conflict' : statusOfOutcome(end.outcome, end.reason)) : statusOfEnd(row.status, row.how, row.reason));
  const reading = end?.reason && NO_READING[end.reason] ? NO_READING[end.reason] : !end && row.reason && NO_READING[row.reason] ? NO_READING[row.reason] : null;

  // What to draw: a cable (head + channel pairs), candidate heads, or nothing.
  const head = end && !settledHere ? (end.outcome === 'matched' ? end.matched_end : null) : row.matched_end;
  const pairs: number[][] =
    end && !settledHere && end.channel_map?.length
      ? end.channel_map.map((p) => [p.head.channel, p.tail.channel])
      : (row.channel_pairs ?? (head ? [[1, 1]] : []));
  const cands: { name: string; to?: string }[] = end
    ? (end.reason_detail?.candidates ?? []).map((c) => ({ name: c.cable_end.name, to: c.matched_to?.name }))
    : row.candidates.map((c) => ({ name: c.name }));
  const why =
    status === 'to_confirm' && !gone
      ? null
      : shortReason({
          status,
          reading: end?.reason && NO_READING[end.reason] ? end.reason : !end && row.reason && NO_READING[row.reason] ? row.reason : null,
          candidates: cands.map((c) => ({ name: c.name, matchedTo: c.to })),
          gone,
          rejected: row.rejected && !row.how,
        });
  const fork = !head && (status === 'cannot_tell' || status === 'phases_unclear') && !reading && cands.length > 0;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(ev) => ev.key === 'Enter' && onOpen()}
      className={[
        'flex cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-2',
        gone ? 'border-dashed border-gray-300 bg-gray-50 dark:border-gray-600 dark:bg-gray-800' : 'border-gray-200 bg-white hover:border-brand-400 dark:border-gray-700 dark:bg-gray-900',
      ].join(' ')}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          {gone ? <GoneChip k={gone} className="!px-2 !py-0 text-[11px]" /> : <StatusChip status={status} className="!px-2 !py-0 text-[11px]" />}
          {runAt && <span className="ml-auto text-[11px] text-gray-500 dark:text-gray-400">{runAt}</span>}
        </div>
        <Drawing
          tail={row.cable_end.name}
          head={head?.name ?? null}
          pairs={pairs}
          fork={fork ? cands : []}
          status={status}
          reading={reading}
          grey={!!gone}
          badge={gone ?? badgeOf(status, !!reading)}
        />
        {why && <p className="mt-0.5 truncate text-[12px] text-gray-600 dark:text-gray-300">{why}</p>}
      </div>
      {actions && !gone && (
        <div className="flex shrink-0 flex-col gap-1" onClick={(ev) => ev.stopPropagation()}>
          {rejecting ? (
            <>
              <button type="button" disabled={actions.busy} onClick={actions.onReject} className="cursor-pointer rounded-lg border border-warning-400 bg-warning-50 px-2 py-1 text-[11px] font-semibold text-warning-700 dark:bg-warning-500/10 dark:text-warning-400">
                Not right?
              </button>
              <button type="button" onClick={() => setRejecting(false)} className="cursor-pointer text-[11px] text-gray-500">
                Cancel
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                aria-label={`Confirm ${head?.name ?? ''}`}
                disabled={actions.busy}
                onClick={actions.onConfirm}
                className="size-9 cursor-pointer rounded-lg bg-brand-500 text-base font-bold text-white hover:bg-brand-600 disabled:opacity-60"
              >
                ✓
              </button>
              <button
                type="button"
                aria-label="Not right"
                disabled={actions.busy}
                onClick={() => setRejecting(true)}
                className="size-9 cursor-pointer rounded-lg border border-gray-300 bg-white text-base font-bold text-gray-700 hover:border-gray-400 dark:bg-gray-800 dark:text-gray-200"
              >
                ✕
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** The state's round badge on the line (as on the map); none for not connected or not tested. */
function badgeOf(status: Status, reading: boolean): LineKey | null {
  if (reading) return 'cannot_tell';
  switch (status) {
    case 'matched':
    case 'to_confirm':
    case 'conflict':
    case 'cannot_tell':
    case 'phases_unclear':
    case 'no_head':
      return status;
    default:
      return null;
  }
}

/** head box ─ strands ─ tail box: the ends in the map's looks (HTML), the lines and badge between. */
function Drawing({
  tail,
  head,
  pairs,
  fork,
  status,
  reading,
  grey,
  badge,
}: {
  tail: string;
  head: string | null;
  pairs: number[][];
  fork: { name: string; to?: string }[];
  status: Status;
  reading: string | null;
  grey: boolean;
  /** The state's badge: in the middle of the strands or the fork; for no head, by the tail. */
  badge: LineKey | null;
}) {
  const shown = fork.slice(0, MAX_FORK);
  const more = fork.length - shown.length;
  const rows = Math.max(1, shown.length);
  const rowH = 26;
  const forkH = rows * rowH + 4;
  const H = Math.max(30, forkH + (more > 0 ? 14 : 0));
  const tailY = forkH / 2 > 15 ? forkH / 2 : H / 2;
  const ink = grey ? 'var(--color-gray-400)' : undefined;
  const lines: WireLine[] = [];
  const labels: WireLabel[] = [];
  const badges: { k: LineKey; x?: number; y: number; r?: number }[] = [];
  const left: { y: number; node: ReactNode; key: string }[] = [];
  if (head) {
    // Strands of a cable: the head's channels in order, each to its tail channel.
    const hs = [...pairs].sort((a, b) => a[0] - b[0]);
    const ts = [...pairs].map((p) => p[1]).sort((a, b) => a - b);
    const k = hs.length;
    const y = (i: number) => tailY + (i - (k - 1) / 2) * 6;
    hs.forEach(([h, t], i) => lines.push({ y1: y(i), y2: y(ts.indexOf(t)), color: ink ?? chColor(h) }));
    left.push({ key: 'head', y: tailY, node: <EndBox side="head" name={head} grey={grey} /> });
  }
  if (!head)
    shown.forEach((c, i) => {
      const y = shown.length === 1 ? tailY : 2 + rowH / 2 + i * rowH;
      const one = status === 'phases_unclear' && fork.length === 1;
      lines.push({ y1: y, y2: tailY, color: ink ?? (one ? STATUS.phases_unclear.color : STATUS.cannot_tell.color), dash: '5 4', width: one ? 3 : 1.6 });
      left.push({ key: `c-${c.name}`, y, node: <EndBox side="head" name={c.name} dashed grey={grey} /> });
      if (c.to) labels.push({ x: 4, y: y - 8, text: `matched to ${c.to}`, className: 'text-[9.5px] text-warning-700 dark:text-warning-400' });
    });
  if (more > 0) left.push({ key: 'more', y: H - 6, node: <span className="text-[10px] text-gray-500 dark:text-gray-400">+{more} more</span> });
  if (!head && !shown.length) {
    if (reading) {
      lines.push({ x1: 62, y1: tailY, y2: tailY, color: ink ?? STATUS.cannot_tell.color });
      if (badge) badges.push({ k: badge, x: 62, y: tailY });
      labels.push({ x: 52, y: tailY, anchor: 'end', text: reading, className: grey ? 'text-[11px] text-gray-400' : 'text-[11px] text-warning-700 dark:text-warning-400' });
    } else if (status === 'not_connected') {
      labels.push({ x: 96, y: tailY, anchor: 'end', text: 'not connected', className: 'text-[11px] text-gray-600 dark:text-gray-300' });
    } else if (badge) badges.push({ k: badge, x: 90, y: tailY });
  }
  // On a cable or a fork: the badge in the middle, over the lines.
  if (badge && (head || shown.length > 0)) badges.push({ k: badge, x: 50, y: tailY });
  return (
    <div className="mt-1">
      <Wires height={H} left={left} right={[{ key: 'tail', y: tailY, node: <EndBox side="tail" name={tail} grey={grey} /> }]} lines={lines} labels={labels} badges={badges} />
    </div>
  );
}
