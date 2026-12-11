import { useMemo, useState, type ReactNode } from 'react';
import { phaseTag } from '../../app/explain';
import { PhaseChip } from '../../app/PhaseChip';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import type { DeviceView, DomainState } from '../../api/app';
import { chColor } from '../../app/channels';
import { SiteHeader } from '../../app/SiteHeader';
import { useSite } from '../../app/SiteLayout';
import { OwnerTag } from '../../app/CableEndCard';
import { DeviceIcon, type DeviceDot } from '../../app/DeviceIcon';
import { Sheet } from '../../app/Sheet';
import { useTokenRenewed } from '../../app/UserBar';
import { WatchTag } from '../../app/WatchTag';
import { appBase, who } from '../../app/results';
import { ConnLabel, fullWhen, shortWhen, SideBadge, Spinner } from '../../components/ui';
import { ampsText, MIN_CURRENT_A } from '../../app/current';

/** Under this a battery is low, as mapper-server's readiness says (LOW_BATTERY_PCT). */
const LOW_BATTERY = 20;
/** Under this a channel carries no current: the engine's min_amps (app/current.ts). */
const MIN_CURRENT = MIN_CURRENT_A;

type Filter = 'all' | 'online' | 'offline' | 'watching' | 'low';
const FILTERS: { k: Filter; label: string; dot?: string }[] = [
  { k: 'all', label: 'All' },
  { k: 'online', label: 'Online', dot: 'bg-success-500' },
  { k: 'offline', label: 'Offline', dot: 'bg-gray-400' },
  { k: 'watching', label: 'Watching', dot: 'bg-success-500' },
  { k: 'low', label: 'Low battery', dot: 'bg-warning-500' },
];

const low = (d: DeviceView) => d.battery_pct != null && d.battery_pct < LOW_BATTERY;
const keep: Record<Filter, (d: DeviceView) => boolean> = {
  all: () => true,
  online: (d) => d.online,
  offline: (d) => !d.online,
  watching: (d) => d.watched,
  low,
};
/** Names in natural order: CB-2 before CB-10. */
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
/** Offline first, then a low battery, then the rest; by name within. */
/** The dot on a device's icon. */
const dotOf = (d: DeviceView): DeviceDot => (!d.online ? 'offline' : low(d) ? 'low' : 'online');
const rank = (d: DeviceView) => (!d.online ? 0 : low(d) ? 1 : 2);

/** A channel in use with its current: live while watched, else the last report. */
interface Chan {
  ch: number;
  a: number | null;
  /** Its phase on a 2- or 3-phase end ("L1"), from the server. */
  l?: string | null;
}

/** One device as the page shows it: its cable ends (each with its channels), whose tail, its watch. */
interface Item {
  dev: DeviceView;
  ends: { id: string; name: string; phases?: number | null; chans: Chan[] }[];
  /** The device's own name (or MAC). */
  name: string;
  /** What the row is known by: its cable ends' names. */
  label: string;
  /** Another user's tail: their name (only they may watch it). */
  owner: string | null;
  chans: Chan[];
  watch: 'watching' | 'paused' | null;
}

function itemsOf(state: DomainState, user: string, watches: ReturnType<typeof useSite>['watches'], live: ReturnType<typeof useSite>['live']): Item[] {
  return state.devices.map((dev) => {
    const used = dev.channels.filter((c) => c.binding);
    const sets = dev.watched ? (live.get(dev.device_id) ?? []) : [];
    const last = sets.length ? sets[sets.length - 1].amps : null;
    const chans = used.map((c, i) => ({ ch: c.channel, a: last?.[i] ?? c.rms_a, end: c.binding?.cable_end_id }));
    const ends = state.cable_ends
      .filter((c) => c.device_id === dev.device_id)
      .map((c) => ({
        id: c.id,
        name: c.name,
        phases: c.phases,
        chans: chans.filter((x) => x.end === c.id).map((x) => ({ ...x, l: phaseTag(c.channels.find((k) => k.channel === x.ch)?.phase, c.phases) })),
      }))
      .sort((a, b) => byName(a.name, b.name));
    const w = watches.get(dev.device_id)?.state;
    const name = dev.name ?? dev.device_id;
    return {
      dev,
      ends,
      name,
      label: ends.length ? ends.map((e) => e.name).join(' / ') : name,
      owner: dev.side === 'tail' && dev.user && dev.user.id !== user ? who(dev.user) : null,
      // One cable end: its channels with their phases (L1…); else the device's.
      chans: ends.length === 1 ? ends[0].chans : chans,
      watch: dev.watched ? (w === 'paused' ? 'paused' : 'watching') : null,
    };
  });
}

