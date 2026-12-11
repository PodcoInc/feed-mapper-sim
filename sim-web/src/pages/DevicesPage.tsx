import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { deviceMatches } from '../app/deviceSearch';
import { CopyButton } from '../components/ui/CopyButton';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { errorText, sim } from '../api/client';
import type { Clamp, Site, SimDevice, SimErrors, Three, TraceEntry } from '../api/types';
import { lineOf, sameClamp } from '../app/clamps';
import { sideText } from '../app/cableEnd';
import { chColor } from '../app/channels';
import { useSim } from '../context/SimContext';
import { Badge, Button, Card, ConnLabel, ErrorBanner, inputClass, ScrollList, Spinner, Toggle, type Tone } from '../components/ui';
import { useConfirm } from '../components/ui/Confirm';
import { Section } from '../components/ui/Section';
import { arrow, EntryDetail, isProblem, summary, time } from '../trace/TraceDrawer';
import { SERIES_COLORS, Spark } from './sources/Scopes';

/**
 * Simulated devices (design §9): a tree on the left, by the site each is installed at, and the
 * chosen device on the right: power and connection, where its CTs are, faults to make it
 * misbehave, what it sent and received, and its measurement error.
 */

/** A MAC no real device has: 02 (locally administered), then "SI". */
function newMac(taken: Set<string>): string {
  for (;;) {
    const b = Array.from(crypto.getRandomValues(new Uint8Array(3)), (x) => x.toString(16).padStart(2, '0').toUpperCase());
    const mac = `02-53-49-${b.join('-')}`;
    if (!taken.has(mac)) return mac;
  }
}

const STATE: Record<SimDevice['state'], { label: string; tone: Tone; dot: string; hint: string }> = {
  off: { label: 'Off', tone: 'gray', dot: 'bg-gray-400', hint: 'Powered off: not connected and not reconnecting' },
  joining: { label: 'Joining', tone: 'warning', dot: 'bg-warning-500', hint: 'Connecting without a token to ask to join' },
  awaiting_approval: { label: 'Waiting for approval', tone: 'warning', dot: 'bg-warning-500', hint: 'Asked to join; approve it in the portal' },
  rejected: { label: 'Rejected', tone: 'error', dot: 'bg-error-500', hint: 'An admin rejected it; it asks again in 10 minutes' },
  refused: { label: 'Refused', tone: 'error', dot: 'bg-error-500', hint: 'Refused: too many devices waiting for approval from this address; it tries again every 30 s' },
  connecting: { label: 'Connecting', tone: 'warning', dot: 'bg-warning-500', hint: 'Connecting with its token' },
  online: { label: 'Online', tone: 'success', dot: 'bg-success-500', hint: 'Connected' },
  offline: {
    label: 'Offline',
    tone: 'error',
    dot: 'bg-error-500',
    hint: 'Dropped, and off the network for now (as when its Wi-Fi is lost): a capture it is making goes on and is uploaded once it is back',
  },
};

/** How long a drop keeps it off the network: these, a time of one's own (s), or until reconnected. */
const DROP_TIMES = [1, 2, 3, 4, 5, 10, 30];
const MANUAL = -1;
const CUSTOM = -2;

const stateOf = (d: SimDevice) => (d.power ? STATE[d.state] : STATE.off);

const PHASE: Record<SimDevice['phase'], string> = { idle: '', prepared: 'Prepared', capturing: 'Capturing', uploading: 'Uploading' };

/** The steps a device goes through to be online. */
const STEPS: { label: string; states: SimDevice['state'][] }[] = [
  { label: 'Joining', states: ['joining', 'refused'] },
  { label: 'Waiting for approval', states: ['awaiting_approval', 'rejected'] },
  { label: 'Connecting', states: ['connecting', 'offline'] },
  { label: 'Online', states: ['online'] },
];

/**
 * Every fault, by when it happens, with what it does; the late ones take a delay (s); `fails`: the
 * run fails with it (mapper-server cannot do without that device's part).
 */
const FAULTS: { stage: string; note?: string; list: [string, string, boolean?, string?][] }[] = [
  {
    stage: 'CT settings (ct_config)',
    note: 'Happens when the CT settings change (an install, a CT change), not in a run.',
    list: [
      ['no_ct_ack', 'does not answer'],
      ['refuse_ct', 'refuses the CT range'],
      ['late_ct_ack', 'answers after', true],
    ],
  },
  {
    stage: 'Prepare (capture_prepare)',
    list: [
      ['no_prepare_ack', 'does not answer'],
      ['prepare_busy', 'busy, try again'],
      ['prepare_fail', 'storage full', false, 'fails the run'],
      ['late_prepare_ack', 'answers after', true],
    ],
  },
  {
    stage: 'Capture (capture_start)',
    list: [
      ['no_start', 'never starts', false, 'fails the run'],
      ['no_capture_started', 'records, its reply lost', false, 'fails the run'],
      ['fail', 'fails: busy', false, 'fails the run'],
      ['lost_config', 'its settings were lost', false, 'fails the run'],
      ['late', 'starts after', true, 'fails the run from 2 s: mapper-server waits 2 s for each start'],
      ['wrong_clock', 'first-sample time 10 s off'],
    ],
  },
  {
    stage: 'Upload',
    list: [
      ['no_upload', 'records, never uploads', false, 'fails the run'],
      ['bad_crc', 'first try corrupt'],
      ['lost_upload_ok', 'upload_ok lost: sends again'],
      ['drop_mid_upload', 'drops halfway: sends again'],
      ['late_upload', 'uploads after', true],
      ['missing_chunk', 'first try misses a chunk'],
    ],
  },
];

/** The site a device is installed at ('' if none). */
const siteOf = (d: SimDevice) => d.assigned.find(Boolean)?.site ?? '';
/** Its name is the portal's (given when approved): the MAC until then. */
const nameOf = (d: SimDevice) => d.name || d.mac;
/** Not approved yet: no token, or asking to join. */
const unapproved = (d: SimDevice) => !d.has_token || ['joining', 'awaiting_approval', 'rejected', 'refused'].includes(d.state);
const NAME_IT = 'Waiting for approval · name it in the portal';
/** The side of the cable end a device is installed on, or null when it is on none. */
const sideOf = (d: SimDevice, sites: Site[]) => {
  const a = d.assigned.find(Boolean);
  return a ? (sites.find((s) => s.external_id === a.site)?.terminals.find((t) => t.id === a.terminal)?.side ?? null) : null;
};
/** A channel as everywhere: "● chN" in its colour. */
const Ch = ({ n }: { n: number }) => (
  <span className="font-semibold whitespace-nowrap" style={{ color: chColor(n) }}>
    ● ch{n}
  </span>
);

