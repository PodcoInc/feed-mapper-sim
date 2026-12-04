import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorText, sim } from '../../api/client';
import { misplacedText, type Site, type SimDevice, type VerdictKind, type VerdictSummary } from '../../api/types';
import { deviceStateLabel, runStateLabel, when } from '../../app/results';
import { VERDICT } from '../../app/Verdicts';
import { failureName } from '../../app/explain';
import { Button, ErrorBanner, inputClass, Spinner } from '../../components/ui';
import { useConfirm } from '../../components/ui/Confirm';
import { AnswerKey } from './Workspace';
import { EndPill } from '../../app/CableEndCard';

/**
 * A site at a glance (the first tab): its name (changed here) and id, what is on it, how its runs
 * went, who ran them, why some failed, and its devices. Deleting it is here too.
 */

/**
 * Verdicts drawn on the runs chart, by colour as the verdict table has them (app/Verdicts.tsx):
 * right (green), to look at (orange), got wrong (red); each named with the verdicts' own words.
 */
const group = (key: string, kinds: VerdictKind[]) => ({ key, kinds, label: kinds.map((k) => VERDICT[k].label).join(' or '), color: VERDICT[kinds[0]].color });
const GROUPS: { key: string; label: string; kinds: VerdictKind[]; color: string }[] = [
  group('correct', ['correct']),
  group('open', ['undecided', 'unexpected']),
  group('wrong', ['wrong', 'missed']),
];
const SHOWN_RUNS = 40;