/**
 * A site's devices (the Devices page): search by name, MAC or cable end, quick filters, heads then
 * tails (the ones that need a look first). A tap opens the device's sheet: how it is now, its
 * details, its current, and watch on / off over the site's WebSocket (heads and your own tails).
 */
export default function DevicesPage() {
  const { user = '', site = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const d = useSite();
  const base = appBase(user, site);
  const [q, setQ] = useState('');
  const filter = (params.get('f') ?? 'all') as Filter;
  const open = params.get('dev');
  useTokenRenewed(d.reconnect);

  const items = useMemo(() => (d.state ? itemsOf(d.state, user, d.watches, d.live) : []), [d.state, user, d.watches, d.live]);
  const needle = q.trim().toLowerCase();
  const found = needle ? items.filter((x) => [x.name, x.dev.device_id, ...x.ends.map((e) => e.name)].some((s) => s.toLowerCase().includes(needle))) : items;
  const shown = found.filter((x) => keep[filter](x.dev)).sort((a, b) => rank(a.dev) - rank(b.dev) || byName(a.label, b.label));
  const set = (k: string, v: string | null) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (v == null) n.delete(k);
        else n.set(k, v);
        return n;
      },
      { replace: k === 'f' },
    );
  const offline = items.filter((x) => !x.dev.online).length;
  const lowN = items.filter((x) => low(x.dev)).length;
  const picked = items.find((x) => x.dev.device_id === open);

  return (
    <div className="mx-auto max-w-xl pb-28">
      <SiteHeader user={user} site={site} back={{ to: base, label: 'Map' }} title="Devices" history={false} />
      {d.state && (
        <p className="-mt-2 mb-3 text-sm text-gray-500 dark:text-gray-400">
          {[`${items.length} device${items.length === 1 ? '' : 's'}`, offline ? `${offline} offline` : null, lowN ? `${lowN} low battery` : null].filter(Boolean).join(' · ')}
        </p>
      )}
      {!d.state && !d.blocked && <Spinner />}
      {d.state && (
        <>
          <div className="flex h-11 items-center gap-2 rounded-xl border-[1.5px] border-gray-200 bg-white px-3 focus-within:border-brand-500 dark:border-gray-700 dark:bg-gray-900">
            <span className="text-gray-400">⌕</span>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Name, MAC or cable end"
              aria-label="Search devices"
              className="min-w-0 flex-1 bg-transparent text-[15px] text-gray-900 outline-none placeholder:text-gray-400 dark:text-white"
            />
            {q && (
              <button type="button" aria-label="Clear" onClick={() => setQ('')} className="cursor-pointer px-1 text-gray-500 dark:text-gray-400">
                ✕
              </button>
            )}
          </div>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {FILTERS.map((f) => {
              const sel = f.k === filter;
              return (
                <button
                  key={f.k}
                  type="button"
                  onClick={() => set('f', f.k === 'all' ? null : f.k)}
                  className={[
                    'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border-[1.5px] px-3 text-[13px] font-semibold',
                    sel ? 'border-brand-600 bg-brand-600 text-white' : 'border-gray-200 bg-white text-gray-700 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200',
                  ].join(' ')}
                >
                  {f.dot && !sel && <span className={`size-2 rounded-full ${f.dot}`} />}
                  {f.label} <b className={sel ? 'text-white' : 'text-gray-900 dark:text-white'}>{found.filter((x) => keep[f.k](x.dev)).length}</b>
                </button>
              );
            })}
          </div>
          {shown.length === 0 && (
            <p className="my-6 text-center text-sm text-gray-500 dark:text-gray-400">
              {needle ? `No device matches "${q.trim()}".` : 'No device here.'}
              {needle && <br />}
              {needle && 'Search by name, MAC or cable end.'}
            </p>
          )}
          {(['head', 'tail'] as const).map((side) => {
            const list = shown.filter((x) => x.dev.side === side);
            if (!list.length) return null;
            return (
              <div key={side} className="mt-3.5">
                <div className="mb-1.5 text-sm font-bold text-gray-900 dark:text-white">
                  {side === 'head' ? 'Heads' : 'Tails'} <span className="font-medium text-gray-500 dark:text-gray-400">· {list.length}</span>
                </div>
                <div className="space-y-1.5">
                  {list.map((x) => (
                    <Row key={x.dev.device_id} x={x} user={user} picked={x.dev.device_id === open} onOpen={() => set('dev', x.dev.device_id)} />
                  ))}
                </div>
              </div>
            );
          })}
        </>
      )}
      {picked && <DeviceSheet x={picked} base={base} onClose={() => set('dev', null)} watch={d.watch} refused={d.watches.get(picked.dev.device_id)} activeRun={d.state?.active_run?.run_id ?? null} />}
    </div>
  );
}

