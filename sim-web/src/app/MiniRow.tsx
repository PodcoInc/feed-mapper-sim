import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { EndResult, ResultRow } from '../api/app';
import { chColor } from './channels';
import { GoneChip, goneKey, type LineKey } from './lineStates';
import { boxHeight, EndBox, nameChipFits, Wires, WireBox, wireBoxHeight, wireRowY, type WireLabel, type WireLine, type WireRow } from './Wires';
import { noneFitsClosely, shortReason, sizeMismatchOf, sizeWords } from './explain';
import type { ChannelPair } from '../api/app';
import { NewRunChip } from './StatusSummary';
import { blockedDetail, reasonDetail, STATUS, StatusChip, statusOfEnd, statusOfOutcome, type Status } from './StatusChip';

/** Each side's box, % of the drawing's width (40: room on a phone for a name and its "3P" on one row). */
const BOX_PCT = 40;

const NO_READING: Record<string, string> = {
  no_current: 'no current',
  clipped: "above the CT's range",
  capture_missing: 'recording missing',
};
/** At most this many candidate heads are drawn; the rest say "+n". */
const MAX_FORK = 3;

/**
 * One tail in a list, drawn small: head box ─ strands ─ tail box (the map's looks), from the run's data
 * when `end` is given, else from the results row. An answer that no longer counts is still drawn as the
 * run found it, on a grey card with its tag. `record`: a run's own page: only what the run found, never
 * what stands now.
 */
