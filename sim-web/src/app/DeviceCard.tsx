import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { HeadIcon, TailIcon } from '../pages/site/Workspace';
import { endBox, idleBox } from './cableEnd';
import type { DeviceView, DomainState } from '../api/app';
import { ampsText } from './current';
import { PhaseChip } from './PhaseChip';

/**
 * A card's state: a problem (red stops the run, orange worth a look), in this run, not in it, done,
 * or plain. The card keeps its side's look everywhere; the state is its tag.
 */
export type CardLook = 'error' | 'warning' | 'run' | 'out' | 'done' | 'plain';

const boxOf = (side: 'head' | 'tail', look: CardLook) =>
  [look === 'out' ? idleBox(side) : endBox(side), look === 'error' ? 'ring-2 ring-error-500 ring-offset-2 dark:ring-offset-gray-900' : ''].join(' ');

const TAG: Record<CardLook, string> = {
  error: 'bg-error-100 text-error-700 dark:bg-error-500/20 dark:text-error-300',
  warning: 'bg-warning-100 text-warning-700 dark:bg-warning-500/20 dark:text-warning-400',
  run: 'bg-brand-100 text-brand-700 dark:bg-brand-500/20 dark:text-brand-300',
  out: 'bg-gray-200 text-gray-600 dark:bg-gray-700 dark:text-gray-300',
  done: 'bg-success-100 text-success-700 dark:bg-success-500/20 dark:text-success-400',
  plain: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300',
};

/** A device's cable ends by name (CB-2 / CB-3), else its own name or MAC. */
export function cardNames(state: DomainState | null | undefined, id: string): string {
  const ends = (state?.cable_ends ?? []).filter((c) => c.device_id === id).map((c) => c.name);
  return ends.length ? ends.join(' / ') : (state?.devices.find((d) => d.device_id === id)?.name ?? id);
}

/** A device's cable end phases (one cable end per device); null when it has none, or its ends differ or are not known. */
export function cardPhases(state: DomainState | null | undefined, id: string): number | null {
  const ps = [...new Set((state?.cable_ends ?? []).filter((c) => c.device_id === id).map((c) => c.phases ?? null))];
  return ps.length === 1 ? ps[0] : null;
}

/** A device as a small named card: its cable ends' names, its phases, its device, its current now, and one state tag. */
export function DeviceCard({
  id,
  side,
  names,
  phases,
  dev,
  look,
  tag,
  right,
  to,
}: {
  id: string;
  side: 'head' | 'tail';
  names: string;
  /** Its cable end's phases (1P / 2P / 3P chip before the device, as the install list shows it). */
  phases?: number | null;
  dev?: DeviceView;
  look: CardLook;
  tag?: { text: ReactNode; look?: CardLook };
  right?: ReactNode;
  to?: string;
}) {
  const body = (
    <>
      {/* As a cable end card: the name and its phases first; the device and its current under it. */}
      <span className="flex items-center gap-1">
        {side === 'head' ? <HeadIcon /> : <TailIcon />}
        <b className="min-w-0 truncate text-sm text-gray-900 dark:text-white">{names}</b>
        <PhaseChip phases={phases} />
        {look === 'warning' && <span className="text-warning-500">⚠</span>}
      </span>
      <span className="flex items-center gap-1 text-[11px] text-gray-600 dark:text-gray-300">
        <span className={['h-1.5 w-1.5 shrink-0 rounded-full', dev?.online ? 'bg-success-500' : 'bg-gray-400 dark:bg-gray-500'].join(' ')} />
        <span className="min-w-0 truncate">{dev ? (dev.name ?? dev.device_id) : id}</span>
        {dev && !dev.online && <span className="shrink-0 font-medium text-error-600 dark:text-error-400">· Offline</span>}
        {right && <span className="ml-auto shrink-0 pl-1">{right}</span>}
      </span>
      {tag && <span className={`mt-0.5 inline-block max-w-full truncate rounded px-1.5 py-px text-[11px] font-semibold ${TAG[tag.look ?? look]}`}>{tag.text}</span>}
    </>
  );
  const cls = `block min-w-0 px-2.5 py-1.5 ${boxOf(side, look)}`;
  return to ? (
    <Link to={to} data-dev={id} className={`${cls} hover:shadow-md`}>
      {body}
    </Link>
  ) : (
    <div data-dev={id} className={cls}>
      {body}
    </div>
  );
}