/** Rule 5: ● Online / ● Offline (red: a device installed here that is off the network), and how long ago it was last seen. */
function Online({ dev }: { dev: DeviceView }) {
  return (
    <span className="inline-flex h-[22px] items-center gap-1.5">
      <ConnLabel online={dev.online} problem />
      {!dev.online && dev.last_status_at && (
        <span className="text-[11.5px] text-gray-500 dark:text-gray-400" title={fullWhen(dev.last_status_at)}>
          {shortWhen(dev.last_status_at)}
        </span>
      )}
    </span>
  );
}

function Battery({ dev }: { dev: DeviceView }) {
  if (dev.battery_pct == null) return null;
  return low(dev) ? (
    <span className="inline-flex h-[22px] items-center rounded-md border border-warning-400 bg-warning-100 px-1.5 text-[11.5px] font-semibold text-warning-700 dark:border-warning-500/50 dark:bg-warning-500/15 dark:text-warning-400">
      Battery {dev.battery_pct}% low
    </span>
  ) : (
    <span className="inline-flex h-[22px] items-center rounded-md bg-gray-100 px-1.5 text-[11.5px] font-semibold text-gray-700 dark:bg-gray-800 dark:text-gray-200">
      {dev.charging ? '⚡ ' : ''}Battery {dev.battery_pct}%
    </span>
  );
}

/** Currents per channel, each labelled in its channel's colour: "ch1 35.2 · ch2 35.1 A"; orange when one carries none. */
function Amps({ chans, end }: { chans: Chan[]; end?: string }) {
  if (!chans.some((c) => c.a != null)) return null;
  const none = chans.some((c) => c.a != null && c.a < MIN_CURRENT);
  return (
    <span
      className={[
        'inline-flex h-[22px] items-center gap-1 rounded-md px-1.5 text-[11.5px] font-semibold tabular-nums',
        none
          ? 'border border-warning-400 bg-warning-50 text-warning-700 dark:border-warning-500/50 dark:bg-warning-500/15 dark:text-warning-400'
          : 'bg-gray-100 text-gray-900 dark:bg-gray-800 dark:text-white',
      ].join(' ')}
    >
      {end && <span className="font-bold">{end}</span>}
      {chans.map((c, i) => (
        <span key={c.ch}>
          {i > 0 && <span className="text-gray-400"> · </span>}
          {c.l && <span className="font-normal text-gray-500 dark:text-gray-400">{c.l} </span>}
          <span style={{ color: chColor(c.ch) }}>ch{c.ch}</span> {c.a == null ? '—' : ampsText(c.a)}
        </span>
      ))}
      <span>A{none ? ' · no current' : ''}</span>
    </span>
  );
}

