import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { appErrorText, type Assignment, type CtType, type DeviceListItem } from '../../api/app';
import { errorText, sim } from '../../api/client';
import type { Clamp, Site, SimDevice, Terminal, Three } from '../../api/types';
import { clampText, lineOf, sameClamp } from '../../app/clamps';
import { useDomain } from '../../app/useDomain';
import { UserBar } from '../../app/UserBar';
import { LineChart } from '../../components/LineChart';
import { Badge, Button, Card, ErrorBanner, inputClass } from '../../components/ui';
import { useSim } from '../../context/SimContext';

const OTHER = '__other__';

/**
 * Steps 3–5 of the app: where (a cable end from the site's list, or typed), which device (typed
 * MAC, or picked from the simulator's devices), head or tail, channels and CT models; Assign (PUT),
 * then watch its live current; Install keeps it, Cancel takes it off again. The simulator clamps the
 * CTs on the cable end's wires as assigned; installation mistakes can move them.
 */
export default function InstallPage() {
  const { user = '', site = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const d = useDomain(user, site);
  const { devices: simDevices } = useSim();
  const back = `/app/u/${encodeURIComponent(user)}/sites/${encodeURIComponent(site)}`;

  const [siteRec, setSiteRec] = useState<Site | null>(null);
  const [cts, setCts] = useState<CtType[]>([]);
  const [all, setAll] = useState<DeviceListItem[]>([]);
  const [mac, setMac] = useState(params.get('mac') ?? '');
  const [found, setFound] = useState<DeviceListItem | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [endChoice, setEndChoice] = useState('');
  const [manual, setManual] = useState({ external_id: '', name: '' });
  const [side, setSide] = useState<'head' | 'tail'>('head');
  const [channels, setChannels] = useState<{ on: boolean; ct: string }[]>([
    { on: true, ct: '' },
    { on: false, ct: '' },
    { on: false, ct: '' },
  ]);
  const [assigned, setAssigned] = useState<Assignment | null>(null);
  /** Assigned during this visit (Cancel takes it off again), not an existing one being checked. */
  const [fresh, setFresh] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    sim.site(site).then(setSiteRec).catch((e) => setError(errorText(e)));
    d.api
      .ctTypes()
      .then((list) => {
        setCts(list);
        const first = list.find((c) => c.state === 'active')?.model ?? '';
        setChannels((cs) => cs.map((c) => ({ ...c, ct: c.ct || first })));
      })
      .catch((e) => setError(appErrorText(e)));
    d.api.devices().then(setAll).catch(() => undefined);
  }, [site, d.api]);

  // Checking an installed device: start from its assignment.
  useEffect(() => {
    const m = params.get('mac');
    if (!m) return;
    d.api
      .assignment(m)
      .then((res) => {
        const a = res.assignment;
        if (!a || a.cable_ends.length === 0) return;
        setSide(a.side);
        const ce = a.cable_ends[0];
        setEndChoice(OTHER);
        setManual({ external_id: ce.external_id, name: ce.name });
        setChannels([1, 2, 3].map((n) => {
          const c = ce.channels.find((x) => x.channel === n);
          return { on: !!c, ct: c?.ct ?? '' };
        }));
        setAssigned(res);
        d.watch(m, true);
      })
      .catch((e) => setError(appErrorText(e)));
    // Once, for the device in the address.
  }, []);

  // A terminal of the site (as a field user would name what they see) preselects side and channels.
  const pickEnd = (v: string) => {
    setEndChoice(v);
    const t = siteRec?.terminals.find((e) => e.id === v);
    if (!t) return;
    setSide(t.side);
    setChannels((cs) => cs.map((c, i) => ({ ...c, on: i < t.channels })));
  };
  const end: { external_id: string; name: string } | null = useMemo(() => {
    if (endChoice === OTHER) return manual.external_id.trim() ? { external_id: manual.external_id.trim(), name: manual.name.trim() || manual.external_id.trim() } : null;
    const t: Terminal | undefined = siteRec?.terminals.find((e) => e.id === endChoice);
    return t ? { external_id: t.id, name: t.name } : null;
  }, [endChoice, manual, siteRec]);

  const lookup = async (m: string) => {
    setLookupError(null);
    setFound(null);
    try {
      setFound(await d.api.device(m.trim()));
    } catch (e) {
      setLookupError(appErrorText(e));
    }
  };

  const assign = async () => {
    if (!end) {
      setError('Choose or type a cable end');
      return;
    }
    setBusy('assign');
    setError(null);
    const target = mac.trim();
    try {
      const a = await d.api.assign(target, {
        domain: { external_id: site, name: siteRec?.name ?? site },
        side,
        cable_ends: [
          {
            external_id: end.external_id,
            name: end.name,
            channels: channels.flatMap((c, i) => (c.on ? [{ channel: i + 1, ct: c.ct }] : [])),
          },
        ],
      });
      if (!assigned) setFresh(true);
      setAssigned(a);
      // The first device makes the domain: connect now.
      if (d.conn.kind !== 'open') d.reconnect();
      d.watch(target, true);
    } catch (e) {
      setError(appErrorText(e));
    } finally {
      setBusy(null);
    }
  };

  const finish = () => {
    d.watch(mac.trim(), false);
    navigate(back);
  };

  const cancel = async () => {
    const target = mac.trim();
    d.watch(target, false);
    if (!fresh) {
      navigate(back);
      return;
    }
    setBusy('cancel');
    try {
      await d.api.unassign(target);
      navigate(back);
    } catch (e) {
      setError(appErrorText(e));
      setBusy(null);
    }
  };

  const target = mac.trim();
  const sets = d.live.get(target) ?? [];
  const w = d.watches.get(target);
  const last = sets.length ? sets[sets.length - 1].amps : null;
  const step = sets.length > 1 ? sets[1].t - sets[0].t : 200;
  const usable = [...simDevices.values()].filter((x) => x.has_token);
  const simDev = simDevices.get(target);

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <UserBar user={user} site={site} onRenewed={d.reconnect} />
      <div className="flex items-center gap-3">
        <Link to={back} className="text-sm text-brand-600 hover:underline dark:text-brand-400">
          ← {siteRec?.name ?? site}
        </Link>
        <h1 className="text-xl font-semibold text-gray-900 dark:text-white">{params.get('mac') ? 'Check a device' : 'Install a device'}</h1>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}

      <Card header={<span className="font-medium">1. Where</span>}>
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <label className="flex flex-col gap-1">
            Cable end
            <select className={inputClass} value={endChoice} onChange={(e) => pickEnd(e.target.value)}>
              <option value="">— choose</option>
              {(siteRec?.terminals ?? []).map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name === e.id ? e.id : `${e.name} (${e.id})`} · {e.side} · {e.channels} ch
                </option>
              ))}
              <option value={OTHER}>New cable end (type it)…</option>
            </select>
          </label>
          {endChoice === OTHER && (
            <>
              <label className="flex flex-col gap-1">
                External id
                <input className={`${inputClass} w-36`} value={manual.external_id} onChange={(e) => setManual({ ...manual, external_id: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1">
                Name
                <input className={`${inputClass} w-48`} value={manual.name} onChange={(e) => setManual({ ...manual, name: e.target.value })} />
              </label>
            </>
          )}
          <label className="flex flex-col gap-1">
            Side
            <select className={inputClass} value={side} onChange={(e) => setSide(e.target.value as 'head' | 'tail')}>
              <option value="head">head (switchboard end)</option>
              <option value="tail">tail (downstream end)</option>
            </select>
          </label>
        </div>
      </Card>

      <Card header={<span className="font-medium">2. Which device</span>}>
        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1">
              Device id (MAC, as scanned)
              <input
                className={`${inputClass} w-52 font-mono`}
                value={mac}
                onChange={(e) => setMac(e.target.value.toUpperCase())}
                placeholder="02-53-49-00-00-01"
                disabled={!!params.get('mac')}
              />
            </label>
            <Button size="sm" variant="secondary" disabled={!target} onClick={() => void lookup(target)} title="GET /devices/{id}">
              Look up
            </Button>
            {found && (
              <span className="flex flex-wrap items-center gap-2">
                <b>{found.name ?? found.device_id}</b>
                <Badge tone={found.state === 'active' ? 'success' : 'warning'}>{found.state}</Badge>
                <Badge tone={found.online ? 'success' : 'error'}>{found.online ? 'online' : 'offline'}</Badge>
                {found.domain ? (
                  <Badge tone={found.domain === site ? 'brand' : 'warning'}>at {found.domain_name ?? found.domain}</Badge>
                ) : (
                  <Badge tone="gray">not at any site</Badge>
                )}
              </span>
            )}
            {lookupError && <span className="text-error-600 dark:text-error-400">{lookupError}</span>}
          </div>
          {!params.get('mac') && (
            <div>
              <div className="mb-1 text-xs text-gray-500 dark:text-gray-400">
                <Badge tone="gray">Simulator</Badge> pick one of the simulated devices (the app would scan a QR code):
              </div>
              <div className="flex flex-wrap gap-2">
                {usable.length === 0 && <span className="text-gray-500">No approved simulated devices.</span>}
                {usable.map((x) => {
                  const where = all.find((a) => a.device_id === x.mac);
                  return (
                    <button
                      key={x.mac}
                      type="button"
                      onClick={() => {
                        setMac(x.mac);
                        void lookup(x.mac);
                      }}
                      className={[
                        'cursor-pointer rounded-lg border px-2.5 py-1.5 text-left text-xs',
                        mac === x.mac ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/10' : 'border-gray-200 hover:border-brand-400 dark:border-gray-700',
                      ].join(' ')}
                    >
                      <div className="font-medium text-gray-900 dark:text-white">{x.label || x.mac}</div>
                      <div className="font-mono text-gray-500">{x.mac}</div>
                      <div className={where?.domain ? 'text-warning-600 dark:text-warning-400' : 'text-gray-500'}>
                        {x.state} · {where?.domain ? `at ${where.domain}` : 'free'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </Card>

      <Card header={<span className="font-medium">3. Channels and CTs</span>}>
        <div className="space-y-2 text-sm">
          {channels.map((c, i) => (
            <div key={i} className="flex items-center gap-3">
              <label className="flex w-20 items-center gap-2">
                <input type="checkbox" checked={c.on} onChange={(e) => setChannels(channels.map((x, k) => (k === i ? { ...x, on: e.target.checked } : x)))} />
                ch{i + 1}
              </label>
              <select
                className={inputClass}
                value={c.ct}
                disabled={!c.on}
                onChange={(e) => setChannels(channels.map((x, k) => (k === i ? { ...x, ct: e.target.value } : x)))}
              >
                {cts.map((t) => (
                  <option key={t.model} value={t.model} disabled={t.state !== 'active'}>
                    {t.model} · {t.max_current} A{t.state !== 'active' ? ` (${t.state})` : ''}
                  </option>
                ))}
              </select>
              {simDev && (
                <span className="text-xs text-gray-600 dark:text-gray-300" title="Simulator: where this CT is clamped and the line it reads">
                  <Badge tone="violet">Reads</Badge>{' '}
                  {simDev.clamps[i] ? `${clampText(simDev.clamps[i]!)} · ${(siteRec && lineOf([siteRec], simDev.clamps[i]!)?.name) || 'nothing on it'}` : 'nothing'}
                  {!sameClamp(simDev.clamps[i], simDev.assigned[i]) && (
                    <Badge tone="warning" className="ml-1">
                      mistake
                    </Badge>
                  )}
                </span>
              )}
              {last && <span className="font-mono text-xs text-gray-600 dark:text-gray-300">{last[i].toFixed(2)} A</span>}
            </div>
          ))}
          <div className="flex gap-2 pt-2">
            <Button size="sm" loading={busy === 'assign'} disabled={!target} onClick={() => void assign()} title="PUT /devices/{id}/assignment">
              {assigned ? 'Assign again' : 'Assign'}
            </Button>
            {assigned && (
              <span className="self-center text-xs text-gray-500">
                {assigned.changed === false ? 'unchanged' : 'assigned'}
                {assigned.config_version !== undefined ? ` · config_version ${assigned.config_version}` : ''}
              </span>
            )}
          </div>
        </div>
      </Card>

      {simDev && siteRec && simDev.assigned.some((a) => a?.site === site) && (
        <WhereCTs d={simDev} site={siteRec} onError={setError} />
      )}

      <Card
        header={
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-medium">4. Check the current</span>
            {w && (
              <Badge tone={w.state === 'watching' ? 'success' : w.state === 'paused' ? 'warning' : 'error'}>
                {w.state}
                {w.reason ? ` · ${w.reason}` : ''}
              </Badge>
            )}
            {!assigned && <span className="text-xs text-gray-500">after Assign</span>}
          </div>
        }
      >
        {sets.length > 1 ? (
          <LineChart series={[0, 1, 2].map((k) => ({ label: `ch${k + 1}`, values: sets.map((s) => s.amps[k]) }))} stepMs={step} height={140} />
        ) : (
          <p className="text-sm text-gray-500">{assigned ? 'Waiting for live readings…' : 'Assign first; then its live current shows here.'}</p>
        )}
        {w?.state === 'paused' && <p className="mt-2 text-sm text-warning-700 dark:text-warning-400">In a run ({w.run_id?.slice(-8)}): resumes when it ends.</p>}
        <div className="mt-4 flex gap-2">
          <Button size="sm" disabled={!assigned} onClick={finish} title="watch off, back to the site">
            Install
          </Button>
          <Button size="sm" variant="secondary" loading={busy === 'cancel'} onClick={() => void cancel()} title={fresh ? 'DELETE the assignment just made' : 'Back without changes'}>
            Cancel
          </Button>
        </div>
      </Card>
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
