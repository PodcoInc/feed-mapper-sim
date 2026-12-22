import type { CableEnd, ResultRow } from '../api/app';
import { GRIP_CLASS, SHEET_BOX } from './SheetDock';
import { EndHeadLine, EndWatch, EndWatchTag } from './EndWatch';
import { DEVICE_HINT, explainSheet, headStatusOfTails, headWords, noDeviceLine, noDeviceNext, sheetNextFor } from './explain';
import { ScrollBody } from './ScrollBody';
import { blockedDetail, StatusChip, statusOfEnd, type Status } from './StatusChip';
import { NewRunChip } from './StatusSummary';
import { Next } from './TailSheet';
import { who } from './results';
import { SideBadge } from '../components/ui/rules';

/** A head's tails (its sheet's answer): the tails whose result or suggestion is on it, by name (the portal's head panel's). */
export function tailsOfHead(rows: ResultRow[], headId: string | null): ResultRow[] {
  if (!headId) return [];
  return rows
    .filter((r) => r.cable_end.side === 'tail' && r.matched_end?.id === headId && ['matched', 'suggested', 'conflict'].includes(r.status))
    .sort((a, b) => a.cable_end.name.localeCompare(b.cable_end.name, undefined, { numeric: true }));
}

/** Who settled a tail, for its row on its head's sheet: "confirmed by FX Dan"; none when not settled. */
const settledBy = (r: ResultRow) => (r.how && r.decided_by ? `${r.how === 'decided' ? 'decided' : 'confirmed'} by ${who(r.decided_by)}` : null);

/**
 * The sheet of a card that has no tail sheet (the same skeleton, no settle buttons): a head, or a
 * tail the app has no record of yet. Its device is changed only from the site page's + Install.
 */
export function EndSheet({
  name,
  side,
  id,
  row,
  rows,
  end,
  keptAt,
  kept,
  user,
  onOpenTail,
  onClose,
}: {
  name: string;
  side: 'head' | 'tail';
  /** Its cable end's id, when the app knows it (a device is on it, or was). */
  id: string | null;
  /** Its own row of the results (a head the runs compared). */
  row?: ResultRow;
  rows: ResultRow[];
  end: CableEnd | null;
  /** Its device was taken off (when, as the page says it). */
  kept: boolean;
  keptAt: string | null;
  user: string;
  onOpenTail: (id: string) => void;
  onClose: () => void;
}) {
  const head = side === 'head';
  const tails = head ? tailsOfHead(rows, id) : [];
  // A head is settled by its tails; its own No tail row is not a result to keep.
  const hasResult = tails.length > 0;
  const words = head
    ? !end && !hasResult
      ? { title: headWords(name, []).title, next: noDeviceNext(name, 'head'), lead: null }
      : headWords(
          name,
          tails.map((t) => ({ name: t.cable_end.name, settled: t.status === 'matched', owner: t.cable_end.user ? who(t.cable_end.user) : null, mine: t.cable_end.user?.id === user })),
        )
    : (() => {
        const c = { k: 'not_tested' as const, notRecorded: false, tail: name, noDevice: !end };
        return { title: explainSheet(c).title, next: sheetNextFor(c, null, true, end ? null : name), lead: null };
      })();
  // A head with tails on it: as they stand; its own row may be an older run's. Without: its row.
  const status: Status = !head ? 'not_tested' : (headStatusOfTails(tails.map((t) => t.status)) ?? (row ? statusOfEnd(row.status, row.how, row.reason, 'head') : 'not_tested'));

  return (
    <div className={SHEET_BOX}>
      <div className="shrink-0 border-b border-gray-100 px-4 pt-2 pb-2 dark:border-gray-800">
        <div className={GRIP_CLASS} aria-hidden />
        <div className="flex items-center gap-2">
          <SideBadge side={side} />
          <b className="shrink-0 text-lg text-gray-900 dark:text-white">{name}</b>
          <StatusChip status={status} />
          <EndWatchTag deviceId={end?.device_id} />
          <button type="button" onClick={onClose} aria-label="Close" className="ml-auto cursor-pointer px-1 text-2xl leading-none text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white">
            ×
          </button>
        </div>
        <EndHeadLine side={side} end={end} owner={row?.cable_end.user ?? end?.user ?? null} />
      </div>
      <ScrollBody className="px-4 pt-2 pb-3">
        <div className="space-y-2.5 pt-1.5 text-sm">
          {end && <EndWatch end={end} owner={row?.cable_end.user ?? end.user ?? null} />}
          <p className="text-[16px] leading-snug font-semibold text-gray-900 dark:text-white">{words.title}</p>
          {words.next && <Next text={words.next} />}
          {words.lead && <p className="text-[13px] text-gray-600 dark:text-gray-300">{words.lead}</p>}
          {tails.length > 0 && (
            <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 dark:divide-gray-800 dark:border-gray-700">
              {tails.map((t) => (
                <li key={t.cable_end.id}>
                  <button
                    type="button"
                    onClick={() => onOpenTail(t.cable_end.id)}
                    className="flex w-full cursor-pointer flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-left hover:bg-gray-50 dark:hover:bg-white/5"
                  >
                    <SideBadge side="tail" />
                    <b className="text-gray-900 dark:text-white">{t.cable_end.name}</b>
                    {blockedDetail(t) ? <NewRunChip detail={blockedDetail(t)} /> : <StatusChip status={statusOfEnd(t.status, t.how, t.reason)} />}
                    {settledBy(t) && <span className="text-xs text-gray-600 dark:text-gray-300">{settledBy(t)}</span>}
                    <span className="ml-auto text-xs font-semibold text-brand-600 dark:text-brand-400">Open ›</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {/* Footer: no device now (the result stays only when there is one), or where a device is changed. */}
          <div className="space-y-1 border-t border-gray-100 pt-2 text-[12.5px] text-gray-700 dark:border-gray-800 dark:text-gray-200">
            {end ? (
              <p className="text-gray-500 dark:text-gray-400">{DEVICE_HINT}</p>
            ) : (
              <p className="text-gray-600 dark:text-gray-300">{kept ? noDeviceLine(name, keptAt, !hasResult) : `No device on ${name} yet.`}</p>
            )}
          </div>
        </div>
      </ScrollBody>
    </div>
  );
}
