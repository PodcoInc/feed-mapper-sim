import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorText, sim } from '../api/client';
import type { ListedSource, Site, SiteCableEnd, SiteDomain, Wire } from '../api/types';
import { Badge, Button, Card, ErrorBanner, inputClass, Spinner } from '../components/ui';
import { useSim } from '../context/SimContext';
import { useSources } from '../context/useSources';

/** The smallest current the server compares (verdict.MinAmps). */
const MIN_AMPS = 2;

const splitList = (s: string) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

const withWires = (e: SiteCableEnd): SiteCableEnd => ({ ...e, wires: fitWires(e) });

/** One wire per phase, kept when phases change. */
function fitWires(e: SiteCableEnd): Wire[] {
  const w = [...(e.wires ?? [])];
  while (w.length < e.phases) w.push({ source: '' });
  return w.slice(0, e.phases);
}

/**
 * One site (design §6, §10): its name and members, and its cable ends with their wires. Each wire
 * carries a signal source; a head wire and a tail wire on the same source are the two ends of one
 * cable, so the "same line" table below is what a run should conclude.
 */
export default function SiteDetailPage() {
  const { site: id = '' } = useParams();
  const nav = useNavigate();
  const [site, setSite] = useState<Site | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      sim
        .site(id)
        .then(setSite)
        .catch((e) => setError(errorText(e))),
    [id],
  );
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Link to="/sites" className="text-sm text-brand-600 hover:underline dark:text-brand-400">
          ← Sites
        </Link>
        <h1 className="text-xl font-semibold text-gray-900 dark:text-white">{site?.name ?? id}</h1>
        <span className="font-mono text-xs text-gray-500">{id}</span>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {!site && !error && <Spinner />}
      {site && <Editor key={JSON.stringify(site)} site={site} onSaved={setSite} onDeleted={() => nav('/sites')} />}
    </div>
  );
}

