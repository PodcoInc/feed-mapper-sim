import type { CableEnd, DeviceView, ResultRow } from '../api/app';
import { DEVICE_HINT, explainSheet, headStatusOfTails, headWords, noDeviceLine, sheetNextFor } from './explain';
import { ScrollBody } from './ScrollBody';
import { StatusChip, statusOfEnd, type Status } from './StatusChip';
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
 * The sheet of a card that has no tail sheet (D, the same skeleton, no buttons): a head (its tails,
 * each opening its own sheet), or a tail the app has no record of yet (never installed). Its device
 * is one line; it is changed only from the site page's + Install (one way in), so at most a hint here.
 */
export function EndSheet({
  name,
  side,
  id,
  row,
  rows,
  end,
  device,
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
  device?: DeviceView;
  /** Its device was taken off (when, as the page says it). */
  kept: boolean;
  keptAt: string | null;
  user: string;
  onOpenTail: (id: string) => void;
  onClose: () => void;
}) {
  const head = side === 'head';
  const tails = head ? tailsOfHead(rows, id) : [];
  // A head: what its tails say. A tail never installed: as a tail sheet's Not tested.
  const words = head
    ? headWords(
        name,
        tails.map((t) => ({ name: t.cable_end.name, settled: t.status === 'matched', owner: t.cable_end.user ? who(t.cable_end.user) : null, mine: t.cable_end.user?.id === user })),
      )
    : (() => {
        const c = { k: 'not_tested' as const, notRecorded: false, tail: name, noDevice: !end };
        return { title: explainSheet(c).title, next: sheetNextFor(c, null, true, end ? null : name), lead: null };
      })();
  // A head with tails on it: as they stand (a conflict first, then one to confirm; all settled: matched);
  // its own row may be an older run's (QA-50B H-45: No tail with a tail to confirm). Without: its row.
  const status: Status = !head ? 'not_tested' : (headStatusOfTails(tails.map((t) => t.status)) ?? (row ? statusOfEnd(row.status, row.how, row.reason, 'head') : 'not_tested'));
  const model = end ? [...new Set(end.channels.map((c) => c.ct).filter(Boolean))].join(', ') : '';

  return (
    <div className="flex max-h-[calc(var(--app-h,100dvh)*0.85)] flex-col rounded-t-2xl border-t border-gray-200 bg-white shadow-[0_-8px_24px_rgba(16,24,40,0.14)] dark:border-gray-700 dark:bg-gray-900">
      {/* Fixed at the top, as every sheet: the grip, the end and its state, ×. */}
      <div className="shrink-0 border-b border-gray-100 px-4 pt-2 pb-2 dark:border-gray-800">
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-gray-300 dark:bg-gray-600" aria-hidden />
        <div className="flex items-center gap-2">
          <SideBadge side={side} />
          <b className="shrink-0 text-lg text-gray-900 dark:text-white">{name}</b>
          <StatusChip status={status} />
          <button type="button" onClick={onClose} aria-label="Close" className="ml-auto cursor-pointer px-1 text-2xl leading-none text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white">
            ×
          </button>
        </div>
      </div>
      <ScrollBody className="px-4 pt-2 pb-3">
        <div className="space-y-2.5 pt-1.5 text-sm">
          <p className="text-[16px] leading-snug font-semibold text-gray-900 dark:text-white">{words.title}</p>
          <Next text={words.next} />
          {words.lead && <p className="text-[13px] text-gray-600 dark:text-gray-300">{words.lead}</p>}
          {/* Its tails, each with its status and who settled it: a tap opens that tail's sheet. */}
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
                    <StatusChip status={statusOfEnd(t.status, t.how, t.reason)} />
                    {settledBy(t) && <span className="text-xs text-gray-600 dark:text-gray-300">{settledBy(t)}</span>}
                    <span className="ml-auto text-xs font-semibold text-brand-600 dark:text-brand-400">Open ›</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {/* Footer: its device in one line (or none now), and where a device is changed. No buttons. */}
          <div className="space-y-1 border-t border-gray-100 pt-2 text-[12.5px] text-gray-700 dark:border-gray-800 dark:text-gray-200">
            {end ? (
              // Its device in words, never cut: name, online or not, the CT model.
              <p className="break-words">
                <span className={['mr-1.5 inline-block size-2 rounded-full', device?.online ? 'bg-success-500' : 'border border-gray-400'].join(' ')} />
                <b>{device?.name ?? end.device_id}</b>
                {' · '}
                {device?.online ? <span className="text-success-700 dark:text-success-400">online</span> : <span className="font-medium text-error-600 dark:text-error-400">offline</span>}
                {model && (
                  <>
                    {' · '}
                    <span className="font-mono">{model}</span>
                  </>
                )}
              </p>
            ) : (
              <p className="text-gray-600 dark:text-gray-300">{kept ? noDeviceLine(name, keptAt) : `No device on ${name} yet.`}</p>
            )}
            {end && <p className="text-gray-500 dark:text-gray-400">{DEVICE_HINT}</p>}
          </div>
        </div>
      </ScrollBody>
    </div>
  );
}