/** One device in the list: its cable end first (HEAD CB-1, the watch), the device under it, then online, battery, currents. */
function Row({ x, user, picked, onOpen }: { x: Item; user: string; picked: boolean; onOpen: () => void }) {
  const { dev } = x;
  const several = x.ends.length > 1;
  return (
    <button
      type="button"
      onClick={onOpen}
      data-dev={dev.device_id}
      className={[
        'block w-full cursor-pointer rounded-xl border-[1.5px] px-2.5 py-2 text-left',
        !dev.online
          ? 'border-gray-300 bg-gray-100 dark:border-gray-600 dark:bg-gray-800'
          : low(dev)
            ? 'border-warning-400 bg-warning-50 dark:border-warning-500/50 dark:bg-warning-500/10'
            : 'border-gray-200 bg-white hover:border-brand-400 dark:border-gray-700 dark:bg-gray-900',
        picked ? 'ring-2 ring-brand-500 ring-offset-1 dark:ring-offset-gray-900' : '',
      ].join(' ')}
    >
      <span className="flex items-start gap-2.5">
        <span className="pt-0.5">
          <DeviceIcon side={dev.side} dot={dotOf(dev)} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <SideBadge side={dev.side} />
            <b className="min-w-0 truncate text-[17px] leading-6 text-gray-900 dark:text-white">{x.label}</b>
            {x.ends.length === 1 && <PhaseChip phases={x.ends[0].phases} />}
            {/* Whose tail, as on the map: You (name) or their name. */}
            <span className="shrink-0">
              <OwnerTag end={dev} user={user} />
            </span>
            {x.watch && (
              <span className="ml-auto">
                <WatchTag state={x.watch} />
              </span>
            )}
          </span>
          <span className="mt-0.5 block truncate text-[12px] text-gray-500 dark:text-gray-400">
            Device {x.name} · <span className="font-mono">{dev.device_id.slice(-8)}</span>
          </span>
          <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <Online dev={dev} />
            <Battery dev={dev} />
            {dev.online && !several && <Amps chans={x.chans} />}
          </span>
          {/* One device on several cable ends: each end on its own line with its channels. */}
          {dev.online && several && (
            <span className="mt-1 flex flex-col items-start gap-1">
              {x.ends.map((e) => (
                <Amps key={e.id} chans={e.chans} end={e.name} />
              ))}
            </span>
          )}
        </span>
      </span>
    </button>
  );
}

/**
 * A device's sheet: one line of how it is now (in its state's colours), its details, its current
 * per channel (each second while watched), and what can be done: watch on / off (heads and your
 * own tails, online), open its run while one pauses its watch, or the map.
 */