function Editor({ site, onSaved, onDeleted }: { site: Site; onSaved: (s: Site) => void; onDeleted: () => void }) {
  const { sources } = useSources();
  const { devices } = useSim();
  const [name, setName] = useState(site.name);
  const [members, setMembers] = useState(site.members.join(', '));
  const [ends, setEnds] = useState<SiteCableEnd[]>(() => site.cable_ends.map((e) => ({ ...e, wires: fitWires(e) })));
  const [open, setOpen] = useState<string | null>(null);
  const [domain, setDomain] = useState<SiteDomain | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    sim
      .siteDomain(site.external_id)
      .then(setDomain)
      .catch(() => setDomain(null));
  }, [site.external_id]);

  const saved = JSON.stringify(site.cable_ends.map((e) => ({ ...e, wires: fitWires(e) })));
  const dirty = name !== site.name || members !== site.members.join(', ') || JSON.stringify(ends) !== saved;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await sim.updateSite(site.external_id, { name: name.trim(), members: splitList(members), cable_ends: ends }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (
      !window.confirm(
        `Delete site ${site.external_id} from the simulator? Only the simulator's record goes: on mapper-server its domain, assignments and results stay.`,
      )
    )
      return;
    try {
      await sim.deleteSite(site.external_id);
      onDeleted();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const setEnd = (i: number, p: Partial<SiteCableEnd>) => setEnds(ends.map((e, k) => (k === i ? withWires({ ...e, ...p }) : e)));
  const setWire = (i: number, k: number, p: Partial<Wire>) =>
    setEnds(ends.map((e, j) => (j === i ? { ...e, wires: fitWires(e).map((w, n) => (n === k ? { ...w, ...p } : w)) } : e)));

  // What is installed on each cable end now: the simulated devices assigned to it.
  const installed = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const d of devices.values()) {
      const chs = d.assigned.flatMap((a, i) => (a && a.site === site.external_id ? [{ ce: a.cable_end, ch: i + 1 }] : []));
      for (const ce of new Set(chs.map((c) => c.ce))) {
        const list = chs.filter((c) => c.ce === ce).map((c) => c.ch);
        m.set(ce, [...(m.get(ce) ?? []), `${d.label || d.mac} · ch${list.join(',')}`]);
      }
    }
    return m;
  }, [devices, site.external_id]);

  return (
    <>
      <Card
        header={
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-medium">Site</span>
            {domain === null ? (
              <Badge tone="gray">domain: ?</Badge>
            ) : domain.exists ? (
              <Badge tone="success" title={`config_version ${domain.config_version}`}>
                domain on mapper-server · {domain.devices} device{domain.devices === 1 ? '' : 's'}
              </Badge>
            ) : (
              <Badge tone="warning" title="mapper-server makes it when the first device is assigned">
                no domain on mapper-server yet
              </Badge>
            )}
            <span className="ml-auto flex gap-2">
              <Button size="xs" disabled={!dirty} loading={busy} onClick={() => void save()}>
                Save
              </Button>
              <Button
                size="xs"
                variant="secondary"
                disabled={!dirty}
                onClick={() => {
                  setName(site.name);
                  setMembers(site.members.join(', '));
                  setEnds(site.cable_ends.map((e) => ({ ...e, wires: fitWires(e) })));
                }}
              >
                Undo
              </Button>
              <Button size="xs" variant="ghost" onClick={() => void remove()}>
                Delete
              </Button>
            </span>
          </div>
        }
      >
        <div className="flex flex-wrap gap-3 text-sm">
          <label className="flex flex-col gap-1">
            Name
            <input className={`${inputClass} w-56`} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            Members (user ids)
            <input className={`${inputClass} w-72`} value={members} onChange={(e) => setMembers(e.target.value)} />
          </label>
        </div>
        {dirty && <p className="mt-3 text-xs text-warning-700 dark:text-warning-400">Not saved yet: Save at the top of this card.</p>}
        {error && (
          <div className="mt-3">
            <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>
          </div>
        )}
      </Card>

      <Card
        header={
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">Cable ends</span>
            <span className="text-xs text-gray-500 dark:text-gray-400">
              what the app offers when installing; each wire <Badge tone="violet">Simulator</Badge> carries a signal source
            </span>
          </div>
        }
      >
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-gray-500 dark:text-gray-400">
              <th className="pr-2 pb-1 font-medium">Side</th>
              <th className="pr-2 pb-1 font-medium">External id</th>
              <th className="pr-2 pb-1 font-medium">Name</th>
              <th className="pr-2 pb-1 font-medium">Phases</th>
              <th className="pr-2 pb-1 font-medium">Wires → source</th>
              <th className="pr-2 pb-1 font-medium">Installed now</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {ends.map((e, i) => {
              const key = `${i}`;
              return (
                <tr key={i} className="border-t border-gray-100 align-top dark:border-gray-800">
                  <td className="py-1 pr-2">
                    <select className={inputClass} value={e.side ?? ''} onChange={(ev) => setEnd(i, { side: ev.target.value as SiteCableEnd['side'] })} aria-label="Side">
                      <option value="">either</option>
                      <option value="head">head</option>
                      <option value="tail">tail</option>
                    </select>
                  </td>
                  <td className="py-1 pr-2">
                    <input className={`${inputClass} w-28 font-mono`} value={e.external_id} onChange={(ev) => setEnd(i, { external_id: ev.target.value })} aria-label="External id" />
                  </td>
                  <td className="py-1 pr-2">
                    <input className={`${inputClass} w-40`} value={e.name} onChange={(ev) => setEnd(i, { name: ev.target.value })} aria-label="Name" />
                  </td>
                  <td className="py-1 pr-2">
                    <select className={inputClass} value={e.phases} onChange={(ev) => setEnd(i, { phases: Number(ev.target.value) as 1 | 3 })} aria-label="Phases">
                      <option value={1}>1</option>
                      <option value={3}>3</option>
                    </select>
                  </td>
                  <td className="py-1 pr-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {fitWires(e).map((w, k) => (
                        <span key={k} className="flex items-center gap-1">
                          <span className="text-xs text-gray-500">L{k + 1}</span>
                          <select className={`${inputClass} font-mono`} value={w.source} onChange={(ev) => setWire(i, k, { source: ev.target.value })} aria-label={`L${k + 1} source`}>
                            <option value="">— none</option>
                            {(sources ?? []).map((s) => (
                              <option key={s.name} value={s.name}>
                                {s.name}
                              </option>
                            ))}
                          </select>
                        </span>
                      ))}
                      <button type="button" className="cursor-pointer text-xs text-brand-600 hover:underline dark:text-brand-400" onClick={() => setOpen(open === key ? null : key)}>
                        {open === key ? '▾ adjustments' : `▸ adjustments${adjusted(fitWires(e)) ? ' (set)' : ''}`}
                      </button>
                    </div>
                    {open === key && <Adjust wires={fitWires(e)} onChange={(k, p) => setWire(i, k, p)} />}
                  </td>
                  <td className="py-1 pr-2 text-xs text-gray-600 dark:text-gray-300">{(installed.get(e.external_id) ?? []).join('; ') || '—'}</td>
                  <td className="py-1">
                    <Button size="xs" variant="ghost" onClick={() => setEnds(ends.filter((_, k) => k !== i))}>
                      Remove
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button size="xs" variant="soft" onClick={() => setEnds([...ends, { external_id: '', name: '', side: '', phases: 1, wires: [{ source: '' }] }])}>
            Add a cable end
          </Button>
          <span className="text-xs text-gray-500 dark:text-gray-400">
            A wire with no source carries no current. Adjustments (scale, reversed, extra noise, delay) apply at this end only and keep it the same line.{' '}
            <Link className="text-brand-600 hover:underline dark:text-brand-400" to="/sources">
              Signal sources
            </Link>
          </span>
        </div>
      </Card>

      <SameLine ends={ends} sources={sources ?? []} />
    </>
  );
}

