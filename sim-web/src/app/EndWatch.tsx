import { useEffect, useRef } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { CableEnd, UserRef } from '../api/app';
import { OwnerTag } from './CableEndCard';
import { chColor } from './channels';
import { noDeviceTip, wireName } from './explain';
import { LiveChart, type LiveWire } from './LiveChart';
import { NoDeviceIcon } from './NoDeviceIcon';
import { appBase, who } from './results';
import { useSite } from './SiteLayout';
import { WatchTag } from './WatchTag';

/** Its device's watch as a tag for a sheet's header: on (or paused by a run), else nothing. */
export function EndWatchTag({ deviceId }: { deviceId: string | null | undefined }) {
  const { state, watches } = useSite();
  const dev = deviceId ? state?.devices.find((x) => x.device_id === deviceId) : undefined;
  if (!dev?.watched) return null;
  return <WatchTag state={watches.get(dev.device_id)?.state === 'paused' ? 'paused' : 'watching'} />;
}

const grey = 'rounded-lg bg-gray-100 px-2.5 py-1.5 text-[12.5px] text-gray-700 dark:bg-gray-800 dark:text-gray-200';
const amber = 'rounded-lg border-[1.5px] border-warning-400 bg-warning-50 px-2.5 py-1.5 text-[13px] text-warning-800 dark:border-warning-500/50 dark:bg-warning-500/10 dark:text-warning-300';

/** Whose tail it is, as the reader sees it: another user's name (only they may watch it); null for a head or your own. */
function otherOwner(side: 'head' | 'tail', owner: UserRef | null | undefined, user: string): string | null {
  return side === 'tail' && owner && owner.id !== user ? who(owner) : null;
}

/**
 * A sheet header's second line (my-tails §5): whose tail it is (OwnerTag; a head has none), then its
 * device now: "● name · online · CT", or the no-device icon and "No device"; at its right end
 * ▶ Watch / Stop watching for a head or your own tail while online (another's tail: no button).
 * `owner`: the results' owner, so a tail with no device still says whose it is.
 */
export function EndHeadLine({ side, end, owner }: { side: 'head' | 'tail'; end: CableEnd | null; owner?: UserRef | null }) {
  const { user = '' } = useParams();
  const { state, watch } = useSite();
  const dev = end ? state?.devices.find((x) => x.device_id === end.device_id) : undefined;
  const online = !!dev?.online;
  const on = !!dev?.watched;
  const mayWatch = !!end && online && !otherOwner(side, owner ?? end.user, user);
  const model = end ? [...new Set(end.channels.map((c) => c.ct).filter(Boolean))].join(', ') : '';
  const btn = 'ml-auto shrink-0 cursor-pointer rounded-xl border-[1.5px] px-2.5 py-1 text-[13px] font-semibold whitespace-nowrap';
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-gray-700 dark:text-gray-200">
      {side === 'tail' && <OwnerTag end={{ side, user: end?.user }} owner={owner ?? end?.user ?? null} user={user} />}
      {end ? (
        // Its device in words, never cut: name, online or not, the CT model.
        <span className="min-w-0 break-words">
          <span className={['mr-1.5 inline-block size-2 rounded-full', online ? 'bg-success-500' : 'border border-gray-400'].join(' ')} />
          <b>{dev?.name ?? end.device_id}</b>
          {' · '}
          {online ? <span className="text-success-700 dark:text-success-400">online</span> : <span className="font-medium text-error-600 dark:text-error-400">offline</span>}
          {model && (
            <>
              {' · '}
              <span className="font-mono">{model}</span>
            </>
          )}
        </span>
      ) : (
        <span className="inline-flex items-center gap-1 text-gray-600 dark:text-gray-300">
          <NoDeviceIcon title={noDeviceTip(true)} size={14} />
          No device
        </span>
      )}
      {mayWatch &&
        (on ? (
          <button type="button" onClick={() => watch(end.device_id, false)} className={`${btn} border-gray-400 bg-white text-gray-800 hover:bg-gray-100 dark:border-gray-500 dark:bg-gray-900 dark:text-gray-100 dark:hover:bg-white/10`}>
            Stop watching
          </button>
        ) : (
          <button type="button" onClick={() => watch(end.device_id, true)} className={`${btn} border-brand-500 bg-white text-brand-600 hover:bg-brand-50 dark:bg-gray-900 dark:text-brand-400 dark:hover:bg-brand-500/15`}>
            ▶ Watch
          </button>
        ))}
    </div>
  );
}