export function MiniRow({
  row,
  end,
  runAt,
  status: given,
  onOpen,
  actions,
  sameCount,
  phases,
  note,
  record = false,
  closeFit,
  after,
}: {
  row: ResultRow;
  end?: EndResult;
  runAt?: string;
  /** The chip's status when the caller knows better (e.g. same as confirmed). */
  status?: Status;
  onOpen: () => void;
  actions?: { busy: boolean; onConfirm: () => void; onReject: () => void };
  /** No head: false when the run compared it with no head (none had its number of channels). */
  sameCount?: boolean;
  /** The tail's number of phases: a head off on size on some of them names those. */
  phases?: number;
  /** A line of its own beside the chip, inside the card (e.g. "confirmed from the newer run of …"). */
  note?: ReactNode;
  record?: boolean;
  /** The run's close-fit limit (thresholds.close_fit_nrmse): a Cannot tell with no close candidate says so. */
  closeFit?: number | null;
  /** Inside the card, under its reason, behind a thin rule: what happened after (a run's "After the run" lines). */
  after?: ReactNode;
}) {
  const [rejecting, setRejecting] = useState(false);
  const rec = record && !!end;
  const gone = end && !rec ? goneKey(end.standing) : null;
  const settledHere = !rec && (end?.standing === 'confirmed' || end?.standing === 'decided');
  const status: Status =
    given ??
    (rec
      ? end!.outcome === 'matched'
        ? 'matched'
        : statusOfOutcome(end!.outcome, end!.reason)
      : end && !settledHere
        ? row.status === 'conflict' && end.standing === 'waiting'
          ? 'conflict'
          : statusOfOutcome(end.outcome, end.reason)
        : statusOfEnd(row.status, row.how, row.reason));
  // What stands, a run's answer that cannot be confirmed now: the Needs a new run chip, not To confirm.
  const newRun = !given && !rec && !(end && !settledHere) ? blockedDetail(row) : null;
  const reading = end?.reason && NO_READING[end.reason] ? NO_READING[end.reason] : !end && row.reason && NO_READING[row.reason] ? NO_READING[row.reason] : null;

  const head = end && !settledHere ? (end.outcome === 'matched' ? end.matched_end : null) : row.matched_end;
  // Each wire pair as the run recorded it, else as the result keeps them; a side with no wire keeps its channel only.
  const fromMap = (m: ChannelPair[]): Strand[] => m.map((c) => ({ h: { w: c.head.phase ?? null, ch: c.head.channel }, t: { w: c.tail.phase ?? null, ch: c.tail.channel } }));
  const strands: Strand[] =
    end && !settledHere && end.channel_map?.length
      ? fromMap(end.channel_map)
      : (row.channel_pairs ?? []).map((cp, i) => ({ h: { w: row.phase_pairs?.[i]?.[0] ?? null, ch: cp[0] }, t: { w: row.phase_pairs?.[i]?.[1] ?? null, ch: cp[1] } }));
  const cands: { name: string; to?: string }[] = end
    ? (end.reason_detail?.candidates ?? []).map((c) => ({ name: c.cable_end.name, to: c.matched_to?.name }))
    : row.candidates.map((c) => ({ name: c.name }));
  const sm = sizeMismatchOf(end && !settledHere ? end.reason_detail?.size_mismatch : row.size_mismatch);
  const size = sm ? sizeWords(row.cable_end.name, phases ?? 1, sm, { score: false }) : null;
  // Several heads, none a close fit (kxk-8 on, the run's limit given): said as loose, not as heads that look the same.
  const noneClose = end?.reason === 'ambiguous' && cands.length > 1 && noneFitsClosely((end.reason_detail?.candidates ?? []).map((c) => c.nrmse), closeFit);
  // An answer that no longer counts says only that (its tag): the group's title says why.
  const why =
    (status === 'to_confirm' && !gone) || gone
      ? null
      : shortReason({
          status,
          reading: end?.reason && NO_READING[end.reason] ? end.reason : !end && row.reason && NO_READING[row.reason] ? row.reason : null,
          candidates: cands.map((c) => ({ name: c.name, matchedTo: c.to })),
          loose: (end ? end.reason : row.reason) === 'weak_fit',
          noneClose,
          gone,
          rejected: !rec && row.rejected && !row.how,
          sameCount,
          minAmps: null,
          size: status === 'no_head' ? size : null,
        });
  const reasonCode = end ? end.reason : row.reason;
  const detail =
    status === 'cannot_tell' || status === 'not_tested' ? (noneClose ? 'none fits closely' : reasonDetail(reasonCode, cands.length, row.cable_end.side)) : status === 'no_head' && !gone && size ? size.short : undefined;
  const fork = !head && (status === 'cannot_tell' || status === 'phases_unclear') && !reading && cands.length > 0;
  // Phases unclear on one head: both ends' wires, bracketed (which goes with which is the question).
  const oneCand = end && !settledHere && status === 'phases_unclear' ? end.reason_detail?.candidates : undefined;
  const unclear = oneCand?.length === 1 && oneCand[0].channel_map?.length ? { head: oneCand[0].cable_end, strands: fromMap(oneCand[0].channel_map) } : null;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(ev) => ev.key === 'Enter' && onOpen()}
      className={[
        'cursor-pointer rounded-xl border px-2.5 py-2',
        gone ? 'border-[1.5px] border-gray-300 bg-gray-50 dark:border-gray-600 dark:bg-gray-800' : 'border-gray-200 bg-white hover:border-brand-400 dark:border-gray-700 dark:bg-gray-900',
      ].join(' ')}
    >
      {/* The drawing first, the card's whole width: the names whole, the strands long enough to see. */}
      <Drawing
        tail={row.cable_end.name}
        head={head?.name ?? null}
        headPhases={head?.phases ?? null}
        tailPhases={row.cable_end.phases ?? end?.cable_end.phases ?? null}
        strands={strands}
        unclear={unclear}
        fork={fork && !unclear ? cands : []}
        status={status}
        reading={reading}
        // A run's answer is drawn in its colours even when a newer run counts now (the card and tag say so).
        // The map and the portal keep a grey line for that (lineStates): do not make one match the other.
        grey={false}
        badge={badgeOf(status, !!reading)}
      />
      {/* None when it would be empty (a run's head found with nothing more to say): no blank gap. */}
      {(!(rec && status === 'matched') || gone || note || why || runAt || actions) && (
      <div className="mt-1 flex min-h-8 flex-wrap items-center gap-1.5">
        {/* A run's record: a head found needs no chip (its group says it, its ✓ is on the line). */}
        {newRun ? (
          <NewRunChip detail={newRun} className="min-w-0 !rounded-xl !px-2 !py-0 !text-[11px]" />
        ) : !(rec && status === 'matched') && <StatusChip status={status} detail={detail} className={`!px-2 !py-0 text-[11px] ${detail ? 'min-w-0 !whitespace-normal' : ''}`} />}
        {gone && <GoneChip k={gone} className="!px-2 !py-0 text-[11px]" />}
        {note && (
          <span className="text-[12px]" onClick={(ev) => ev.stopPropagation()}>
            {note}
          </span>
        )}
        {/* Wraps: a step to take is read in full, never squeezed to a sliver beside a long chip. */}
        <span className="min-w-[10rem] flex-1 text-[12px] leading-snug text-gray-600 dark:text-gray-300">{why}</span>
        {runAt && <span className="shrink-0 text-[11px] text-gray-500 dark:text-gray-400">{runAt}</span>}
        {actions && !gone && (
          <div className="flex shrink-0 items-center gap-1.5" onClick={(ev) => ev.stopPropagation()}>
            {rejecting ? (
              <>
                <button type="button" onClick={() => setRejecting(false)} className="cursor-pointer px-1 text-[12px] text-gray-500 dark:text-gray-400">
                  Cancel
                </button>
                <button type="button" disabled={actions.busy} onClick={actions.onReject} className="h-8 cursor-pointer rounded-lg border-[1.5px] border-warning-400 bg-warning-50 px-2.5 text-[12px] font-semibold text-warning-700 dark:bg-warning-500/10 dark:text-warning-400">
                  Not right? Yes
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  aria-label="Not right"
                  title="Not right"
                  disabled={actions.busy}
                  onClick={() => setRejecting(true)}
                  className="flex size-8 cursor-pointer items-center justify-center rounded-lg border-[1.5px] border-gray-300 bg-white text-[15px] font-bold text-gray-600 hover:border-gray-400 disabled:text-gray-300 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200"
                >
                  ✕
                </button>
                <button
                  type="button"
                  aria-label={`Confirm ${head?.name ?? ''}`}
                  title={`Confirm ${head?.name ?? ''}`}
                  disabled={actions.busy}
                  onClick={actions.onConfirm}
                  className="flex size-8 cursor-pointer items-center justify-center rounded-lg bg-brand-600 text-[15px] font-bold text-white hover:bg-brand-700 disabled:bg-brand-300 dark:disabled:bg-brand-500/40"
                >
                  ✓
                </button>
              </>
            )}
          </div>
        )}
      </div>
      )}
      {after && <div className="mt-1.5 border-t border-gray-100 pt-1.5 dark:border-gray-700/70">{after}</div>}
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
type Strand = { h: WireRow; t: WireRow };
const byWire = (a: WireRow, b: WireRow) => (a.w ?? 9) - (b.w ?? 9) || a.ch - b.ch;