const adjusted = (ws: Wire[]) => ws.some((w) => (w.scale && w.scale !== 1) || w.invert || w.noise_a || w.delay_us);

function Adjust({ wires, onChange }: { wires: Wire[]; onChange: (k: number, p: Partial<Wire>) => void }) {
  const n = (v: string) => (v.trim() === '' ? undefined : Number(v));
  return (
    <div className="mt-2 space-y-1 rounded-lg border border-dashed border-violet-400 p-2 text-xs">
      {wires.map((w, k) => (
        <div key={k} className="flex flex-wrap items-center gap-2">
          <span className="w-6 text-gray-500">L{k + 1}</span>
          <label className="flex items-center gap-1" title="A wrong CT ratio, or only part of the current at this end (1: as is)">
            Scale
            <input type="number" step={0.1} className={`${inputClass} w-16 !py-0.5`} value={w.scale ?? ''} placeholder="1" onChange={(e) => onChange(k, { scale: n(e.target.value) })} />
          </label>
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={!!w.invert} onChange={(e) => onChange(k, { invert: e.target.checked || undefined })} />
            Reversed
          </label>
          <label className="flex items-center gap-1">
            Extra noise (A)
            <input type="number" step={0.01} className={`${inputClass} w-16 !py-0.5`} value={w.noise_a ?? ''} placeholder="0" onChange={(e) => onChange(k, { noise_a: n(e.target.value) })} />
          </label>
          <label className="flex items-center gap-1">
            Delay (µs)
            <input type="number" step={10} className={`${inputClass} w-20 !py-0.5`} value={w.delay_us ?? ''} placeholder="0" onChange={(e) => onChange(k, { delay_us: n(e.target.value) })} />
          </label>
        </div>
      ))}
    </div>
  );
}

