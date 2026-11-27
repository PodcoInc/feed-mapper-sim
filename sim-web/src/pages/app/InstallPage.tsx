import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { appErrorText, type Assignment, type CtType, type DeviceListItem } from '../../api/app';
import { errorText, sim } from '../../api/client';
import type { Clamp, SimDevice, Site, Terminal, Three } from '../../api/types';
import { clampText, lineOf, sameClamp } from '../../app/clamps';
import { appBase } from '../../app/results';
import { useDomain } from '../../app/useDomain';
import { UserBar } from '../../app/UserBar';
import { Badge, Button, Card, ErrorBanner, inputClass } from '../../components/ui';
import { useConfirm } from '../../components/ui/Confirm';
import { useSim } from '../../context/SimContext';

const CT_KEY = 'feed_mapper_sim_last_ct';

/**
 * Steps 3–5 of the app, installing a device on a cable end (?end=, a terminal of the site) or
 * checking one already on (?mac=). Choose the device from the simulator's devices (the app would
 * scan a QR code), tap the CT ports that have a CT on the cable: it is assigned at once and each
 * port shows its live current, so a CT on nothing shows. Done keeps it; Cancel takes it off again.
 */
export default function InstallPage() {
  const { user = '', site = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const d = useDomain(user, site);
  const { devices: simDevices, me } = useSim();
  const back = appBase(user, site);

  const [siteRec, setSiteRec] = useState<Site | null>(null);
  const [cts, setCts] = useState<CtType[]>([]);
  const [all, setAll] = useState<DeviceListItem[]>([]);
  const [endId, setEndId] = useState(params.get('end') ?? '');
  const [mac, setMac] = useState(params.get('mac') ?? '');
  const [ports, setPorts] = useState<boolean[]>([true, false, false]);
  const [ct, setCt] = useState('');
  const [assigned, setAssigned] = useState<Assignment | null>(null);
  /** Assigned during this visit (Cancel takes it off again), not one being checked. */
  const [fresh, setFresh] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    sim.site(site).then(setSiteRec).catch((e) => setError(errorText(e)));
    d.api
      .ctTypes()
      .then((list) => {
        setCts(list);
        let last = '';
        try {
          last = localStorage.getItem(CT_KEY) ?? '';
        } catch {
          // none remembered
        }
        const active = list.filter((c) => c.state === 'active');
        setCt((c) => c || (active.some((x) => x.model === last) ? last : (active[0]?.model ?? '')));
      })
      .catch((e) => setError(appErrorText(e)));
    const loadAll = () => d.api.devices().then(setAll).catch(() => undefined);
    void loadAll();
    const t = window.setInterval(loadAll, 5000);
    return () => window.clearInterval(t);
  }, [site, d.api]);

  // Checking a device already on: start from its assignment.
  useEffect(() => {
    const m = params.get('mac');
    if (!m) return;
    d.api
      .assignment(m)
      .then((res) => {
        const ce = res.assignment?.cable_ends[0];
        if (!ce) return;
        setEndId(ce.external_id);
        setPorts([1, 2, 3].map((n) => ce.channels.some((x) => x.channel === n)));
        if (ce.channels[0]?.ct) setCt(ce.channels[0].ct);
        setAssigned(res);
        d.watch(m, true);
      })
      .catch((e) => setError(appErrorText(e)));
    // Once, for the device in the address.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const term: Terminal | undefined = siteRec?.terminals.find((t) => t.id === endId);

  /** Assigns the device to the cable end with these ports and CT (PUT), and watches its current. */
  const assign = async (m: string, p: boolean[], model: string) => {
    if (!term) return;
    const channels = p.flatMap((on, i) => (on ? [{ channel: i + 1, ct: model }] : []));
    if (channels.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const a = await d.api.assign(m, {
        domain: { external_id: site, name: siteRec?.name ?? site },
        side: term.side,
        cable_ends: [{ external_id: term.id, name: term.name || term.id, channels }],
      });
      if (!assigned) setFresh(true);
      setAssigned(a);
      try {
        localStorage.setItem(CT_KEY, model);
      } catch {
        // remembered only now
      }
      // The first device makes the domain: connect now.
      if (d.conn.kind !== 'open') d.reconnect();
      d.watch(m, true);
    } catch (e) {
      setError(appErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  const pick = (m: string) => {
    const p = [0, 1, 2].map((i) => i < (term?.channels ?? 1));
    setMac(m);
    setPorts(p);
    void assign(m, p, ct);
  };
  const toggle = (i: number) => {
    const p = ports.map((on, k) => (k === i ? !on : on));
    setPorts(p);
    void assign(mac, p, ct);
  };
  const takeOff = async (andThen: () => void) => {
    setBusy(true);
    d.watch(mac, false);
    try {
      await d.api.unassign(mac);
      andThen();
    } catch (e) {
      setError(appErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  const done = () => {
    d.watch(mac, false);
    navigate(back);
  };

  const sets = d.live.get(mac) ?? [];
  const last = sets.length ? sets[sets.length - 1].amps : null;
  const simDev = simDevices.get(mac);
  const chosen = !!mac && !!assigned;
  const max = cts.find((c) => c.model === ct)?.max_current ?? 30;

  return (
    <div className="mx-auto max-w-xl space-y-4 pb-40">
      <UserBar user={user} onRenewed={d.reconnect} />
      <div className="flex items-center gap-3">
        <Link to={back} className="text-2xl leading-none text-brand-600 dark:text-brand-400" title="Back to the site">
          ‹
        </Link>
        <div>
          <h1 className="text-xl font-semibold text-gray-900 dark:text-white">{term ? `${fresh || !assigned ? 'Install on' : 'Device on'} ${term.name || term.id}` : 'Install a device'}</h1>
          {term && <div className="text-xs text-gray-500 dark:text-gray-400">{term.side === 'head' ? 'head · switchboard end' : 'tail · downstream end'}</div>}
        </div>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}

      {!term ? (
        <EndChooser site={siteRec} taken={new Set((d.state?.cable_ends ?? []).map((c) => c.external_id))} onPick={setEndId} />
      ) : !chosen ? (
        <DevicePicker
          site={site}
          term={term}
          sims={[...simDevices.values()]}
          list={all}
          cableEnds={(d.state?.cable_ends ?? []).map((c) => ({ device_id: c.device_id, name: c.name }))}
          busy={busy}
          portal={me?.portal_url}
          onPick={pick}
          onError={setError}
        />
      ) : (
        <>
          <Card>
            <div className="flex items-center gap-3">
              <div className="relative h-16 w-16 shrink-0 rounded-2xl border-[1.5px] border-gray-300 bg-gray-50 dark:border-gray-700 dark:bg-gray-800">
                <span className={['absolute top-2 left-2 h-2 w-2 rounded-full', simDev?.state === 'online' ? 'bg-success-500 shadow-[0_0_8px] shadow-success-500' : 'bg-gray-400'].join(' ')} />
              </div>
              <div className="min-w-0">
                <b className="text-base">{all.find((x) => x.device_id === mac)?.name ?? simDev?.label ?? mac}</b>
                <div className="font-mono text-xs text-gray-500">{mac}</div>
                <div className="mt-1 flex gap-1.5">
                  <Badge tone={simDev?.state === 'online' ? 'success' : 'error'}>{simDev?.state ?? 'unknown'}</Badge>
                  {simDev && <Badge tone={simDev.battery < 20 ? 'warning' : 'gray'}>battery {Math.round(simDev.battery)}%</Badge>}
                </div>
              </div>
              {fresh && (
                <button type="button" className="ml-auto cursor-pointer self-start text-sm text-brand-600 hover:underline dark:text-brand-400" onClick={() => void takeOff(() => (setMac(''), setAssigned(null), setFresh(false)))}>
                  change
                </button>
              )}
            </div>
          </Card>

          <Card header={<span className="font-medium">Clamp the CTs</span>}>
            <p className="-mt-1 mb-3 text-xs text-gray-500 dark:text-gray-400">Tap each port that has a CT on the cable.</p>
            <div className="grid grid-cols-3 gap-2.5">
              {[0, 1, 2].map((i) => {
                const on = ports[i];
                const a = last?.[i];
                const low = on && a !== undefined && a < 0.5;
                return (
                  <button
                    key={i}
                    type="button"
                    disabled={busy || (on && ports.filter(Boolean).length === 1)}
                    title={on && ports.filter(Boolean).length === 1 ? 'At least one CT' : undefined}
                    onClick={() => toggle(i)}
                    className={[
                      'cursor-pointer rounded-2xl border-[1.5px] px-2 py-3 text-center disabled:cursor-default',
                      on ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/10' : 'border-dashed border-gray-300 dark:border-gray-700',
                    ].join(' ')}
                  >
                    <span className={['mx-auto mb-1.5 block h-9 w-9 rounded-full border-[5px]', on ? 'border-brand-500' : 'border-gray-300 dark:border-gray-600'].join(' ')} />
                    <span className="block text-xs text-gray-500">ch{i + 1}</span>
                    <span className="block font-mono text-sm font-semibold">{on ? (a === undefined ? '…' : `${a.toFixed(1)} A`) : '—'}</span>
                    <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-800">
                      {on && a !== undefined && (
                        <span className={['block h-full transition-[width]', low ? 'bg-warning-500' : 'bg-success-500'].join(' ')} style={{ width: `${Math.max(3, Math.min(100, (a / max) * 100))}%` }} />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
            <label className="mt-3 flex items-center gap-2 text-sm">
              <span className="text-gray-500">CT model</span>
              <select
                className={`${inputClass} py-1`}
                value={ct}
                disabled={busy}
                onChange={(e) => {
                  setCt(e.target.value);
                  void assign(mac, ports, e.target.value);
                }}
              >
                {cts.map((c) => (
                  <option key={c.model} value={c.model} disabled={c.state !== 'active'}>
                    {c.model} · {c.max_current} A{c.state !== 'active' ? ` (${c.state})` : ''}
                  </option>
                ))}
              </select>
            </label>
          </Card>

          <CheckLine ports={ports} amps={last} watching={d.watches.get(mac)?.state} />

          {simDev && siteRec && simDev.assigned.some((a) => a?.site === site) && <WhereCTs d={simDev} site={siteRec} onError={setError} />}

          <div className="fixed inset-x-0 bottom-10 z-20 border-t border-gray-200 bg-white/95 px-4 py-3 backdrop-blur dark:border-gray-800 dark:bg-gray-900/95">
            <div className="mx-auto flex max-w-xl gap-2">
              <Button className="flex-1 py-3 text-base" disabled={busy} onClick={done}>
                Done
              </Button>
              {fresh ? (
                <Button variant="secondary" className="py-3" loading={busy} onClick={() => void takeOff(() => navigate(back))} title="Take it off again">
                  Cancel
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  className="py-3"
                  loading={busy}
                  onClick={() =>
                    void confirm({ title: `Take ${mac} off ${term.name || term.id}?`, message: 'Its assignment is deleted; its results stay.', confirm: 'Take off', danger: true }).then((ok) => {
                      if (ok) void takeOff(() => navigate(back));
                    })
                  }
                >
                  Take off
                </Button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** Which cable end, when none was given: the site's terminals without a device. */
function EndChooser({ site, taken, onPick }: { site: Site | null; taken: Set<string>; onPick: (id: string) => void }) {
  const free = (site?.terminals ?? []).filter((t) => !taken.has(t.id)).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  return (
    <Card header={<span className="font-medium">Which cable end?</span>}>
      {free.length === 0 ? (
        <p className="text-sm text-gray-500">Every cable end of this site has a device.</p>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {free.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onPick(t.id)}
              className={[
                'cursor-pointer rounded-xl border-[1.5px] border-dashed px-3 py-2 text-left hover:bg-brand-50 dark:hover:bg-brand-500/10',
                t.side === 'head' ? 'border-gray-300 dark:border-gray-600' : 'border-warning-400',
              ].join(' ')}
            >
              <b className="text-sm">{t.name || t.id}</b>
              <div className="text-[11px] text-gray-500">
                {t.side} · {t.channels} ch
              </div>
            </button>
          ))}
        </div>
      )}
    </Card>
  );
}

type Avail = { sim: SimDevice; name: string; why: string | null; group: 'free' | 'waiting' | 'taken' };

/**
 * The simulator's devices as cards (the app would scan a QR code): free ones first; those on a cable
 * here or on another site, offline or not approved yet cannot be chosen and say why. Three rings are
 * its CT ports (orange: in use).
 */
function DevicePicker({
  site,
  term,
  sims,
  list,
  cableEnds,
  busy,
  portal,
  onPick,
  onError,
}: {
  site: string;
  term: Terminal;
  sims: SimDevice[];
  list: DeviceListItem[];
  cableEnds: { device_id: string; name: string }[];
  busy: boolean;
  portal?: string;
  onPick: (mac: string) => void;
  onError: (e: string) => void;
}) {
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const cards: Avail[] = useMemo(
    () =>
      sims
        .map((s): Avail => {
          const item = list.find((x) => x.device_id === s.mac);
          const name = item?.name ?? s.label ?? s.mac;
          if (!s.has_token || s.state === 'awaiting_approval' || s.state === 'joining') return { sim: s, name, why: 'waiting for approval', group: 'waiting' };
          if (item?.domain === site) return { sim: s, name, why: `on ${cableEnds.find((c) => c.device_id === s.mac)?.name ?? 'a cable'} here`, group: 'taken' };
          if (item?.domain) return { sim: s, name, why: `on site ${item.domain_name ?? item.domain}`, group: 'taken' };
          if (!s.power || s.state !== 'online') return { sim: s, name, why: s.power ? s.state : 'powered off', group: 'taken' };
          return { sim: s, name, why: null, group: 'free' };
        })
        .filter((c) => !q.trim() || `${c.name} ${c.sim.mac}`.toLowerCase().includes(q.trim().toLowerCase()))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
    [sims, list, site, cableEnds, q],
  );
  const group = (g: Avail['group']) => cards.filter((c) => c.group === g);
  const newDevice = async () => {
    setAdding(true);
    try {
      // The next free address in 02-53-49-00-09-xx.
      const used = new Set(sims.map((s) => s.mac));
      let n = 1;
      while (used.has(`02-53-49-00-09-${String(n).padStart(2, '0')}`)) n++;
      const nn = String(n).padStart(2, '0');
      await sim.createDevice({ mac: `02-53-49-00-09-${nn}`, label: `Device ${nn}` });
    } catch (e) {
      onError(errorText(e));
    } finally {
      setAdding(false);
    }
  };
  const card = (c: Avail) => {
    const off = c.group !== 'free' || busy;
    const used = c.sim.assigned.filter(Boolean).length;
    return (
      <button
        key={c.sim.mac}
        type="button"
        disabled={off}
        onClick={() => onPick(c.sim.mac)}
        className={[
          'rounded-xl border-[1.5px] bg-white px-2.5 py-2 text-left dark:bg-gray-900',
          off ? 'cursor-not-allowed border-gray-200 opacity-50 dark:border-gray-800' : 'cursor-pointer border-gray-300 hover:border-brand-500 hover:shadow dark:border-gray-700',
        ].join(' ')}
      >
        <b className="block truncate text-[13px]">{c.name}</b>
        <span className="block font-mono text-[10.5px] text-gray-500">{c.sim.mac.slice(-8)}</span>
        <span className="mt-1.5 flex items-center gap-1">
          {[0, 1, 2].map((k) => (
            <span key={k} className={['h-3 w-3 rounded-full border-[2.5px]', k < used ? 'border-warning-500' : 'border-gray-300 dark:border-gray-600'].join(' ')} />
          ))}
          <span className={['ml-auto text-[10.5px]', c.sim.battery < 20 ? 'text-warning-600 dark:text-warning-400' : 'text-gray-500'].join(' ')}>{Math.round(c.sim.battery)}%</span>
        </span>
        {c.why && <span className="mt-0.5 block truncate text-[10.5px] text-warning-600 dark:text-warning-400">{c.why}</span>}
      </button>
    );
  };
  const free = group('free');
  const waiting = group('waiting');
  const taken = group('taken');
  return (
    <Card header={<span className="font-medium">Choose the device</span>}>
      <p className="-mt-1 mb-2 text-xs text-gray-500 dark:text-gray-400">
        The one you are putting on {term.name || term.id}. In the field the app scans its QR code.
      </p>
      <input className={`${inputClass} mb-1 w-full`} placeholder="Search name or MAC" value={q} onChange={(e) => setQ(e.target.value)} />
      <Group title={`Free · ${free.length}`}>{free.length ? free.map(card) : <p className="col-span-2 text-sm text-gray-500">No free device: make one below.</p>}</Group>
      {waiting.length > 0 && (
        <Group
          title="Waiting for approval"
          extra={
            portal && (
              <a href={`${portal}/device-approvals`} target="_blank" rel="noreferrer" className="text-brand-600 normal-case hover:underline dark:text-brand-400">
                approve in the portal ↗
              </a>
            )
          }
        >
          {waiting.map(card)}
        </Group>
      )}
      {taken.length > 0 && <Group title="Not free">{taken.map(card)}</Group>}
      <button
        type="button"
        disabled={adding}
        onClick={() => void newDevice()}
        className="mt-3 w-full cursor-pointer rounded-xl border-[1.5px] border-dashed border-gray-300 py-3 text-sm font-medium text-brand-600 hover:bg-brand-50 dark:border-gray-700 dark:text-brand-400 dark:hover:bg-brand-500/10"
      >
        {adding ? 'Making it…' : '+ New simulated device'}
      </button>
      <p className="mt-1 text-center text-[11px] text-gray-500">A new device waits for approval in the portal before it can be used.</p>
    </Card>
  );
}

function Group({ title, extra, children }: { title: string; extra?: React.ReactNode; children: React.ReactNode }) {
  return (
    <>
      <div className="mt-3 mb-1.5 flex items-center gap-2 text-[11px] font-semibold tracking-wide text-gray-500 uppercase dark:text-gray-400">
        {title}
        <span className="ml-auto">{extra}</span>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{children}</div>
    </>
  );
}

/** Whether every CT reads a current: a CT on nothing reads none. */
function CheckLine({ ports, amps, watching }: { ports: boolean[]; amps: number[] | null; watching?: string }) {
  if (watching === 'paused') return <div className="rounded-xl bg-warning-50 px-3 py-2 text-sm text-warning-700 dark:bg-warning-500/10 dark:text-warning-400">A run is going here: the live current comes back when it ends.</div>;
  if (!amps) return <div className="rounded-xl bg-gray-100 px-3 py-2 text-sm text-gray-600 dark:bg-gray-800 dark:text-gray-300">Reading the current…</div>;
  const none = ports.flatMap((on, i) => (on && amps[i] < 0.5 ? [i + 1] : []));
  if (none.length)
    return (
      <div className="rounded-xl bg-warning-50 px-3 py-2 text-sm font-medium text-warning-700 dark:bg-warning-500/10 dark:text-warning-400">
        ⚠ ch{none.join(', ch')}: no current. Is the CT on the cable, and is the load on?
      </div>
    );
  return (
    <div className="rounded-xl bg-success-50 px-3 py-2 text-sm font-medium text-success-700 dark:bg-success-500/10 dark:text-success-400">
      ✓ {ports.flatMap((on, i) => (on ? [`ch${i + 1} ${amps[i].toFixed(1)} A`] : [])).join(' · ')}: the CTs are on live cables
    </div>
  );
}

/**
 * The simulator's side of installing: where the CTs actually are. They were clamped as the app
 * assigned them, on the terminal with the cable end's id; here a CT can be moved to another
 * terminal or slot of the site, or taken off, as an installer might by mistake. A cable end typed
 * in the app has no terminal: say which one it is on.
 */
function WhereCTs({ d, site, onError }: { d: SimDevice; site: Site; onError: (e: string) => void }) {
  const [busy, setBusy] = useState(false);
  const any = d.clamps.some((c, i) => !sameClamp(c, d.assigned[i]));
  const lost = d.assigned.some((a) => a && !site.terminals.some((t) => t.id === a.terminal));
  const key = (c: Clamp | null) => (c ? `${c.terminal}|${c.slot}` : '');
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      onError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const put = (vals: string[]) => {
    const clamps = vals.map((v) => {
      if (!v) return null;
      const [terminal, slot] = v.split('|');
      return { terminal, slot: Number(slot) };
    }) as Three<{ terminal: string; slot: number } | null>;
    void run(() => sim.setClamps(d.mac, { clamps }));
  };
  const set = (i: number, v: string) => put(d.clamps.map((c, k) => (k === i ? v : key(c))));
  // Every assigned channel onto another terminal, on the same slot numbers.
  const moveAll = (tid: string) => {
    const t = site.terminals.find((x) => x.id === tid);
    put(d.assigned.map((a) => (a && t && a.slot <= t.channels ? `${t.id}|${a.slot}` : '')));
  };
  const lineName = (t: Terminal, k: number) => lineOf([site], { site: site.external_id, terminal: t.id, slot: k + 1 })?.name;
  const terminals = new Set(d.clamps.filter((c): c is Clamp => !!c).map((c) => c.terminal));
  const now = terminals.size === 1 ? [...terminals][0] : '';
  return (
    <Card
      className="border-dashed border-violet-400"
      header={
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="violet">Simulator</Badge>
          <span className="font-medium">Where the CTs actually are</span>
          <span className="text-xs text-gray-500 dark:text-gray-400">{any ? 'some CTs are not where the app says' : 'clamped as the app assigned them'}</span>
        </div>
      }
    >
      <div className="space-y-3 text-sm">
        {lost && (
          <p className="rounded-lg bg-warning-50 px-3 py-1.5 text-warning-700 dark:bg-warning-500/10 dark:text-warning-400">
            The app's cable end is not a terminal of this site: its CTs are on nothing. Which terminal is it on?
          </p>
        )}
        <label className="flex items-center gap-2">
          Terminal
          <select className={inputClass} value={now} disabled={busy} onChange={(e) => moveAll(e.target.value)}>
            {!now && <option value="">{terminals.size > 1 ? 'several' : 'not clamped'}</option>}
            {site.terminals.map((t) => (
              <option key={t.id} value={t.id}>
                {t.id} ({t.side}, {t.channels} ch){d.assigned.some((a) => a?.terminal === t.id) ? ': the app’s cable end' : ''}
              </option>
            ))}
          </select>
        </label>
        <table className="text-sm">
          <thead>
            <tr className="text-left text-xs text-gray-500 dark:text-gray-400">
              <th className="pr-4 pb-1 font-medium">Channel</th>
              <th className="pr-4 pb-1 font-medium">The app says</th>
              <th className="pb-1 font-medium">Actually on</th>
            </tr>
          </thead>
          <tbody>
            {d.assigned.map((a, i) =>
              a ? (
                <tr key={i}>
                  <td className="py-1 pr-4">ch{i + 1}</td>
                  <td className="py-1 pr-4">{clampText(a)}</td>
                  <td className="py-1">
                    <select className={inputClass} value={key(d.clamps[i])} disabled={busy} onChange={(e) => set(i, e.target.value)} aria-label={`ch${i + 1} actually on`}>
                      <option value="">not clamped</option>
                      {site.terminals.map((t) => (
                        <optgroup key={t.id} label={`${t.id} (${t.side})`}>
                          {t.slots.map((_, k) => {
                            const v = `${t.id}|${k + 1}`;
                            const l = `${t.id} L${k + 1} · ${lineName(t, k) ?? 'nothing'}`;
                            return (
                              <option key={v} value={v}>
                                {v === key(a) ? `as assigned: ${l}` : l}
                              </option>
                            );
                          })}
                        </optgroup>
                      ))}
                    </select>
                    {!sameClamp(d.clamps[i], a) && (
                      <Badge tone="warning" className="ml-2">
                        mistake
                      </Badge>
                    )}
                  </td>
                </tr>
              ) : null,
            )}
          </tbody>
        </table>
        <div className="flex items-center gap-3">
          <Button size="xs" variant="secondary" disabled={!any || busy} onClick={() => void run(() => sim.setClamps(d.mac, { auto: true }))}>
            Back to as assigned
          </Button>
          <span className="text-xs text-gray-500 dark:text-gray-400">A run judges what the CTs are actually on. Assign again, Cancel or Take off clears the mistakes.</span>
        </div>
      </div>
    </Card>
  );
}