/**
 * A cable end's watch at the top of its sheet's body (the button is in the header, EndHeadLine): while
 * on, its current per wire (20 s, a reading about every second); a run pausing it; why it cannot be
 * watched (offline, refused, stopped). Nothing for another user's tail, nor when idle. A watch is the device's: closing the sheet
 * leaves it on (anyone may stop it; the server ends it after 10 minutes).
 */
export function EndWatch({ end, owner }: { end: CableEnd; owner?: UserRef | null }) {
  const { user = '', site = '' } = useParams();
  const { state, watches, live } = useSite();
  const dev = state?.devices.find((x) => x.device_id === end.device_id);
  const w = watches.get(end.device_id);
  const sets = live.get(end.device_id) ?? [];
  const other = otherOwner(end.side, owner ?? end.user, user);
  const online = !!dev?.online;
  const on = !!dev?.watched;
  const paused = on && w?.state === 'paused';
  const runId = paused ? (w?.run_id ?? state?.active_run?.run_id ?? null) : null;
  const phases = end.phases ?? end.channels.length;
  const wires: LiveWire[] = end.channels
    .map((c, i) => ({ c, wire: c.phase ?? i + 1 }))
    .sort((a, b) => a.wire - b.wire)
    .map(({ c, wire }) => ({ ch: c.channel, label: wireName(wire, phases), color: chColor(wire) }));

  // Its watch going on while the sheet is open: bring it into sight (the reader may have scrolled down).
  const shown = useRef<HTMLDivElement>(null);
  const wasOn = useRef(on);
  useEffect(() => {
    if (on && !wasOn.current) shown.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    wasOn.current = on;
  }, [on]);
  const reading = on && !paused && sets.length > 0;

  // Why it is not on, in the Install page's words (a refusal for a run only while one is going).
  const refused = !on && w?.state === 'refused' && w.reason !== 'offline' && (w.reason !== 'in_run' || !!state?.active_run);
  const stoppedWhy = !on && w?.state === 'stopped' ? (w.reason === 'timeout' ? 'Stopped after 10 minutes: watch again to see the current.' : w.reason === 'offline' && online ? 'It went offline while watched: it is back, watch again to see the current.' : null) : null;
  const note = !online ? (
    <p className={grey}>The device is offline: its current can be watched once it is back online.</p>
  ) : paused ? (
    <div className={amber}>
      A run is going here: the live current comes back when it ends.
      {runId && (
        <Link to={`${appBase(user, site)}/runs/${encodeURIComponent(runId)}`} className="mt-1 block font-semibold text-brand-600 dark:text-brand-400">
          Open the run ›
        </Link>
      )}
    </div>
  ) : on && !reading ? (
    <p className={grey}>Reading the current…</p>
  ) : reading ? (
    <div className="rounded-xl border-[1.5px] border-success-400 bg-white px-2 pt-1.5 pb-1 dark:border-success-500/50 dark:bg-gray-900">
      <p className="ml-0.5 text-[12.5px] font-semibold text-success-700 dark:text-success-400">Live current, now</p>
      <p className="mb-1 ml-0.5 text-[11.5px] text-gray-600 dark:text-gray-300">A reading about every second, last 20 s. Anyone here may stop it.</p>
      <LiveChart sets={sets} wires={wires} />
    </div>
  ) : null;
  // Another user's tail: nothing (its grey owner tag and no button say it; no noise for what you cannot do).
  if (other || (!note && !refused && !stoppedWhy)) return null;
  return (
    <div ref={shown} className="space-y-1.5">
      {note}
      {refused && (
        <p className={amber} title={w?.reason}>
          {w?.reason === 'in_run'
            ? 'A run is going here: the current cannot be watched now.'
            : w?.reason === 'not_allowed'
              ? 'This device is someone else’s tail: only its owner can watch it.'
              : 'The current cannot be watched now: try again in a moment.'}
        </p>
      )}
      {stoppedWhy && <p className="text-xs text-gray-600 dark:text-gray-300">{stoppedWhy}</p>}
    </div>
  );
}