/**
 * Heads left, tails right, a card a device. Long columns show their first cards (the ones that need
 * a look come first, and always show) and "Show all n ›" for the rest.
 */
export function CardColumns({
  heads,
  tails,
  keep,
  first = 6,
  more,
  totals,
  empty = 'none',
}: {
  heads: ReactNode[];
  tails: ReactNode[];
  /** How many cards at the top of each column always show (heads, tails). */
  keep: [number, number];
  /** How many more cards a column shows before "Show all". */
  first?: number;
  /** A line under the columns (e.g. "48 uploaded ✓"). */
  more?: ReactNode;
  /** The columns' counts in their titles, when the cards given are not all of them. */
  totals?: [number, number];
  /** Said in a column without cards. */
  empty?: string;
}) {
  const [all, setAll] = useState(false);
  const cut = (list: ReactNode[], k: number) => (all ? list : list.slice(0, k + first));
  const hidden = all ? 0 : Math.max(0, heads.length - keep[0] - first) + Math.max(0, tails.length - keep[1] - first);
  return (
    <div>
      <div className="grid grid-cols-2 gap-x-2">
        {(
          [
            ['Heads', heads, keep[0], totals?.[0] ?? heads.length],
            ['Tails', tails, keep[1], totals?.[1] ?? tails.length],
          ] as const
        ).map(([label, list, k, n]) => (
          <div key={label} className="min-w-0 space-y-1.5">
            <div className="text-[10px] font-semibold tracking-wide text-gray-500 uppercase dark:text-gray-400">
              {label} · {n}
            </div>
            {list.length === 0 && <div className="text-xs text-gray-500 dark:text-gray-400">{empty}</div>}
            {cut(list, k)}
          </div>
        ))}
      </div>
      {more}
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="mt-2 w-full cursor-pointer rounded-lg border border-gray-300 bg-white py-2 text-sm font-semibold text-brand-600 hover:bg-brand-50 dark:border-gray-600 dark:bg-gray-900 dark:text-brand-400"
        >
          Show all {heads.length + tails.length} ›
        </button>
      )}
    </div>
  );
}

/** The device's current now, in its channels in use: orange when one of them carries none, with the words when `say`. */
export function Amps({ dev, say = false }: { dev?: DeviceView; say?: boolean }) {
  const used = (dev?.channels ?? []).filter((c) => c.binding);
  if (!dev?.online || used.length === 0) return null;
  const dead = used.filter((c) => c.current === false).map((c) => c.channel);
  const none = dead.length > 0;
  const a = used.map((c) => c.rms_a).filter((x): x is number => x != null);
  const text = a.length ? `${ampsText(Math.max(...a))} A` : '—';
  // Said: which channels carry none, not the biggest current beside "no current".
  return <span className={['shrink-0 font-mono text-[11px] tabular-nums', none ? 'font-semibold text-warning-600 dark:text-warning-400' : 'text-gray-600 dark:text-gray-300'].join(' ')}>{none && say ? `ch${dead.join(', ch')} no current` : text}</span>;
}

/** Runs whose results this browser has opened, so the map stops saying "Results ready". */
const SEEN = 'app.resultsSeen';
export function resultsSeen(runId: string): boolean {
  try {
    return (JSON.parse(sessionStorage.getItem(SEEN) ?? '[]') as string[]).includes(runId);
  } catch {
    return false;
  }
}
export function markResultsSeen(runId: string) {
  try {
    const list = (JSON.parse(sessionStorage.getItem(SEEN) ?? '[]') as string[]).filter((x) => x !== runId);
    sessionStorage.setItem(SEEN, JSON.stringify([...list.slice(-49), runId]));
  } catch {
    /* no storage: the bar shows until the site is left */
  }
}