/**
 * The wires grouped by source: who is on the same line, and what a tail there should get when its
 * CTs are clamped as assigned (installation mistakes change it for that run only).
 */
function SameLine({ ends, sources }: { ends: SiteCableEnd[]; sources: ListedSource[] }) {
  const bySource = new Map<string, { heads: string[]; tails: string[] }>();
  for (const e of ends) {
    fitWires(e).forEach((w, k) => {
      if (!w.source) return;
      const g = bySource.get(w.source) ?? { heads: [], tails: [] };
      const label = `${e.external_id}${e.phases > 1 ? ` L${k + 1}` : ''}${w.scale && w.scale !== 1 ? ` ×${w.scale}` : ''}${w.invert ? ' reversed' : ''}`;
      (e.side === 'head' ? g.heads : g.tails).push(label);
      bySource.set(w.source, g);
    });
  }
  const names = [...bySource.keys()].sort();
  const src = (n: string) => sources.find((s) => s.name === n);
  const should = (n: string): { text: string; tone: 'ok' | 'warn' | 'plain' } => {
    const s = src(n);
    const g = bySource.get(n)!;
    if (!s) return { text: `no source ${n}`, tone: 'warn' };
    if (!s.on) return { text: `be inconclusive: no current (${n} is off)`, tone: 'warn' };
    if (s.rms_a < MIN_AMPS) return { text: `be inconclusive: under ${MIN_AMPS} A`, tone: 'warn' };
    const onHeads = s.twins.filter((t) => (bySource.get(t)?.heads.length ?? 0) > 0);
    const twinHeads = onHeads.flatMap((t) => bySource.get(t)!.heads);
    if (twinHeads.length > 0) return { text: `be inconclusive: ${n} is the same as ${onHeads.join(', ')}, which is on ${twinHeads.join(', ')}`, tone: 'warn' };
    const heads = new Set(g.heads.map((h) => h.split(' ')[0]));
    if (heads.size === 0) return { text: 'not match (no head is on it)', tone: 'plain' };
    if (heads.size > 1) return { text: `be inconclusive: on more than one head (${[...heads].join(', ')})`, tone: 'warn' };
    return { text: `match ${[...heads][0]}`, tone: 'ok' };
  };
  return (
    <Card
      header={
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">Who is on the same line</span>
          <span className="text-xs text-gray-500 dark:text-gray-400">grouped by source (saved or not): what a run should conclude</span>
        </div>
      }
    >
      {names.length === 0 ? (
        <p className="text-sm text-gray-500">No wire carries a source yet.</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-gray-500 dark:text-gray-400">
              <th className="pr-4 pb-1 font-medium">Source</th>
              <th className="pr-4 pb-1 font-medium">Heads</th>
              <th className="pr-4 pb-1 font-medium">Tails</th>
              <th className="pb-1 font-medium">A tail here should</th>
            </tr>
          </thead>
          <tbody>
            {names.map((n) => {
              const g = bySource.get(n)!;
              const s = should(n);
              // Only the twins on this site matter here.
              const twins = (src(n)?.twins ?? []).filter((t) => bySource.has(t));
              return (
                <tr key={n} className="border-t border-gray-100 align-top dark:border-gray-800">
                  <td className="py-1 pr-4 font-mono">
                    {n}
                    {twins.length > 0 && <span className="ml-1 text-xs text-warning-600">= {twins.join(', ')}</span>}
                  </td>
                  <td className="py-1 pr-4">{g.heads.join(', ') || '—'}</td>
                  <td className="py-1 pr-4">{g.tails.join(', ') || '—'}</td>
                  <td className={['py-1', s.tone === 'ok' ? 'text-success-600 dark:text-success-400' : s.tone === 'warn' ? 'text-warning-600 dark:text-warning-400' : ''].join(' ')}>
                    {g.tails.length > 0 ? s.text : ''}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Card>
  );
}