export default function DevicesPage() {
  const { devices, devicesLoaded } = useSim();
  // The last New device's result, in a dialog over the page until OK (Escape or the backdrop too).
  const [created, setCreated] = useState<Created | null>(null);
  const [params, setParams] = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [sites, setSites] = useState<Site[]>([]);
  useEffect(() => {
    sim.sites().then(setSites).catch(() => setSites([]));
  }, []);
  const list = useMemo(() => [...devices.values()].sort((a, b) => nameOf(a).localeCompare(nameOf(b))), [devices]);
  const adding = params.get('new') !== null;
  const chosen = devices.get(params.get('d') ?? '') ?? list[0];

  return (
    <div className="space-y-4">
      {/* As the portal's title bars: the title and a count, the button at the right, what it is below. */}
      <div>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold text-gray-900 dark:text-white">
            Devices{(devicesLoaded ? devices.size : null) != null ? <span className="ml-2 text-base font-normal text-gray-500 dark:text-gray-400">{(devicesLoaded ? devices.size : null)}</span> : null}
          </h1>
          <Button className="ml-auto" onClick={() => setParams({ new: '' })}>
            + New device
          </Button>
        </div>
        <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">Simulated Feed Mapper devices: each connects to mapper-server as a real one would.</p>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {created && (
        <CreatedDialog
          r={created}
          onClose={() => {
            const first = created.macs.find((_, i) => created.states[i].k === 'made');
            setCreated(null);
            if (first) setParams({ d: first });
          }}
        />
      )}
      {!devicesLoaded ? (
        <Spinner />
      ) : (
        // One column on a phone (nothing wider than the screen), list + detail from lg.
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[290px_minmax(0,1fr)]">
          <Tree list={list} sites={sites} chosen={adding ? undefined : chosen?.mac} onChoose={(mac) => setParams({ d: mac })} />
          {adding ? (
            <NewDevice
              taken={new Set(devices.keys())}
              onCancel={() => setParams(chosen ? { d: chosen.mac } : {})}
              onCreated={(r) => {
                setCreated(r);
                setParams(chosen ? { d: chosen.mac } : {});
              }}
              onError={setError}
            />
          ) : chosen ? (
            <Detail key={chosen.mac} d={chosen} sites={sites} onError={setError} onDeleted={() => setParams({})} />
          ) : (
            <EmptyState title="No simulated devices yet" description="Make one with + New device: it connects to mapper-server as a real device would." />
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The devices by site: those waiting for approval first (they need the portal), then each site's
 * installed ones, then those not installed anywhere.
 */
function Tree({ list, sites, chosen, onChoose }: { list: SimDevice[]; sites: Site[]; chosen?: string; onChoose: (mac: string) => void }) {
  const [q, setQ] = useState('');
  // The list's own scroll box (from lg), to bring the chosen row into view inside it.
  const listRef = useRef<HTMLDivElement>(null);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const shown = list.filter((d) => deviceMatches(q, d));
  // Waiting for an admin, and those an admin rejected (they ask again by themselves), apart.
  const waiting = (d: SimDevice) => d.power && d.state === 'awaiting_approval';
  const rejected = (d: SimDevice) => d.power && d.state === 'rejected';
  const refused = (d: SimDevice) => d.power && d.state === 'refused';
  const groups: { key: string; title: string; hint?: string; items: SimDevice[] }[] = [];
  const need = shown.filter(waiting);
  if (need.length) groups.push({ key: '!', title: 'Needs approval', items: need });
  const turnedDown = shown.filter(rejected);
  if (turnedDown.length)
    groups.push({ key: '!r', title: 'Rejected', hint: 'An admin rejected it in the portal; it asks again in 10 minutes', items: turnedDown });
  const turnedAway = shown.filter(refused);
  if (turnedAway.length) groups.push({ key: '!f', title: 'Refused', hint: 'Refused: too many devices waiting for approval from this address; it tries again every 30 s', items: turnedAway });
  const rest = shown.filter((d) => !waiting(d) && !rejected(d) && !refused(d));
  const siteIds = [...new Set(rest.map(siteOf).filter(Boolean))].sort();
  for (const id of siteIds) {
    const name = sites.find((s) => s.external_id === id)?.name;
    groups.push({ key: id, title: name || id, hint: `Site ${id}`, items: rest.filter((d) => siteOf(d) === id) });
  }
  const none = rest.filter((d) => !siteOf(d));
  if (none.length) groups.push({ key: '', title: 'Not assigned', items: none });
  // The chosen device (a link's ?d= too) is shown: its group open, its row scrolled to.
  const chosenGroup = groups.find((g) => g.items.some((d) => d.mac === chosen))?.key;
  useEffect(() => {
    if (!chosen || chosenGroup === undefined) return;
    setClosed((c) => {
      if (!c.has(chosenGroup)) return c;
      const n = new Set(c);
      n.delete(chosenGroup);
      return n;
    });
    // Out of sight: brought to the middle. From lg the list is its own scroll column, so only the
    // list scrolls (the detail pane stays where it is); on a phone the page does.
    requestAnimationFrame(() => {
      const row = document.getElementById(`dev-${chosen}`);
      const box = listRef.current;
      if (!row) return;
      if (box && box.scrollHeight > box.clientHeight) {
        const top = row.offsetTop;
        if (top < box.scrollTop || top + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top - box.clientHeight / 2;
        return;
      }
      const r = row.getBoundingClientRect();
      if (r.top < 80 || r.bottom > window.innerHeight - 60) row.scrollIntoView({ block: 'center' });
    });
  }, [chosen, chosenGroup]);
  const toggle = (k: string) =>
    setClosed((c) => {
      const n = new Set(c);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  return (
    // Its own scroll column (the search stays put), kept in view beside the detail pane.
    <ScrollList
      scrollRef={listRef}
      head={
        <div className="p-2.5">
          <input className={`${inputClass} w-full`} placeholder="Search name or MAC" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      }
    >
      {groups.length === 0 && <p className="p-4 text-sm text-gray-500 dark:text-gray-400">No devices{q ? ' match' : ''}.</p>}
      {groups.map((g) => (
        <div key={g.key} className="border-b border-gray-100 last:border-b-0 dark:border-gray-800">
          <button
            type="button"
            onClick={() => toggle(g.key)}
            title={g.hint}
            className={[
              'flex w-full cursor-pointer items-center gap-1.5 bg-gray-50 px-3 py-1.5 text-left text-[13px] font-semibold dark:bg-white/[0.03]',
              g.key === '!' ? 'text-warning-600 dark:text-warning-400' : g.key === '!r' || g.key === '!f' ? 'text-error-600 dark:text-error-400' : g.key ? 'text-gray-900 dark:text-white' : 'text-sky-600 dark:text-sky-400',
            ].join(' ')}
          >
            <span className={['transition-transform', closed.has(g.key) ? '' : 'rotate-90'].join(' ')}>▸</span>
            <span className="truncate">{g.title}</span>
            <span className="ml-auto text-xs font-medium text-gray-500 dark:text-gray-400">{g.items.length}</span>
          </button>
          {(g.key === '!r' || g.key === '!f') && !closed.has(g.key) && <p className="px-3 pt-1 text-[11px] text-gray-600 dark:text-gray-300">{g.hint}</p>}
          {!closed.has(g.key) &&
            g.items.map((d) => {
              const st = stateOf(d);
              const side = sideOf(d, sites);
              const cts = d.assigned.filter(Boolean).length;
              return (
                <button
                  key={d.mac}
                  id={`dev-${d.mac}`}
                  type="button"
                  onClick={() => onChoose(d.mac)}
                  className={[
                    'grid w-full cursor-pointer grid-cols-[8px_minmax(0,1fr)_auto] items-center gap-x-2 border-x-[3px] border-transparent py-1.5 pr-3 pl-[17px] text-left',
                    // Its cable end's side, as the cards: a blue bar on the left for a head, orange on the right for a tail.
                    side === 'head' ? '!border-l-brand-500' : side === 'tail' ? '!border-r-warning-500' : '',
                    d.mac === chosen ? 'bg-brand-100 dark:bg-brand-500/25' : 'hover:bg-gray-50 dark:hover:bg-gray-800/50',
                  ].join(' ')}
                >
                  <span className={`row-span-2 h-2 w-2 rounded-full ${st.dot}`} title={st.label} />
                  <span className={['truncate text-sm', d.mac === chosen ? 'font-semibold text-brand-700 dark:text-white' : 'font-medium'].join(' ')}>{nameOf(d)}</span>
                  <span className="row-span-2 flex flex-col items-end gap-0.5 text-[11px] text-gray-500 dark:text-gray-400">
                    <Battery pct={d.battery} />
                    {d.phase !== 'idle' && d.power ? <Badge tone="brand">{PHASE[d.phase].toLowerCase()}</Badge> : <span>{!d.power ? 'off' : cts ? `${cts} CT` : 'no CT'}</span>}
                  </span>
                  {d.name ? (
                    <span className="truncate font-mono text-[11px] text-gray-500 dark:text-gray-400">{d.mac}</span>
                  ) : (
                    <span className="truncate text-[11px] text-warning-700 dark:text-warning-400">{unapproved(d) ? NAME_IT : ''}</span>
                  )}
                </button>
              );
            })}
        </div>
      ))}
    </ScrollList>
  );
}

function Battery({ pct }: { pct: number }) {
  const low = pct < 20;
  return (
    <span className={['inline-flex items-center gap-1', low ? 'text-error-600 dark:text-error-400' : ''].join(' ')} title={low ? 'Battery low' : 'Battery'}>
      <span className={['relative inline-block h-2 w-4 rounded-[2px] border', low ? 'border-error-500' : 'border-gray-400'].join(' ')}>
        <span className={['absolute inset-y-px left-px rounded-[1px]', low ? 'bg-error-500' : 'bg-gray-400'].join(' ')} style={{ width: `${Math.round((pct / 100) * 12)}px` }} />
      </span>
      {pct}%
    </span>
  );
}

/** How many can be made in one go: up to 20 (mapper-server lets 64 wait from one address; approve before adding more). */
const BATCH_SIZES = [1, 2, 5, 10, 15, 20];

/** A MAC typed or made, in the device's form (02-53-49-AB-CD-EF), for comparing. */
const normMac = (m: string) => m.trim().toUpperCase().replace(/:/g, '-');

type RowState = { k: 'waiting' } | { k: 'made' } | { k: 'failed'; why: string };

/** A New device's result: each MAC and how it went. */
interface Created {
  macs: string[];
  states: RowState[];
}

/** A row's state in words: waiting, made, or why not. */
function stateWord(s: RowState | undefined) {
  return !s ? null : s.k === 'waiting' ? (
    <span className="text-xs text-gray-500 dark:text-gray-400">waiting</span>
  ) : s.k === 'made' ? (
    <span className="text-xs font-semibold text-success-700 dark:text-success-400">✓ made</span>
  ) : (
    <span className="text-xs font-semibold text-error-700 dark:text-error-400" title={s.why}>
      ✕ {s.why}
    </span>
  );
}

/**
 * The result of New device, over the page: how many were made and where to approve them (the portal's
 * Device approvals), every MAC with ✓ made or ✕ why, OK. OK, Escape or the backdrop closes it.
 */
function CreatedDialog({ r, onClose }: { r: Created; onClose: () => void }) {
  const { me } = useSim();
  const made = r.macs.filter((_, i) => r.states[i].k === 'made');
  const failedN = r.macs.length - made.length;
  return (
    <Modal open title={made.length === 1 && r.macs.length === 1 ? 'Device created' : made.length ? 'Devices created' : 'No device created'} onClose={onClose} wide={r.macs.length > 1}>
      <p className={`text-sm font-semibold ${made.length ? 'text-success-700 dark:text-success-400' : 'text-error-700 dark:text-error-400'}`}>
        {made.length ? (
          <>
            Created {made.length} device{made.length === 1 ? '' : 's'}
            {failedN ? ` of ${r.macs.length}` : ''}:{' '}
            {me?.portal_url ? (
              <a href={`${me.portal_url.replace(/\/$/, '')}/device-approvals`} target="_blank" rel="noreferrer" className="underline">
                approve {made.length === 1 ? 'it' : 'them'} in the portal ›
              </a>
            ) : (
              <>approve {made.length === 1 ? 'it' : 'them'} in the portal.</>
            )}
          </>
        ) : (
          <>None made.</>
        )}
      </p>
      {failedN > 0 && <p className="mt-0.5 text-sm text-error-700 dark:text-error-400">{failedN} not made: see why on {failedN === 1 ? 'its row' : 'their rows'}.</p>}
      <ol className={`mt-3 grid max-h-[50vh] gap-x-4 gap-y-1 overflow-y-auto ${r.macs.length > 1 ? 'sm:grid-cols-2' : ''}`}>
        {r.macs.map((m, i) => (
          <li key={i} className="flex items-center gap-2 text-sm text-gray-800 dark:text-gray-100">
            <span className="w-6 shrink-0 text-right text-xs text-gray-500 dark:text-gray-400">{i + 1}.</span>
            <span className="font-mono">{m}</span>
            <span className="min-w-0">{stateWord(r.states[i])}</span>
          </li>
        ))}
      </ol>
      <div className="mt-4 flex justify-end">
        <Button onClick={onClose} autoFocus>
          OK
        </Button>
      </div>
    </Modal>
  );
}

function NewDevice({
  taken,
  onCancel,
  onCreated,
  onError,
}: {
  taken: Set<string>;
  onCancel: () => void;
  /** After Create: every MAC and how it went (the page shows it in a dialog). */
  onCreated: (r: Created) => void;
  onError: (e: string | null) => void;
}) {
  const { putDevice } = useSim();
  // Each device's MAC, shown: a new one at once (↻ makes another; one typed or pasted is used as it is).
  // Several: every MAC listed, each with its own ↻, checked for repeats before Create; made one after
  // another (one create call each), each row saying how it went.
  const [macs, setMacs] = useState<string[]>(() => [newMac(taken)]);
  const [states, setStates] = useState<RowState[] | null>(null);
  const [busy, setBusy] = useState(false);
  const n = macs.length;
  const fresh = (list: string[]) => newMac(new Set([...taken, ...list.map(normMac)]));
  const setCount = (k: number) =>
    setMacs((list) => {
      const out = list.slice(0, k);
      while (out.length < k) out.push(fresh(out));
      return out;
    });
  const setAt = (i: number, v: string) => setMacs((list) => list.map((m, j) => (j === i ? v : m)));
  // Repeats: among the list, or a device the simulator already has.
  const dup = macs.map((m, i) => {
    const v = normMac(m);
    return !!v && (macs.findIndex((x) => normMac(x) === v) !== i || taken.has(v));
  });
  const anyDup = dup.some(Boolean);
  const create = async () => {
    const list = macs.map((m) => m.trim() || fresh(macs));
    setMacs(list);
    if (anyDup) return;
    setBusy(true);
    onError(null);
    const st: RowState[] = list.map(() => ({ k: 'waiting' }));
    setStates([...st]);
    const made: string[] = [];
    const failed: string[] = [];
    for (let i = 0; i < list.length; i++) {
      try {
        const d = await sim.createDevice({ mac: list[i] });
        putDevice(d);
        made.push(d.mac);
        st[i] = { k: 'made' };
      } catch (e) {
        const why = errorText(e);
        failed.push(`${list[i]}: ${why}`);
        st[i] = { k: 'failed', why };
      }
      setStates([...st]);
    }
    setBusy(false);
    // The result: every MAC and how it went, in a dialog over the page until OK.
    onCreated({ macs: list, states: [...st] });
  };
  const reroll = (
    i: number,
  ) => (
    <button
      type="button"
      disabled={busy}
      onClick={() => setAt(i, fresh(macs.filter((_, j) => j !== i)))}
      title="A new MAC"
      aria-label={`A new MAC for device ${i + 1}`}
      className="grid shrink-0 cursor-pointer place-items-center self-stretch rounded-lg border px-2.5 border-gray-300 bg-white text-base text-gray-700 hover:bg-gray-50 disabled:cursor-default dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800"
    >
      ↻
    </button>
  );
  return (
    <Card header={<span className="font-medium">New device</span>}>
      <p className="mb-3 text-sm text-gray-500 dark:text-gray-400">
        Like a device from the factory, it has only its MAC. It connects to mapper-server at once and asks to join: approve it in the portal, where it gets its name, then install it in the app. Its CTs read nothing until then.
      </p>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-300">
            How many
            <select className={`${inputClass} w-24`} value={n} disabled={busy} onChange={(e) => setCount(Number(e.target.value))} aria-label="How many devices">
              {BATCH_SIZES.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
          {n === 1 && (
            <label className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-300">
              MAC
              <span className="flex items-center gap-1.5">
                <input
                  className={`${inputClass} w-52 font-mono`}
                  value={macs[0]}
                  onChange={(e) => setAt(0, e.target.value)}
                  onBlur={() => !macs[0].trim() && setAt(0, fresh([]))}
                  aria-label="MAC"
                />
                {reroll(0)}
              </span>
            </label>
          )}
          <Button type="submit" loading={busy} disabled={anyDup}>
            {busy && n > 1 ? `Creating ${states?.filter((x) => x.k !== 'waiting').length ?? 0} / ${n}…` : n > 1 ? `Create ${n}` : 'Create'}
          </Button>
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        </div>
        {n > 1 && (
          <>
            <p className="text-xs text-gray-600 dark:text-gray-300">Up to 20 at a time; approve them in the portal before adding more (mapper-server lets up to 64 devices wait from one address).</p>
            <ol className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
              {macs.map((m, i) => (
                <li key={i} className="flex items-center gap-1.5">
                  <span className="w-6 shrink-0 text-right text-xs text-gray-500 dark:text-gray-400">{i + 1}.</span>
                  <input
                    className={`${inputClass} min-w-0 flex-1 font-mono ${dup[i] ? '!border-error-500 !ring-error-500' : ''}`}
                    value={m}
                    disabled={busy}
                    onChange={(e) => setAt(i, e.target.value)}
                    aria-label={`MAC of device ${i + 1}`}
                  />
                  {reroll(i)}
                  <span className="w-28 shrink-0 truncate">{dup[i] ? <span className="text-xs font-semibold text-error-700 dark:text-error-400">already used</span> : stateWord(states?.[i])}</span>
                </li>
              ))}
            </ol>
            {anyDup && <p className="text-xs font-semibold text-error-700 dark:text-error-400">Some MACs repeat or are already a device here: change them (↻) before Create.</p>}
          </>
        )}
      </form>
    </Card>
  );
}

function Detail({ d, sites, onError, onDeleted }: { d: SimDevice; sites: Site[]; onError: (e: string | null) => void; onDeleted: () => void }) {
  const confirm = useConfirm();
  const { putDevice, dropDevice, me } = useSim();
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (what: string, fn: () => Promise<SimDevice | void>) => {
    setBusy(what);
    onError(null);
    try {
      const r = await fn();
      if (r) putDevice(r);
    } catch (e) {
      onError(`${nameOf(d)}: ${errorText(e)}`);
    } finally {
      setBusy(null);
    }
  };
  const st = stateOf(d);
  const wrong = [0, 1, 2].filter((i) => (d.clamps[i] || d.assigned[i]) && !sameClamp(d.clamps[i], d.assigned[i]));
  const step = d.power ? STEPS.findIndex((s) => s.states.includes(d.state)) : -1;

  return (
    <Card
      header={
        <div className="flex flex-wrap items-center gap-2">
          <span className={`h-2.5 w-2.5 rounded-full ${st.dot}`} />
          {/* Its name is the portal's: given when it is approved, renamed there. */}
          <b className="px-1.5 text-base font-semibold text-gray-900 dark:text-white" title={d.name ? 'Its name in the portal' : undefined}>
            {d.name ?? <span className="font-mono">{d.mac}</span>}
          </b>
          <span className="flex items-center gap-1 font-mono text-xs text-gray-500 dark:text-gray-400">
            {d.name && d.mac}
            {/* To paste it in the portal, as the portal's ids have. */}
            <CopyButton text={d.mac} label="Copy MAC" />
          </span>
          {/* The tag beside it says it waits for approval. */}
          {!d.name && unapproved(d) && <span className="text-xs font-medium text-warning-700 dark:text-warning-400">Name it in the portal</span>}
          {/* Rule 5: online or offline as ● Online / ● Offline; the simulator's other states (off,
              joining, waiting for approval…) stay as a tag, they say what the device is doing. */}
          {d.power && (d.state === 'online' || d.state === 'offline') ? (
            <span title={st.hint}>
              <ConnLabel online={d.state === 'online'} problem />
            </span>
          ) : (
            <Badge tone={st.tone} title={st.hint}>
              {st.label}
            </Badge>
          )}
          {d.power && d.phase !== 'idle' && <Badge tone="brand">{PHASE[d.phase]}</Badge>}
          {d.power && d.watched && (
            <Badge tone="violet" title="Someone watches its live current">
              Watched · {d.watch_cycles} cycles
            </Badge>
          )}
          <span className="ml-auto flex items-center gap-3">
            {me && d.has_token && (
              <a className="text-sm text-brand-600 hover:underline dark:text-brand-400" href={`${me.portal_url}/devices/${encodeURIComponent(d.mac)}`} target="_blank" rel="noreferrer">
                Portal ↗
              </a>
            )}
            <Button
              variant="destructive"
              size="sm"
              loading={busy === 'delete'}
              onClick={async () => {
                if (!(await confirm({ title: `Delete the simulated device ${nameOf(d)}?`, message: 'Its record on mapper-server stays.', confirm: 'Delete', danger: true }))) return;
                void act('delete', async () => {
                  await sim.deleteDevice(d.mac);
                  dropDevice(d.mac);
                  onDeleted();
                });
              }}
            >
              Delete
            </Button>
          </span>
        </div>
      }
    >
      <div className="space-y-3">
        {d.power && d.state === 'awaiting_approval' && (
          <p className="rounded-lg bg-warning-50 px-3 py-2 text-sm text-warning-700 dark:bg-warning-500/10 dark:text-warning-400">
            Asked to join mapper-server.{' '}
            {me && (
              <a className="font-medium underline" href={`${me.portal_url}/device-approvals`} target="_blank" rel="noreferrer">
                Approve it in the portal
              </a>
            )}
            ; until then it cannot be installed.
          </p>
        )}
        {wrong.length > 0 && (
          <p className="rounded-lg bg-warning-50 px-3 py-1.5 text-sm text-warning-700 dark:bg-warning-500/10 dark:text-warning-400">
            {wrong.map((i) => `ch${i + 1}`).join(', ')}: not clamped where the app says: runs compare {wrong.length > 1 ? 'them' : 'it'} as if {wrong.length > 1 ? 'they were' : 'it were'} on the assigned
            conductor.
          </p>
        )}
        {(d.warnings ?? [])
          .filter((w) => !/no cable end|carries nothing|is off/.test(w) || !wrong.length)
          .map((w) => (
            <p key={w} className="rounded-lg bg-warning-50 px-3 py-1.5 text-sm text-warning-700 dark:bg-warning-500/10 dark:text-warning-400">
              {w}
            </p>
          ))}

        <Section n={1} title="Power and connection">
          <div className="space-y-2.5 text-sm">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <span className="flex w-32 items-center gap-2">
                <Toggle on={d.power} label={d.power ? 'Power off' : 'Power on'} disabled={busy === 'power'} onChange={(on) => void act('power', () => sim.power(d.mac, on))} />
                {d.power ? 'Power on' : 'Power off'}
              </span>
              <DropControl d={d} busy={busy} act={act} />
              <NumberInput label="Battery %" value={d.battery} min={0} max={100} step={1} onSave={(battery) => act('battery', () => sim.updateDevice(d.mac, { battery }))} />
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <span className="w-32 text-gray-700 dark:text-gray-200">Network</span>
              <span className="flex flex-wrap items-center gap-1 text-xs text-gray-500 dark:text-gray-400" title={st.hint}>
                {STEPS.map((s, i) => (
                  <span key={s.label} className="flex items-center gap-1">
                    {i > 0 && <span>→</span>}
                    <span
                      className={[
                        'rounded-full border px-2 py-0.5',
                        i === step
                          ? d.state === 'rejected' || d.state === 'refused' || d.state === 'offline'
                            ? 'border-error-500 text-error-600 dark:text-error-400'
                            : 'border-success-500 bg-success-50 text-success-700 dark:bg-success-500/10 dark:text-success-400'
                          : i < step
                            ? 'border-gray-400 text-gray-700 dark:border-gray-500 dark:text-gray-200'
                            : 'border-gray-300 text-gray-500 dark:border-gray-700 dark:text-gray-400',
                      ].join(' ')}
                    >
                      {i === 0 && d.state === 'refused' ? 'Refused' : i === 1 && d.state === 'rejected' ? 'Rejected' : i === 2 && d.state === 'offline' ? 'Offline' : s.label}
                    </span>
                  </span>
                ))}
              </span>
            </div>
          </div>
        </Section>

        <CtSection d={d} sites={sites} busy={busy} act={act} />

        <Section n={3} title="Faults" right={<span className="text-xs font-normal text-gray-500 dark:text-gray-400">each happens once, at the next message it concerns</span>}>
          <div className="space-y-1.5">
            {FAULTS.map((g) => (
              // The stage above its faults on a phone, beside them from sm (nothing wider than the screen).
              <div key={g.stage} className="flex flex-col gap-1 sm:flex-row sm:gap-2">
                <span className="shrink-0 pt-1.5 text-xs text-gray-500 sm:w-44 dark:text-gray-400">
                  {g.stage}
                  {g.note && <span className="mt-0.5 block text-[11px] text-gray-600 dark:text-gray-300">{g.note}</span>}
                </span>
                <div className="flex min-w-0 flex-wrap gap-1.5">
                  {g.list.map(([f, says, delayed, fails]) => (
                    <FaultButton key={f} kind={f} says={says} fails={fails} delayed={Boolean(delayed)} onQueue={(delayS) => void act('fault', () => sim.pushFault(d.mac, f, delayS))} />
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-gray-500 dark:text-gray-400">Queued:</span>
            {d.faults.length === 0 && <span className="text-gray-500 dark:text-gray-400">none</span>}
            {d.faults.map((f, i) => (
              <span key={`${f.kind}-${i}`} className="inline-flex items-center gap-1 rounded-full bg-warning-50 px-2 py-0.5 font-mono text-warning-700 dark:bg-warning-500/10 dark:text-warning-400">
                {f.kind}
                {f.delay_s ? ` ${Math.round(f.delay_s * 10) / 10} s` : ''}
                <button type="button" className="cursor-pointer" title="Remove" onClick={() => void act('fault', () => sim.removeFault(d.mac, i))}>
                  ✕
                </button>
              </span>
            ))}
            {d.faults.length > 1 && (
              <Button variant="ghost" size="xs" onClick={() => void act('fault', () => sim.clearFaults(d.mac))}>
                Clear all
              </Button>
            )}
          </div>
        </Section>

        <Activity d={d} />

        <ErrorsSection d={d} save={(errors) => act('errors', () => sim.updateDevice(d.mac, { errors }))} />
      </div>
    </Card>
  );
}

/** A fault to queue; a late one with its delay (s, tenths allowed) beside it, queued with it. */
function FaultButton({ kind, says, fails, delayed, onQueue }: { kind: string; says: string; fails?: string; delayed: boolean; onQueue: (delayS?: number) => void }) {
  const [delay, setDelay] = useState('1.5');
  const v = Number(delay);
  const ok = !delayed || (delay.trim() !== '' && Number.isFinite(v) && v >= 0.1 && v <= 60);
  return (
    <span className={['flex items-stretch overflow-hidden rounded-lg border text-xs', ok ? 'border-gray-400 hover:border-brand-500 dark:border-gray-600' : 'border-error-500'].join(' ')}>
      <button type="button" disabled={!ok} onClick={() => onQueue(delayed ? v : undefined)} className="cursor-pointer px-2.5 py-1 text-left disabled:cursor-not-allowed">
        <span className="font-mono">{kind}</span>
        <span className="block text-[11px] text-gray-500 dark:text-gray-400">{says}</span>
        {fails && <span className="block max-w-44 text-[11px] font-medium text-error-600 dark:text-error-400">{fails}</span>}
      </button>
      {delayed && (
        <label className="flex items-center gap-1 border-l border-gray-300 px-2 text-[11px] text-gray-500 dark:border-gray-700 dark:text-gray-400" title="Seconds, 0.1–60">
          <input
            type="number"
            min={0.1}
            max={60}
            step={0.1}
            value={delay}
            onChange={(e) => setDelay(e.target.value)}
            className="w-12 rounded border border-gray-300 bg-transparent px-1 py-0.5 text-xs text-gray-800 dark:border-gray-600 dark:text-gray-100"
          />
          s
        </label>
      )}
    </span>
  );
}

/** Drop the connection, staying off the network a while; while off, how long still, and back at once. */
function DropControl({ d, busy, act }: { d: SimDevice; busy: string | null; act: (what: string, fn: () => Promise<SimDevice | void>) => Promise<void> }) {
  const [pick, setPick] = useState(1);
  const [own, setOwn] = useState('7.5');
  const [now, setNow] = useState(() => Date.now());
  const until = d.offline?.until ? Date.parse(d.offline.until) : null;
  useEffect(() => {
    if (!d.offline) return;
    const t = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(t);
  }, [d.offline]);
  const ownS = Number(own);
  const ownOk = own.trim() !== '' && Number.isFinite(ownS) && ownS >= 0.1 && ownS <= 600;
  const forS = pick === CUSTOM ? ownS : pick;
  if (d.offline) {
    const left = until === null ? null : Math.max(0, (until - now) / 1000);
    return (
      <span className="flex items-center gap-2">
        <span className="font-medium text-error-600 dark:text-error-400">{left === null ? 'Offline until reconnected' : `Offline · back in ${left.toFixed(1)} s`}</span>
        <Button size="sm" loading={busy === 'reconnect'} onClick={() => void act('reconnect', () => sim.reconnect(d.mac))}>
          Reconnect now
        </Button>
      </span>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Button
        variant="secondary"
        size="sm"
        loading={busy === 'drop'}
        disabled={!d.power || (pick === CUSTOM && !ownOk)}
        onClick={() => void act('drop', () => sim.drop(d.mac, pick === MANUAL ? { until_reconnected: true } : { for_s: forS }))}
        title="Close the connection, as when its Wi-Fi is lost: the device keeps running"
      >
        Drop connection
      </Button>
      <label className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300">
        off for
        <select className={`${inputClass} py-0.5 text-xs`} value={pick} onChange={(e) => setPick(Number(e.target.value))}>
          {DROP_TIMES.map((x) => (
            <option key={x} value={x}>
              {x} s
            </option>
          ))}
          <option value={CUSTOM}>other…</option>
          <option value={MANUAL}>until reconnected</option>
        </select>
      </label>
      {pick === CUSTOM && (
        <label className="flex items-center gap-1 text-xs text-gray-600 dark:text-gray-300">
          <input
            type="number"
            className={`${inputClass} w-20 py-0.5 text-xs ${ownOk ? '' : 'border-error-500'}`}
            min={0.1}
            max={600}
            step={0.1}
            value={own}
            onChange={(e) => setOwn(e.target.value)}
            title="Seconds, 0.1–600; tenths allowed"
          />
          s
        </label>
      )}
    </span>
  );
}

/**
 * Where each CT is: what the app assigned (shown only) and where it really is clamped (changed
 * here, to make installation mistakes), the line there and what it reads now.
 */
function CtSection({ d, sites, busy, act }: { d: SimDevice; sites: Site[]; busy: string | null; act: (what: string, fn: () => Promise<SimDevice | void>) => Promise<void> }) {
  const siteId = siteOf(d);
  const site = sites.find((s) => s.external_id === siteId);
  const installed = Boolean(siteId);
  const [reads, setReads] = useState<Three<number[] | null> | null>(null);
  useEffect(() => {
    if (!installed) return;
    let stop = false;
    const load = () =>
      sim
        .readings(d.mac)
        .then((r) => !stop && setReads(r.channels))
        .catch(() => undefined);
    void load();
    const t = window.setInterval(() => void load(), 1000);
    return () => {
      stop = true;
      window.clearInterval(t);
    };
  }, [d.mac, installed, JSON.stringify(d.clamps)]);
  const mistaken = [0, 1, 2].some((i) => !sameClamp(d.clamps[i], d.assigned[i]));
  // Every conductor of the site's terminals a CT could be clamped on.
  const spots = (site?.terminals ?? []).flatMap((t) => Array.from({ length: t.channels }, (_, k) => ({ terminal: t.id, name: t.name, slot: k + 1 })));
  const key = (c: Pick<Clamp, 'terminal' | 'slot'> | null) => (c ? `${c.terminal}#${c.slot}` : '');
  const clampTo = (i: number, v: string) => {
    const next = d.clamps.map((c, k) => {
      if (k !== i) return c ? { terminal: c.terminal, slot: c.slot } : null;
      if (!v) return null;
      const [terminal, slot] = v.split('#');
      return { terminal, slot: Number(slot) };
    }) as Three<Pick<Clamp, 'terminal' | 'slot'> | null>;
    void act('clamps', () => sim.setClamps(d.mac, { clamps: next }));
  };
  // Where a CT goes: the cable end by name, blue for a head and orange for a tail, and its conductor.
  const where = (c: Clamp | null) => {
    if (!c) return '—';
    const t = site?.terminals.find((x) => x.id === c.terminal);
    return (
      <>
        <span className={t ? sideText(t.side) : ''}>{t?.name ?? c.terminal}</span> · L{c.slot}
      </>
    );
  };

  return (
    <Section
      n={2}
      title="CTs"
      right={
        installed && (
          <Button variant="secondary" size="sm" disabled={!mistaken} loading={busy === 'clamps'} onClick={() => void act('clamps', () => sim.setClamps(d.mac, { auto: true }))}>
            Clamp as assigned
          </Button>
        )
      }
    >
      {!installed ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">Not installed in the app yet: once a user installs it, its CTs are clamped where the app says, and read the lines there.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-gray-200 text-left text-gray-500 dark:text-gray-400 dark:border-gray-800">
                <th className="py-1 pr-2 font-medium" />
                <th className="py-1 pr-3 font-medium">Assigned (app)</th>
                <th className="py-1 pr-3 font-medium">Actually clamped on</th>
                <th className="py-1 pr-3 font-medium">
                  Line there{' '}
                  <Link className="font-normal text-brand-600 hover:underline dark:text-brand-400" to={`/sites/${encodeURIComponent(siteId)}`}>
                    (workspace)
                  </Link>
                </th>
                <th className="py-1 pr-3 text-right font-medium">Now</th>
                <th className="py-1 font-medium">last 30 s</th>
              </tr>
            </thead>
            <tbody>
              {[0, 1, 2].map((i) => {
                const a = d.assigned[i];
                const c = d.clamps[i];
                if (!a && !c) return null;
                const bad = !sameClamp(c, a);
                const r = reads?.[i] ?? null;
                return (
                  <tr key={i} className={['border-b border-gray-100 last:border-b-0 dark:border-gray-800', bad ? 'bg-warning-50 dark:bg-warning-500/10' : ''].join(' ')}>
                    <td className="py-1.5 pr-2">
                      <Ch n={i + 1} />
                    </td>
                    <td className="py-1.5 pr-3 font-mono">{where(a)}</td>
                    <td className="py-1.5 pr-3">
                      <select className={`${inputClass} py-0.5 text-xs`} value={key(c)} onChange={(e) => clampTo(i, e.target.value)} disabled={busy === 'clamps'}>
                        <option value="">nothing</option>
                        {spots.map((s) => (
                          <option key={key(s)} value={key(s)}>
                            {s.name} · L{s.slot}
                          </option>
                        ))}
                      </select>
                      {bad && <span className="ml-2 font-medium text-warning-700 dark:text-warning-400">installed wrong</span>}
                    </td>
                    <td className="py-1.5 pr-3">{c ? (lineOf(sites, c)?.name ?? <span className="text-gray-500 dark:text-gray-400">nothing on it</span>) : <span className="text-gray-500 dark:text-gray-400">—</span>}</td>
                    <td className="py-1.5 pr-3 text-right font-semibold whitespace-nowrap">{r ? `${amps(r[r.length - 1])}` : <span className="font-normal text-gray-500 dark:text-gray-400">0 A</span>}</td>
                    <td className="w-32 py-1.5">{r && <Spark values={[r]} hi={Math.max(1, ...r) * 1.1} color={SERIES_COLORS[(c?.slot ?? 1) - 1]} height={24} />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

const amps = (v: number) => `${v >= 10 ? v.toFixed(1) : v.toFixed(2)} A`;

/** Live and upload_chunk come many a second: left out, as in the message log by default. */
const NOISY = new Set(['live', 'upload_chunk']);

function Activity({ d }: { d: SimDevice }) {
  const { entries, drawer, setDrawer } = useSim();
  // Open on this device: the same link closes it.
  const shown = drawer.open && drawer.device === d.mac;
  const [open, setOpen] = useState<number | null>(null);
  const mine = useMemo(() => entries.filter((e: TraceEntry) => e.device === d.mac && e.source === 'device' && !NOISY.has(e.kind)).slice(-200).reverse(), [entries, d.mac]);
  const s = d.stats;
  const stats: [string, string | number][] = [
    ['ct_config', s.ct_configs],
    ['prepares', s.prepares],
    ['captures', s.captures],
    ['uploads', `${s.upload_ok}/${s.uploads_sent}`],
    ['upload retries', s.upload_retry],
    ['watches', s.watches],
    ['reconnects', s.reconnects],
  ];
  return (
    <Section
      n={4}
      title="Activity"
      right={
        <button type="button" className="cursor-pointer text-xs font-normal text-brand-600 hover:underline dark:text-brand-400" onClick={() => setDrawer(shown ? { open: false } : { open: true, device: d.mac })}>
          {shown ? 'Close the message log' : 'Open in the message log'}
        </button>
      }
    >
      <div className="mb-2.5 grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2">
        {stats.map(([k, v]) => (
          <div key={k} className="rounded-lg border border-gray-300 px-2 py-1 dark:border-gray-700">
            <b className="block text-base">{v}</b>
            <span className="text-[11px] text-gray-500 dark:text-gray-400">{k}</span>
          </div>
        ))}
      </div>
      {d.last_error && <p className="mb-2 text-xs text-error-700 dark:text-error-300">Last error: {d.last_error}</p>}
      <div className="max-h-64 overflow-y-auto rounded-lg border border-gray-300 font-mono text-xs dark:border-gray-700">
        {mine.length === 0 && <p className="p-3 font-sans text-gray-500 dark:text-gray-400">No messages yet.</p>}
        {mine.map((e) => (
          <div key={e.seq} className="border-b border-gray-100 last:border-b-0 dark:border-gray-800/70">
            <button
              type="button"
              onClick={() => setOpen(open === e.seq ? null : e.seq)}
              className={['flex w-full cursor-pointer items-baseline gap-2 px-2.5 py-0.5 text-left hover:bg-gray-50 dark:hover:bg-white/[0.04]', isProblem(e) ? 'text-error-700 dark:text-error-300' : 'text-gray-700 dark:text-gray-300'].join(' ')}
            >
              <span className="shrink-0 text-gray-400">{time(e.t)}</span>
              <span className="w-3 shrink-0 text-center">{arrow(e)}</span>
              <span className="w-36 shrink-0 truncate font-semibold">{e.kind}</span>
              <span className="min-w-0 flex-1 truncate text-gray-500 dark:text-gray-400">{summary(e)}</span>
            </button>
            {open === e.seq && <EntryDetail e={e} />}
          </div>
        ))}
      </div>
    </Section>
  );
}

/** The device's own measurement error: open at first, and can be folded to one line. */
function ErrorsSection({ d, save }: { d: SimDevice; save: (e: Partial<SimErrors> | { ideal: true } | { default: true }) => Promise<void> }) {
  const [open, setOpen] = useState(true);
  const e = d.errors;
  const ideal = e.clock_ppm === 0 && e.noise_a === 0 && [...e.gain_err_pct, ...e.phase_err_deg, ...e.offset_a].every((v) => v === 0);
  const most = (xs: number[]) => Math.max(...xs.map(Math.abs));
  const per = (key: 'gain_err_pct' | 'phase_err_deg' | 'offset_a', i: number, v: number) => {
    const arr = [...e[key]] as Three<number>;
    arr[i] = v;
    return save({ [key]: arr });
  };
  return (
    <div className="rounded-xl border border-gray-200 p-3 dark:border-gray-800">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full cursor-pointer flex-wrap items-center gap-2 text-left" aria-expanded={open}>
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand-500 text-[11px] font-semibold text-white">5</span>
        <span className="text-sm font-semibold">Measurement error</span>
        <span className="text-xs text-gray-500 dark:text-gray-400">
          {ideal
            ? 'ideal: none'
            : `clock ${e.clock_ppm > 0 ? '+' : ''}${e.clock_ppm} ppm · noise ${e.noise_a} A · gain ≤ ${most(e.gain_err_pct)}% · phase ≤ ${most(e.phase_err_deg)}° · offset ≤ ${most(e.offset_a)} A`}
        </span>
        <span className="ml-auto text-xs text-brand-600 dark:text-brand-400">{open ? 'Close ▴' : 'Edit ▾'}</span>
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-4">
            <NumberInput label="Clock (ppm)" value={e.clock_ppm} min={-20000} max={20000} step={1} onSave={(clock_ppm) => save({ clock_ppm })} />
            <NumberInput label="Noise (A)" value={e.noise_a} min={0} max={100} step={0.01} onSave={(noise_a) => save({ noise_a })} />
            <span className="ml-auto flex gap-2">
              <Button variant="secondary" size="xs" onClick={() => void save({ ideal: true })} title="Every error 0">
                Ideal
              </Button>
              <Button variant="secondary" size="xs" onClick={() => void save({ default: true })} title="This device's own small error, as when it was made">
                Default
              </Button>
            </span>
          </div>
          <table className="text-xs">
            <thead>
              <tr className="text-left text-gray-500 dark:text-gray-400">
                <th className="pr-3 pb-1 font-medium" />
                <th className="pr-3 pb-1 font-medium">Gain (%)</th>
                <th className="pr-3 pb-1 font-medium">Phase (°)</th>
                <th className="pb-1 font-medium">Offset (A)</th>
              </tr>
            </thead>
            <tbody>
              {[0, 1, 2].map((i) => (
                <tr key={i}>
                  <td className="pr-3">
                    <Ch n={i + 1} />
                  </td>
                  <td className="py-0.5 pr-3">
                    <NumberInput label="" value={e.gain_err_pct[i]} min={-99} max={1000} step={0.1} onSave={(v) => per('gain_err_pct', i, v)} />
                  </td>
                  <td className="py-0.5 pr-3">
                    <NumberInput label="" value={e.phase_err_deg[i]} min={-180} max={180} step={0.1} onSave={(v) => per('phase_err_deg', i, v)} />
                  </td>
                  <td className="py-0.5">
                    <NumberInput label="" value={e.offset_a[i]} min={-100} max={100} step={0.01} onSave={(v) => per('offset_a', i, v)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Saved on Enter or when it loses focus, only if changed. */
function useDraft<T>(value: T) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return [draft, setDraft] as const;
}

function NumberInput({ label, value, min, max, step, onSave }: { label: string; value: number; min: number; max: number; step: number; onSave: (v: number) => Promise<void> }) {
  const [draft, setDraft] = useDraft(String(value));
  const n = Number(draft);
  // Out of range: kept as typed, marked, with the range said; nothing is saved until it fits.
  const bad = draft.trim() !== '' && (!Number.isFinite(n) || n < min || n > max);
  const save = () => {
    if (bad) return;
    if (draft.trim() === '') setDraft(String(value));
    else if (n !== value) void onSave(n);
  };
  return (
    <label className="flex flex-wrap items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
      {label}
      <input
        type="number"
        aria-invalid={bad}
        className={`${inputClass} w-20 ${bad ? '!border-error-500 !ring-error-500/20' : ''}`}
        min={min}
        max={max}
        step={step}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === 'Enter' && save()}
      />
      {bad && (
        <span className="text-error-600 dark:text-error-400">
          {min}…{max}
        </span>
      )}
    </label>
  );
}