function DeviceSheet({
  x,
  base,
  onClose,
  watch,
  refused,
  activeRun,
}: {
  x: Item;
  base: string;
  onClose: () => void;
  watch: (mac: string, on: boolean) => void;
  refused: { state: string; reason?: string; run_id?: string } | undefined;
  activeRun: string | null;
}) {
  const { dev } = x;
  const mayWatch = !x.owner && dev.online;
  const none = dev.online && x.chans.some((c) => c.a != null && c.a < MIN_CURRENT);
  const runId = x.watch === 'paused' ? (refused?.run_id ?? activeRun) : null;
  const [tone, line] = !dev.online
    ? (['off', `Offline${dev.last_status_at ? `, last seen ${shortWhen(dev.last_status_at)}` : ''}. Check it is on and in range; it comes back by itself.`] as const)
    : x.watch === 'paused'
      ? (['warn', 'Paused while a run uses it; the watch goes on after the run.'] as const)
      : x.watch === 'watching'
        ? (['ok', 'Watching: a reading about every second. Anyone here may stop it.'] as const)
        : none
          ? (['warn', `No current on a channel (under ${MIN_CURRENT} A): a run cannot match it until a load runs.`] as const)
          : (['ok', `Online${dev.last_status_at ? ` · last report ${shortWhen(dev.last_status_at)}` : ''}`] as const);
  const extra = [
    dev.online && low(dev) ? `Battery ${dev.battery_pct}%: charge it before the next run.` : null,
    x.owner ? `Only ${x.owner} can watch their tail.` : null,
    refused?.state === 'refused' ? `The watch was refused${refused.reason ? ` (${refused.reason.replace(/_/g, ' ')})` : ''}.` : null,
  ].filter(Boolean);
  const box = {
    ok: 'border-success-400 bg-success-50 text-success-700 dark:border-success-500/50 dark:bg-success-500/10 dark:text-success-400',
    warn: 'border-warning-400 bg-warning-50 text-warning-700 dark:border-warning-500/50 dark:bg-warning-500/10 dark:text-warning-400',
    off: 'border-gray-300 bg-gray-100 text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100',
  }[tone];
  const kv: [string, ReactNode][] = [
    ...(dev.side === 'tail' ? ([['Tail of', x.owner ?? 'You']] as [string, ReactNode][]) : []),
    ['Battery', dev.battery_pct == null ? '—' : <Battery key="b" dev={dev} />],
    ['Signal', dev.rssi_dbm == null || !dev.online ? '—' : `${dev.rssi_dbm} dBm`],
    [dev.online ? 'Last report' : 'Last seen', dev.last_status_at ? shortWhen(dev.last_status_at) : '—'],
  ];
  const mapTo = dev.side === 'tail' && x.ends.length === 1 ? `${base}?tail=${encodeURIComponent(x.ends[0].id)}` : base;
  const btn = 'flex h-12 items-center justify-center rounded-xl text-[15px] font-semibold';
  const primary = `${btn} flex-[1.4] bg-brand-600 text-white hover:bg-brand-700`;
  const secondary = `${btn} flex-1 cursor-pointer border-[1.5px] border-brand-500 bg-white text-brand-600 hover:bg-brand-50 dark:bg-gray-900 dark:text-brand-400`;
  // One channel's current; with its cable end's name when the device carries more than one.
  const cell = (c: Chan & { endName: string | null }) => {
    const lo = c.a != null && c.a < MIN_CURRENT;
    return (
      <div
        key={c.ch}
        className={[
          'rounded-lg border-[1.5px] px-2 py-1.5 text-[11.5px]',
          lo ? 'border-warning-400 bg-warning-50 dark:border-warning-500/50 dark:bg-warning-500/10' : 'border-gray-200 dark:border-gray-700',
        ].join(' ')}
      >
        <span className="flex items-center gap-1 text-gray-500 dark:text-gray-400">
          <span className="size-2 rounded-full" style={{ background: chColor(c.ch) }} />
          {c.endName && <b className="text-gray-900 dark:text-white">{c.endName}</b>}
          ch{c.ch}
        </span>
        <b className={['block text-base tabular-nums', lo ? 'text-warning-700 dark:text-warning-400' : 'text-gray-900 dark:text-white'].join(' ')}>{c.a == null ? '—' : `${ampsText(c.a)} A`}</b>
        {lo && <span className="text-warning-700 dark:text-warning-400">no current</span>}
      </div>
    );
  };

  return (
    <Sheet
      title={
        <span className="flex items-center gap-2">
          <DeviceIcon side={dev.side} dot={dotOf(dev)} size="lg" />
          <SideBadge side={dev.side} />
          {x.label}
        </span>
      }
      extra={x.watch ? <WatchTag state={x.watch} /> : undefined}
      onClose={onClose}
    >
      <div className="text-[13px] text-gray-500 dark:text-gray-400">
        Device {x.name} · <span className="font-mono">{dev.device_id}</span>
      </div>
      <div className={`mt-2.5 rounded-xl border-[1.5px] px-3 py-2 text-[13.5px] leading-snug ${box}`}>
        <b>{line}</b>
        {extra.map((e) => (
          <div key={e}>{e}</div>
        ))}
      </div>
      <dl className="mt-3 grid grid-cols-[100px_1fr] gap-x-3 gap-y-2 text-[13.5px]">
        {kv.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-gray-500 dark:text-gray-400">{k}</dt>
            <dd className="font-semibold text-gray-900 dark:text-white">{v}</dd>
          </div>
        ))}
      </dl>
      {dev.online && x.chans.some((c) => c.a != null) && (
        <div className="mt-3 grid grid-cols-3 gap-1.5">
          {x.ends.length > 1 ? x.ends.flatMap((e) => e.chans.map((c) => ({ ...c, endName: e.name }))).map(cell) : x.chans.map((c) => cell({ ...c, endName: null }))}
        </div>
      )}
      <div className="mt-4 flex gap-2">
        {mayWatch && x.watch ? (
          <button type="button" onClick={() => watch(dev.device_id, false)} className={secondary}>
            Stop watching
          </button>
        ) : !x.owner ? (
          <Link to={`${base}/install?mac=${encodeURIComponent(dev.device_id)}`} className={secondary}>
            Install settings
          </Link>
        ) : null}
        {mayWatch && !x.watch ? (
          <button type="button" onClick={() => watch(dev.device_id, true)} className={`${primary} cursor-pointer`}>
            ▶ Watch
          </button>
        ) : runId ? (
          <Link to={`${base}/runs/${encodeURIComponent(runId)}`} className={primary}>
            Open the run ›
          </Link>
        ) : (
          <Link to={mapTo} className={primary}>
            Open on map ›
          </Link>
        )}
      </div>
    </Sheet>
  );
}