export function SiteSummary({
  site,
  devices,
  names,
  onSaved,
  onDeleted,
}: {
  site: Site;
  devices: SimDevice[];
  /** Each device's name on mapper-server (the one the app and the portal show), by MAC. */
  names?: Record<string, string>;
  onSaved: (s: Site) => void;
  onDeleted: () => void;
}) {
  const [runs, setRuns] = useState<VerdictSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const load = () =>
      sim
        .verdicts(site.external_id)
        .then((l) => {
          setRuns(l);
          setError(null);
        })
        .catch((e) => setError(errorText(e)));
    void load();
    const t = window.setInterval(() => void load(), 10000);
    return () => window.clearInterval(t);
  }, [site.external_id]);

  const mine = devices.filter((d) => d.assigned.some((a) => a?.site === site.external_id));
  const online = mine.filter((d) => d.power && d.state === 'online').length;
  const heads = site.terminals.filter((t) => t.side === 'head').length;
  const tails = site.terminals.length - heads;

  const stats = useMemo(() => {
    const list = runs ?? [];
    const totals: Partial<Record<VerdictKind, number>> = {};
    for (const v of list) for (const [k, n] of Object.entries(v.counts ?? {})) totals[k as VerdictKind] = (totals[k as VerdictKind] ?? 0) + n;
    const judged = (Object.entries(totals) as [VerdictKind, number][]).filter(([k]) => k !== 'unknown').reduce((a, [, n]) => a + n, 0);
    const byUser = new Map<string, { name: string; runs: number; failed: number }>();
    const reasons = new Map<string, number>();
    for (const v of list) {
      const u = byUser.get(v.user.id) ?? { name: v.user.name ?? v.user.id, runs: 0, failed: 0 };
      u.runs++;
      if (v.state === 'failed') {
        u.failed++;
        const r = v.failure_reason ?? 'unknown';
        reasons.set(r, (reasons.get(r) ?? 0) + 1);
      }
      byUser.set(v.user.id, u);
    }
    return {
      total: list.length,
      done: list.filter((v) => v.state === 'done').length,
      failed: list.filter((v) => v.state === 'failed').length,
      totals,
      judged,
      users: [...byUser.values()].sort((a, b) => b.runs - a.runs),
      reasons: [...reasons.entries()].sort((a, b) => b[1] - a[1]),
    };
  }, [runs]);

  return (
    <div className="space-y-4">
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      <Identity site={site} onSaved={onSaved} onDeleted={onDeleted} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Tile label="Runs" value={stats.total} note={stats.total ? `${stats.done} done · ${stats.failed} failed` : 'none yet'} />
        <Tile
          label="Answers right"
          value={stats.judged ? `${Math.round(((stats.totals.correct ?? 0) / stats.judged) * 100)}%` : '—'}
          note={stats.judged ? `${stats.totals.correct ?? 0} of ${stats.judged} ends judged` : 'no ends judged yet'}
        />
        <Tile label="Wrong answers" value={stats.totals.wrong ?? 0} note="a confident wrong match" alert={(stats.totals.wrong ?? 0) > 0} />
        <Tile label="Devices" value={mine.length} note={mine.length ? `${online} online` : 'none installed'} />
        <Tile label="Cable ends" value={site.terminals.length} note={`${heads} head · ${tails} tail · ${site.instances.length} line${site.instances.length === 1 ? '' : 's'}`} />
      </div>

      {/* A device installed on another cable end than the app says (the latest judged run): the
          verdict follows the real clamp, so only this says the install is wrong. */}
      {(() => {
        // Each device as its newest judged run found it: a tail by the newest run that tested it,
        // a head (in every run) by the newest judged run.
        const wrong: NonNullable<VerdictSummary['installed_wrong']> = [];
        const seen = new Set<string>();
        let newest = true;
        for (const v of runs ?? []) {
          if (!v.counts) continue;
          for (const m of v.installed_wrong ?? []) if (!seen.has(m.device_id) && (newest || v.tail_device_ids.includes(m.device_id))) wrong.push(m);
          v.tail_device_ids.forEach((id) => seen.add(id));
          if (newest) (v.installed_wrong ?? []).forEach((m) => seen.add(m.device_id));
          newest = false;
        }
        return wrong.length > 0 ? (
          <div className="rounded-xl border border-warning-300 bg-warning-50 px-4 py-2.5 text-sm text-warning-800 dark:border-warning-500/40 dark:bg-warning-500/15 dark:text-warning-200">
            <b>
              Installed wrong: {wrong.length} device{wrong.length === 1 ? '' : 's'} ({wrong.map((m) => m.name || m.device_id).join(', ')})
            </b>
            <ul className="mt-0.5 list-disc pl-5 text-xs">
              {wrong.map((m) => (
                <li key={m.device_id} title={m.device_id}>
                  {misplacedText(m)}: move the CT, or install it on {m.clamped_on || 'its cable end'} in the app.
                </li>
              ))}
            </ul>
          </div>
        ) : null;
      })()}

      <AnswerKey site={site} />

      <Panel title="Runs, oldest to newest" note={runs && runs.length > SHOWN_RUNS ? `the last ${SHOWN_RUNS} of ${runs.length}` : undefined}>
        {/* Not read (mapper-server does not answer): said, not a spinner that never stops. */}
        {runs === null && error ? (
          <Empty>Cannot reach mapper-server: the runs show again as soon as it answers.</Empty>
        ) : runs === null ? <Spinner /> : runs.length === 0 ? <Empty>No runs on this site yet: start one in the app.</Empty> : <RunsChart runs={runs.slice(0, SHOWN_RUNS).reverse()} />}
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Runs by user">
          {stats.users.length === 0 ? (
            <Empty>No one has run a test here yet.</Empty>
          ) : (
            <Bars rows={stats.users.map((u) => ({ label: u.name, value: u.runs, note: u.failed ? `${u.runs} run${u.runs === 1 ? '' : 's'} · ${u.failed} failed` : `${u.runs} run${u.runs === 1 ? '' : 's'}` }))} />
          )}
        </Panel>
        <Panel title="Why runs failed">
          {stats.reasons.length === 0 ? <Empty>{stats.total ? 'No run failed.' : 'No runs yet.'}</Empty> : <Bars wide rows={stats.reasons.map(([r, n]) => ({ label: failureName(r === 'unknown' ? null : r), title: r, value: n, note: `${n}` }))} />}
        </Panel>
      </div>

      <Panel title="Devices installed here">
        {mine.length === 0 ? (
          <Empty>None: a device comes here when a user installs it in the app.</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500 dark:text-gray-400">
                <th className="pb-1 font-medium">Device</th>
                <th className="pb-1 font-medium">Cable end</th>
                <th className="pb-1 font-medium">Network</th>
                <th className="pb-1 text-right font-medium">Battery</th>
              </tr>
            </thead>
            <tbody>
              {mine.map((d) => {
                const where = [...new Set(d.assigned.flatMap((a) => (a ? [a.terminal] : [])))];
                // By name, as the app and the portal call it, shaped as head or tail.
                const named = where.map((id) => site.terminals.find((t) => t.id === id) ?? { id, name: id, side: 'head' as const });
                const up = d.power && d.state === 'online';
                return (
                  <tr key={d.mac} className="border-t border-gray-100 dark:border-gray-800">
                    <td className="py-2.5">
                      <Link className="text-brand-600 hover:underline dark:text-brand-400" to={`/devices?d=${encodeURIComponent(d.mac)}`}>
                        {names?.[d.mac] || d.label || d.mac}
                      </Link>
                      <span className="ml-2 font-mono text-xs text-gray-500 dark:text-gray-400">{d.mac}</span>
                      {names?.[d.mac] && d.label && d.label !== names[d.mac] && (
                        <span className="ml-2 text-xs text-gray-500 dark:text-gray-400" title="Its label in the simulator">
                          sim: {d.label}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5">
                      <span className="inline-flex flex-wrap gap-1">
                        {named.map((t) => (
                          <EndPill key={t.id} side={t.side} name={t.name || t.id} />
                        ))}
                      </span>
                    </td>
                    <td className="py-2.5">
                      <span className="inline-flex items-center gap-1.5">
                        <span className={['h-2 w-2 rounded-full', up ? 'bg-success-500' : d.power ? 'bg-warning-500' : 'bg-gray-400'].join(' ')} />
                        {deviceStateLabel(d.power, d.state)}
                      </span>
                    </td>
                    <td className={['py-1.5 text-right', d.battery < 20 ? 'text-error-600 dark:text-error-400' : ''].join(' ')}>{d.battery}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}

/** Name (changed in place, saved on Enter or leaving it), id, and deleting the site. */
function Identity({ site, onSaved, onDeleted }: { site: Site; onSaved: (s: Site) => void; onDeleted: () => void }) {
  const confirm = useConfirm();
  const [name, setName] = useState(site.name);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setName(site.name), [site.name]);
  const save = async () => {
    const n = name.trim();
    if (!n || n === site.name) return setName(site.name);
    try {
      onSaved(await sim.updateSite(site.external_id, { name: n }));
    } catch (e) {
      setError(errorText(e));
      setName(site.name);
    }
  };
  const remove = async () => {
    // Devices still assigned there on mapper-server: they come off first (the sim-server refuses).
    const d = await sim.siteDomain(site.external_id).catch(() => null);
    if (d?.exists && d.devices > 0) {
      await confirm({
        title: `Site ${site.external_id} cannot be deleted yet`,
        message: `${d.devices} device${d.devices === 1 ? ' is' : 's are'} still assigned to ${site.external_id} on mapper-server: take ${d.devices === 1 ? 'it' : 'them'} off first.`,
        cancelOnly: true,
      });
      return;
    }
    const ok = await confirm({
      title: `Delete site ${site.external_id}?`,
      message: "Only the simulator's record goes: on the portal the site, its devices and results stay.",
      confirm: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      await sim.deleteSite(site.external_id);
      onDeleted();
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <div className="flex flex-wrap items-end gap-4">
      <label className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-300">
        Name
        <input
          className={`${inputClass} w-64`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={(e) => e.key === 'Enter' && void save()}
          title="Saved on Enter or when you leave the field"
        />
      </label>
      <div className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-300">
        External id
        <span className="py-2 font-mono text-sm text-gray-900 dark:text-white">{site.external_id}</span>
      </div>
      <span className="pb-2 text-xs text-gray-500 dark:text-gray-400">made {when(site.created_at)} · every app user may enter it</span>
      <Button variant="secondary" size="sm" className="ml-auto" onClick={() => void remove()}>
        Delete site
      </Button>
      {error && (
        <div className="w-full">
          <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>
        </div>
      )}
    </div>
  );
}

function Tile({ label, value, note, alert }: { label: string; value: string | number; note: string; alert?: boolean }) {
  return (
    <div className="rounded-xl border border-gray-200 p-3 dark:border-gray-800">
      <div className="text-xs text-gray-500 dark:text-gray-400">{label}</div>
      <div className={['mt-0.5 text-2xl font-semibold', alert ? 'text-error-600 dark:text-error-400' : 'text-gray-900 dark:text-white'].join(' ')}>{value}</div>
      <div className="text-xs text-gray-500 dark:text-gray-400">{note}</div>
    </div>
  );
}

function Panel({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-gray-200 p-3 dark:border-gray-800">
      <div className="mb-2.5 flex items-baseline gap-2">
        <span className="text-sm font-semibold">{title}</span>
        {note && <span className="text-xs text-gray-500 dark:text-gray-400">{note}</span>}
      </div>
      {children}
    </div>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => <p className="text-sm text-gray-500 dark:text-gray-400">{children}</p>;

/**
 * One column per run: its judged ends stacked by verdict (right at the bottom), a failed run as a
 * hatched column of full height. Hover a column for the run.
 */
function RunsChart({ runs }: { runs: VerdictSummary[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const ends = (v: VerdictSummary) => Object.values(v.counts ?? {}).reduce((a, n) => a + n, 0);
  const top = Math.max(1, ...runs.map(ends));
  const H = 140;
  const h = runs[hover ?? -1];
  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600 dark:text-gray-300">
        {GROUPS.map((g) => (
          <span key={g.key} className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: g.color }} />
            {g.label}
          </span>
        ))}
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm border border-gray-400 bg-[repeating-linear-gradient(45deg,var(--color-gray-400)_0_2px,transparent_2px_4px)]" />
          run failed
        </span>
        <span className="ml-auto text-gray-500 dark:text-gray-400">height: tail ends judged in the run</span>
      </div>
      <div className="relative" onMouseLeave={() => setHover(null)}>
        <div className="flex items-end gap-[2px] border-b border-gray-300 dark:border-gray-700" style={{ height: H }}>
          {runs.map((v, i) => {
            const n = ends(v);
            const failed = v.state === 'failed';
            return (
              <div
                key={v.run_id}
                // The bar pointed at gets an outline; the others keep their colours.
                className={['flex h-full flex-1 cursor-default flex-col-reverse items-stretch rounded-t', hover === i ? 'outline-2 outline-offset-1 outline-gray-700 dark:outline-gray-200' : ''].join(' ')}
                style={{ maxWidth: 28 }} onMouseEnter={() => setHover(i)}>
                {failed ? (
                  <div
                    className={['rounded-t border border-gray-400 bg-[repeating-linear-gradient(45deg,var(--color-gray-400)_0_2px,transparent_2px_5px)]'].join(' ')}
                    style={{ height: H - 4 }}
                  />
                ) : (
                  GROUPS.map((g, k) => {
                    const c = g.kinds.reduce((a, kind) => a + (v.counts?.[kind] ?? 0), 0);
                    if (!c) return null;
                    const last = GROUPS.slice(k + 1).every((x) => !x.kinds.some((kind) => v.counts?.[kind]));
                    return (
                      <div
                        key={g.key}
                        className={last ? 'rounded-t' : ''}
                        style={{ height: Math.max(3, (c / top) * (H - 4) - 2), marginTop: 2, background: g.color }}
                      />
                    );
                  })
                )}
                {!failed && n === 0 && <div className="h-[3px] rounded-t bg-gray-300 dark:bg-gray-600" />}
              </div>
            );
          })}
        </div>
        {h && (
          <div
            className="pointer-events-none absolute -top-2 z-10 w-60 -translate-y-full rounded-lg border border-gray-300 bg-white p-2.5 text-xs shadow-lg dark:border-gray-700 dark:bg-gray-800"
            style={{ left: `clamp(0px, calc(${((hover! + 0.5) / runs.length) * 100}% - 120px), calc(100% - 240px))` }}
          >
            <div className="font-medium text-gray-900 dark:text-white">{when(h.queued_at)}</div>
            <div className="text-gray-500 dark:text-gray-400">
              by {h.user.name ?? h.user.id} · {h.tail_device_ids.length} tail device{h.tail_device_ids.length === 1 ? '' : 's'}
            </div>
            {h.state === 'failed' ? (
              <div className="mt-1 text-error-600 dark:text-error-400" title={h.failure_reason ?? undefined}>
                Failed: {failureName(h.failure_reason)}
              </div>
            ) : (
              <div className="mt-1 space-y-0.5">
                {(Object.entries(h.counts ?? {}) as [VerdictKind, number][])
                  .filter(([, n]) => n)
                  .map(([k, n]) => (
                    <div key={k} className="flex justify-between text-gray-700 dark:text-gray-200">
                      <span>{VERDICT[k].label}</span>
                      <span className="font-medium">{n}</span>
                    </div>
                  ))}
                {!ends(h) && <div className="text-gray-500">{h.state === 'done' ? 'no tail ends judged' : runStateLabel(h.state)}</div>}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Horizontal bars of one measure, each labelled with its value. */
/** `wide`: room for a few words as the label (why runs failed); `title`: shown on hover (a code). */
function Bars({ rows, wide = false }: { rows: { label: string; value: number; note: string; mono?: boolean; title?: string }[]; wide?: boolean }) {
  const top = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <div key={r.label} className={['grid items-center gap-3 text-sm', wide ? 'grid-cols-[14rem_minmax(0,1fr)]' : 'grid-cols-[8rem_minmax(0,1fr)]'].join(' ')}>
          <span className={['truncate', r.mono ? 'font-mono text-xs' : ''].join(' ')} title={r.title ?? r.label}>
            {r.label}
          </span>
          <span className="flex items-center gap-2">
            <span className="h-3 rounded-r" style={{ width: `${Math.max(2, (r.value / top) * 75)}%`, background: 'var(--color-brand-500)' }} />
            <span className="shrink-0 text-xs text-gray-600 dark:text-gray-300">{r.note}</span>
          </span>
        </div>
      ))}
    </div>
  );
}