function Drawing({
  tail,
  head,
  headPhases,
  tailPhases,
  strands,
  unclear,
  fork,
  status,
  reading,
  grey,
  badge,
}: {
  tail: string;
  head: string | null;
  headPhases: number | null;
  tailPhases: number | null;
  strands: Strand[];
  unclear: { head: { name: string; phases?: number | null }; strands: Strand[] } | null;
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
  // Boxes with a row per wire (C): the run's pairs drawn port to port by wire, crossing on a rotation.
  const cable = head ? strands : (unclear?.strands ?? []);
  const hs = [...cable.map((x) => x.h)].sort(byWire);
  const ts = [...cable.map((x) => x.t)].sort(byWire);
  const n = Math.max(hs.length, ts.length);
  // The drawing's width, for whether each box has room for its name and phase chip on one row.
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const headName = head ?? unclear?.head.name ?? '';
  const headPh = headPhases ?? unclear?.head.phases ?? hs.length;
  const tailPh = tailPhases ?? ts.length;
  // Both boxes the same way (their rows line up for the lines): one row only when both fit.
  const boxW = width * (BOX_PCT / 100);
  const inline = width > 0 && nameChipFits(boxW, headName, headPh) && nameChipFits(boxW, tail, tailPh);
  const bh = wireBoxHeight(n, inline);
  const rowH = boxHeight('lg') + 6;
  const withBoxes = (!!head || !!unclear) && n > 0;
  const roomAbove = withBoxes && n > 1 && !unclear;
  const forkH = withBoxes ? bh + (roomAbove ? 22 : 8) : head ? boxHeight('lg') + 8 : rows * rowH + 4;
  const H = forkH + (more > 0 ? 14 : 0);
  // Room above the boxes for the badge: they sit a little lower.
  const tailY = roomAbove ? forkH / 2 + 9 : forkH / 2;
  const rowAt = (i: number) => tailY - bh / 2 + wireRowY(i, inline);
  const ink = grey ? 'var(--color-gray-400)' : undefined;
  const lines: WireLine[] = [];
  const labels: WireLabel[] = [];
  const badges: { k: LineKey; x?: number; y: number; r?: number }[] = [];
  const left: { y: number; node: ReactNode; key: string }[] = [];
  let tailNode: ReactNode = <EndBox side="tail" size="lg" name={tail} grey={grey} />;
  if (withBoxes) {
    tailNode = <WireBox side="tail" name={tail} phases={tailPh} rows={ts} grey={grey} inline={inline} />;
    left.push({ key: 'head', y: tailY, node: <WireBox side="head" name={headName} phases={headPh} rows={hs} grey={grey} dashed={!head} inline={inline} /> });
    if (head)
      cable.forEach((x) => lines.push({ y1: rowAt(hs.indexOf(x.h)), y2: rowAt(ts.indexOf(x.t)), color: ink ?? chColor(x.h.w ?? x.h.ch), width: 2.6 }));
    else {
      // Bracketed on both sides, one dashed line between: not a pairing.
      const c = STATUS.phases_unclear.color;
      const y0 = rowAt(0) - 4;
      const y1 = rowAt(n - 1) + 4;
      for (const [edge, x] of [[2, 9], [98, 91]] as const) {
        lines.push({ x1: x, x2: x, y1: y0, y2: y1, color: ink ?? c, width: 2 });
        lines.push({ x1: edge, x2: x, y1: y0, y2: y0, color: ink ?? c, width: 2 });
        lines.push({ x1: edge, x2: x, y1: y1, y2: y1, color: ink ?? c, width: 2 });
      }
      lines.push({ x1: 9, x2: 91, y1: (y0 + y1) / 2, y2: (y0 + y1) / 2, color: ink ?? c, dash: '6 4', width: 3 });
    }
  } else if (head) {
    // Its wires not known: one grey line box to box, not a made-up L1 → L1.
    lines.push({ y1: tailY, y2: tailY, color: 'var(--color-gray-400)', width: 2.6 });
    left.push({ key: 'head', y: tailY, node: <EndBox side="head" size="lg" name={head} grey={grey} /> });
  }
  if (!head && !unclear)
    shown.forEach((c, i) => {
      const y = shown.length === 1 ? tailY : 2 + rowH / 2 + i * rowH;
      const one = status === 'phases_unclear' && fork.length === 1;
      lines.push({ y1: y, y2: tailY, color: ink ?? (one ? STATUS.phases_unclear.color : STATUS.cannot_tell.color), dash: '6 4', width: one ? 3 : 2 });
      left.push({ key: `c-${c.name}`, y, node: <EndBox side="head" size="lg" name={c.name} dashed grey={grey} /> });
      if (c.to) labels.push({ x: 4, y: y - 10, text: `matched to ${c.to}`, className: 'text-[10px] text-warning-700 dark:text-warning-400' });
    });
  if (more > 0) left.push({ key: 'more', y: H - 6, node: <span className="text-[11px] text-gray-500 dark:text-gray-400">+{more} more</span> });
  if (!head && !unclear && !shown.length) {
    if (reading) {
      // Not tested (its recording missing): grey, not the orange of could not tell.
      lines.push({ x1: 62, y1: tailY, y2: tailY, color: ink ?? (status === 'not_tested' ? 'var(--color-gray-400)' : STATUS.cannot_tell.color), width: 2.6 });
      if (badge) badges.push({ k: badge, x: 62, y: tailY, r: 11 });
      labels.push({ x: 46, y: tailY, anchor: 'end', text: reading, className: grey ? 'text-[12px] text-gray-400' : 'text-[12px] text-warning-700 dark:text-warning-400' });
    } else if (status === 'not_connected') {
      labels.push({ x: 96, y: tailY, anchor: 'end', text: 'not connected', className: 'text-[12px] text-gray-600 dark:text-gray-300' });
    } else if (badge) badges.push({ k: badge, x: 88, y: tailY, r: 11 });
  }
  // On a cable or a fork: the badge in the middle, over the lines.
  // A cable of several strands: above the bundle, so where the phases cross stays in view.
  if (badge && withBoxes) badges.push({ k: badge, x: 50, y: unclear && !head ? (rowAt(0) + rowAt(n - 1)) / 2 : n > 1 ? tailY - bh / 2 - 2 : rowAt(0), r: 11 });
  else if (badge && (head || shown.length > 0)) badges.push({ k: badge, x: 50, y: tailY, r: 11 });
  return (
    <div ref={ref} className="mt-1.5">
      <Wires
        height={H}
        leftW={`${BOX_PCT}%`}
        rightW={`${BOX_PCT}%`}
        left={left}
        right={[{ key: 'tail', y: tailY, node: tailNode }]}
        lines={lines}
        labels={labels}
        badges={badges}
      />
    </div>
  );
}
