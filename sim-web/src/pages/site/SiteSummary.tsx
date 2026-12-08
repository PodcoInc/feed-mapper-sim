import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { errorText, sim } from '../../api/client';
import { misplacedText, type Site, type SimDevice, type VerdictKind, type VerdictSummary } from '../../api/types';
import { deviceStateLabel, runStateLabel } from '../../app/results';
import { VERDICT } from './Verdicts';
import { SIM_COLOR, SIM_COLOR_SOFT } from './SimScore';
import { failureName, noDeviceTip } from '../../app/explain';
import { NoDeviceIcon } from '../../app/NoDeviceIcon';
import { ConnLabel, ErrorBanner, runName, SideBadge, Spinner } from '../../components/ui';
import type { ResultList } from '../../api/app';
import { EXPECTED, EXPECTED_ORDER, ExpectedChip, expectedColor, expectedKey, type ExpectedKey } from './expected';
import { endKey, notInstalled } from '../../app/installed';
import { StatusChip, statusOfEnd, type Status } from '../../app/StatusChip';
import { StatusSummary, type SummaryKey } from '../../app/StatusSummary';

/**
 * A site at a glance (the first tab, Overview): the score tiles, then what a run should find (the
 * simulator's own answer key) beside what the portal has (its results, the shared summary), the
 * tails that differ, how the runs went, who ran them, why some failed, and its devices. The
 * name and deleting the site are in the header (SiteDetail).
 */

/**
 * Verdicts drawn on the runs chart, by colour as the verdict table has them (app/Verdicts.tsx):
 * right (green), to look at (orange), got wrong (red); each named with the verdicts' own words.
 */
// The simulator's own score (rule 8): violet, never the tails' status colours; red only for a wrong answer.
const group = (key: string, kinds: VerdictKind[], label: string, color: string) => ({ key, kinds, label, color });
const GROUPS: { key: string; label: string; kinds: VerdictKind[]; color: string }[] = [
  group('correct', ['correct'], 'Correct', SIM_COLOR),
  group('open', ['undecided', 'unexpected'], 'Not as expected', SIM_COLOR_SOFT),
  group('wrong', ['wrong', 'missed'], 'Wrong', 'var(--color-error-500)'),
];
const SHOWN_RUNS = 40;

export function SiteSummary({
  site,
  devices,
  names,
  portal,
}: {
  site: Site;
  devices: SimDevice[];
  /** Each device's name on mapper-server (the one the app and the portal show), by MAC. */
  names?: Record<string, string>;
  /** The site on the portal (Open in portal ↗), when it is there. */
  portal: string | null;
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
  // The portal's results for the site (read through the sim-server with the mapping key).
  const [results, setResults] = useState<ResultList | null | undefined>(undefined);
  useEffect(() => {
    const load = () =>
      sim
        .siteResults(site.external_id)
        .then(setResults)
        .catch(() => setResults(null));
    void load();
    const t = window.setInterval(() => void load(), 10000);
    return () => window.clearInterval(t);
  }, [site.external_id]);

  const mine = devices.filter((d) => d.assigned.some((a) => a?.site === site.external_id));
  // The installed devices' filter: text (name, MAC with or without its dashes, cable end name) and
  // chips. Within a group the chips are OR (none on: all), across groups and with the text AND.
  const [q, setQ] = useState('');
  const [chips, setChips] = useState<Set<Chip>>(new Set());
  const toggle = (c: Chip) =>
    setChips((cur) => {
      const next = new Set(cur);
      if (!next.delete(c)) next.add(c);
      return next;
    });
  const clearFilter = () => {
    setQ('');
    setChips(new Set());
  };
  const filtering = q.trim() !== '' || chips.size > 0;
  /** The cable ends of this site a device is on: their ids and terminals (null: not in the site any more). */
  const onSite = (d: SimDevice) =>
    d.assigned.flatMap((a) => (a && a.site === site.external_id ? [{ id: a.terminal, t: site.terminals.find((t) => t.id === a.terminal) ?? null }] : []));
  const shownMine = useMemo(() => {
    const k = q.trim().toLowerCase();
    const bare = k.replace(/[-:]/g, '');
    return mine.filter((d) => {
      const here = onSite(d);
      const on = here.map((x) => x.t);
      if (k) {
        const ends = here.map((x) => x.t?.name || x.id);
        const text = [names?.[d.mac] ?? '', d.name ?? '', d.mac, ...ends].join(' ').toLowerCase();
        if (!text.includes(k) && !(bare.length > 0 && d.mac.replace(/-/g, '').toLowerCase().includes(bare))) return false;
      }
      return CHIP_GROUPS.every((g) => {
        const set = g.chips.filter((c) => chips.has(c.k));
        return set.length === 0 || set.some((c) => c.has(d, on));
      });
    });
  }, [mine, q, chips, names, site]);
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

      <Compare site={site} results={results} portal={portal} />

      <Panel
        title="Runs, oldest to newest"
        note={`Each column is a run: how many tails the engine got right${runs && runs.length > SHOWN_RUNS ? ` (the last ${SHOWN_RUNS} of ${runs.length})` : ''}`}
      >
        {/* Not read (mapper-server does not answer): said, not a spinner that never stops. */}
        {runs === null && error ? (
          <Empty>Cannot reach mapper-server: the runs show again as soon as it answers.</Empty>
        ) : runs === null ? <Spinner /> : runs.length === 0 ? <Empty>No runs on this site yet: start one in the app.</Empty> : <RunsChart runs={runs.slice(0, SHOWN_RUNS).reverse()} />}
      </Panel>

      {/* Only when a run failed; who ran each run is in the chart's hover and on the Runs tab. */}
      {stats.reasons.length > 0 && (
        <Panel title="Why runs failed">
          <Bars wide rows={stats.reasons.map(([r, n]) => ({ label: failureName(r === 'unknown' ? null : r), title: r, value: n, note: `${n}` }))} />
        </Panel>
      )}

      <Panel
        title="Devices installed here"
        right={
          mine.length > 0 && (
            <span className="ml-auto flex items-center gap-2">
              <span className="text-xs whitespace-nowrap text-gray-500 dark:text-gray-400">{filtering ? `${shownMine.length} of ${mine.length}` : `${mine.length} device${mine.length === 1 ? '' : 's'}`}</span>
              <span className="relative">
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => e.key === 'Escape' && clearFilter()}
                  placeholder="Filter: name, MAC, cable end"
                  aria-label="Filter the installed devices"
                  className="w-56 rounded-md border border-gray-300 bg-white py-1 pr-7 pl-2 text-xs text-gray-900 placeholder:text-gray-400 focus:border-brand-500 focus:outline-none dark:border-gray-600 dark:bg-gray-900 dark:text-white dark:placeholder:text-gray-500"
                />
                {filtering && (
                  <button
                    type="button"
                    onClick={clearFilter}
                    aria-label="Clear the filter"
                    title="Clear"
                    className="absolute inset-y-0 right-0 cursor-pointer px-2 text-sm text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
                  >
                    ×
                  </button>
                )}
              </span>
            </span>
          )
        }
        below={
          mine.length > 0 && (
            // Toggle chips, a group at a time; they wrap under the title on a narrow page.
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              {CHIP_GROUPS.map((g) => (
                <span key={g.title} className="flex items-center gap-1" role="group" aria-label={g.title}>
                  {g.chips.map((c) => {
                    const sel = chips.has(c.k);
                    return (
                      <button
                        key={c.k}
                        type="button"
                        aria-pressed={sel}
                        onClick={() => toggle(c.k)}
                        className={[
                          'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border-[1.5px] px-2.5 text-xs font-semibold',
                          sel ? 'border-brand-600 bg-brand-600 text-white' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800',
                        ].join(' ')}
                      >
                        {c.dot && !sel && <span className={`size-2 rounded-full ${c.dot}`} />}
                        {c.label}
                        <b className={sel ? 'text-white' : 'text-gray-900 dark:text-white'}>
                          {mine.filter((d) => c.has(d, onSite(d).map((x) => x.t))).length}
                        </b>
                      </button>
                    );
                  })}
                </span>
              ))}
              {/* Quiet, so it does not look like another filter: resets the text and the chips. */}
              {filtering && (
                <button
                  type="button"
                  onClick={clearFilter}
                  className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2 text-xs font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-white"
                >
                  <span aria-hidden>×</span> Clear filter
                </button>
              )}
            </div>
          )
        }
      >
        {mine.length === 0 ? (
          <Empty>None: a device comes here when a user installs it in the app.</Empty>
        ) : shownMine.length === 0 ? (
          <Empty>
            No device matches{q.trim() ? ` “${q.trim()}”` : ''}{chips.size ? `${q.trim() ? ' with' : ':'} ${[...chips].map((c) => CHIP_LABEL[c]).join(', ')}` : ''}.{' '}
            <button type="button" onClick={clearFilter} className="cursor-pointer text-brand-600 hover:underline dark:text-brand-400">
              Clear the filter
            </button>
          </Empty>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500 dark:text-gray-400">
                <th className="pb-1 font-medium">Device</th>
                <th className="pb-1 font-medium">Cable end</th>
                <th className="pb-1 font-medium">Connection</th>
                <th className="pb-1 text-right font-medium">Battery</th>
              </tr>
            </thead>
            <tbody>
              {shownMine.map((d) => {
                const where = [...new Set(d.assigned.flatMap((a) => (a ? [a.terminal] : [])))];
                // By name, as the app and the portal call it, shaped as head or tail.
                const named = where.map((id) => site.terminals.find((t) => t.id === id) ?? { id, name: id, side: 'head' as const });
                const up = d.power && d.state === 'online';
                return (
                  <tr key={d.mac} className="border-t border-gray-100 dark:border-gray-800">
                    <td className="py-2.5">
                      <Link className="text-brand-600 hover:underline dark:text-brand-400" to={`/devices?d=${encodeURIComponent(d.mac)}`}>
                        {names?.[d.mac] || d.name || d.mac}
                      </Link>
                      <span className="ml-2 font-mono text-xs text-gray-500 dark:text-gray-400">{d.mac}</span>
                    </td>
                    <td className="py-2.5">
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        {named.map((t) => (
                          <span key={t.id} className="inline-flex items-center gap-1.5">
                            <SideBadge side={t.side} />
                            <b className="text-gray-900 dark:text-white">{t.name || t.id}</b>
                          </span>
                        ))}
                      </span>
                    </td>
                    <td className="py-2.5">
                      {/* Rule 5: ● Online / ● Offline (red: it is installed here), the simulator's own state
                          beside it when it says more (Off, Connecting…). */}
                      <ConnLabel online={up} problem state={!up && d.state !== 'offline' ? deviceStateLabel(d.power, d.state) : undefined} />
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

function Tile({ label, value, note, alert }: { label: string; value: string | number; note: string; alert?: boolean }) {
  return (
    <div className="rounded-xl border border-gray-200 p-3 dark:border-gray-800">
      <div className="text-xs text-gray-500 dark:text-gray-400">{label}</div>
      <div className={['mt-0.5 text-2xl font-semibold', alert ? 'text-error-600 dark:text-error-400' : 'text-gray-900 dark:text-white'].join(' ')}>{value}</div>
      <div className="text-xs text-gray-500 dark:text-gray-400">{note}</div>
    </div>
  );
}

type Chip = 'head' | 'tail' | 'online' | 'offline' | 'low';
type Terminal = Site['terminals'][number];
/** The installed devices' filter chips, by group: OR within a group, AND across. */
const CHIP_GROUPS: { title: string; chips: { k: Chip; label: string; dot?: string; has: (d: SimDevice, on: (Terminal | null)[]) => boolean }[] }[] = [
  {
    title: 'Side',
    chips: [
      { k: 'head', label: 'Head', has: (_d, on) => on.some((t) => t?.side === 'head') },
      { k: 'tail', label: 'Tail', has: (_d, on) => on.some((t) => t?.side === 'tail') },
    ],
  },
  {
    title: 'Connection',
    chips: [
      { k: 'online', label: 'Online', dot: 'bg-success-500', has: (d) => d.power && d.state === 'online' },
      { k: 'offline', label: 'Offline', dot: 'bg-error-500', has: (d) => !(d.power && d.state === 'online') },
    ],
  },
  { title: 'Battery', chips: [{ k: 'low', label: 'Low battery', dot: 'bg-warning-500', has: (d) => d.battery < 20 }] },
];
const CHIP_LABEL = Object.fromEntries(CHIP_GROUPS.flatMap((g) => g.chips.map((c) => [c.k, c.label]))) as Record<Chip, string>;

/**
 * A card with a title; `right`: something of its own at the right of the title (a filter), `below`:
 * under the title, above the content (filter chips).
 */
function Panel({ title, note, right, below, children }: { title: string; note?: string; right?: React.ReactNode; below?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-gray-200 p-3 dark:border-gray-800">
      <div className={['mb-2.5 flex gap-2', right ? 'flex-wrap items-center' : 'items-baseline'].join(' ')}>
        <span className="text-sm font-semibold">{title}</span>
        {note && <span className="text-xs text-gray-500 dark:text-gray-400">{note}</span>}
        {right}
      </div>
      {below && <div className="mb-2.5">{below}</div>}
      {children}
    </div>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => <p className="text-sm text-gray-500 dark:text-gray-400">{children}</p>;

/** A column at least this wide shows its "9/10" over it; narrower, the count shows on hover only. */
const LABEL_W = 30;

/**
 * One column per run, oldest to newest: its judged tail ends stacked by verdict (right at the
 * bottom), "correct/judged" over it while the columns are wide enough, a failed run as a hatched
 * column of full height. Hover: the run's time, who ran it and its counts; a click opens it on the
 * Runs tab.
 */
function RunsChart({ runs }: { runs: VerdictSummary[] }) {
  const [, setParams] = useSearchParams();
  const [hover, setHover] = useState<number | null>(null);
  const [w, setW] = useState(800);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const ends = (v: VerdictSummary) => Object.values(v.counts ?? {}).reduce((a, n) => a + n, 0);
  const judged = (v: VerdictSummary) => (Object.entries(v.counts ?? {}) as [VerdictKind, number][]).filter(([k]) => k !== 'unknown').reduce((a, [, n]) => a + n, 0);
  const top = Math.max(1, ...runs.map(ends));
  const H = 140;
  const COL_MAX = 40;
  const colW = Math.min(COL_MAX, (w - 3 * (runs.length - 1)) / Math.max(1, runs.length));
  const labels = colW >= LABEL_W;
  const h = runs[hover ?? -1];
  const label = (v: VerdictSummary) => (v.state === 'failed' ? 'failed' : judged(v) ? `${v.counts?.correct ?? 0}/${judged(v)}` : '–');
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
          Run failed
        </span>
        {!labels && <span className="ml-auto text-gray-500 dark:text-gray-400">point at a column for its count</span>}
      </div>
      <div ref={box} className="relative" onMouseLeave={() => setHover(null)}>
        <div className="flex items-end gap-[3px] border-b border-gray-300 dark:border-gray-700" style={{ height: H + 18 }}>
          {runs.map((v, i) => {
            const n = ends(v);
            const failed = v.state === 'failed';
            return (
              <button
                type="button"
                key={v.run_id}
                title={`Open this run on the Runs tab`}
                onClick={() => setParams({ tab: 'runs', run: v.run_id })}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                className="flex h-full flex-1 cursor-pointer flex-col justify-end"
                style={{ maxWidth: COL_MAX }}
              >
                {labels && (
                  <span
                    className={['mb-0.5 block text-center text-[10.5px] leading-4 font-semibold tabular-nums', failed ? 'text-gray-500 dark:text-gray-400' : (v.counts?.wrong ?? 0) + (v.counts?.missed ?? 0) > 0 ? 'text-error-600 dark:text-error-400' : 'text-violet-700 dark:text-violet-300'].join(' ')}
                  >
                    {label(v)}
                  </span>
                )}
                {/* The column pointed at gets an outline; the others keep their colours. */}
                <span className={['flex flex-col-reverse items-stretch rounded-t', hover === i ? 'outline-2 outline-offset-1 outline-gray-700 dark:outline-gray-200' : ''].join(' ')}>
                  {failed ? (
                    <span className="block rounded-t border border-gray-400 bg-[repeating-linear-gradient(45deg,var(--color-gray-400)_0_2px,transparent_2px_5px)]" style={{ height: H - 4 }} />
                  ) : (
                    GROUPS.map((g, k) => {
                      const c = g.kinds.reduce((a, kind) => a + (v.counts?.[kind] ?? 0), 0);
                      if (!c) return null;
                      const last = GROUPS.slice(k + 1).every((x) => !x.kinds.some((kind) => v.counts?.[kind]));
                      return <span key={g.key} className={['block', last ? 'rounded-t' : ''].join(' ')} style={{ height: Math.max(3, (c / top) * (H - 4) - 2), marginTop: 2, background: g.color }} />;
                    })
                  )}
                  {!failed && n === 0 && <span className="block h-[3px] rounded-t bg-gray-300 dark:bg-gray-600" />}
                </span>
              </button>
            );
          })}
        </div>
        {h && (
          <div
            className="pointer-events-none absolute -top-2 z-10 w-60 -translate-y-full rounded-lg border border-gray-300 bg-white p-2.5 text-xs shadow-lg dark:border-gray-700 dark:bg-gray-800"
            style={{ left: `clamp(0px, ${(hover! + 0.5) * (colW + 3) - 120}px, calc(100% - 240px))` }}
          >
            <div className="flex items-baseline gap-2">
              {/* Named by when it was queued (rule 2), its id small. */}
              <span className="font-medium text-gray-900 dark:text-white">{runName(h)}</span>
              <span className="font-mono text-[10.5px] text-gray-500 dark:text-gray-400">{h.run_id.replace(/-/g, '').slice(0, 12)}</span>
              <b className="ml-auto text-gray-900 dark:text-white">{label(h)}</b>
            </div>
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
            <div className="mt-1.5 text-brand-600 dark:text-brand-400">Click: open it on the Runs tab</div>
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

/** Expected for each tail, counted by kind in the platform's order. */
function expectedCounts(site: Site): [ExpectedKey, number][] {
  const n = new Map<ExpectedKey, number>();
  for (const a of site.answers ?? []) n.set(expectedKey(a.expected), (n.get(expectedKey(a.expected)) ?? 0) + 1);
  return EXPECTED_ORDER.filter((k) => n.has(k)).map((k) => [k, n.get(k)!]);
}

/** The portal's results counted as the shared summary counts them: each tail's status, and the site's tails not installed yet. */
function resultCounts(site: Site, r: ResultList): Partial<Record<SummaryKey, number>> {
  const c: Partial<Record<SummaryKey, number>> = {};
  for (const e of r.ends) {
    if (e.cable_end.side !== 'tail') continue;
    const k = statusOfEnd(e.status, e.how, e.reason);
    c[k] = (c[k] ?? 0) + 1;
  }
  const installed = new Set(r.ends.map((e) => endKey(e.cable_end)));
  const out = notInstalled(
    site.terminals.filter((t) => t.side === 'tail'),
    installed,
  );
  if (out) c.not_installed = out;
  return c;
}

/**
 * What a run should find (the simulator's answer key, violet: only the simulator knows it) beside
 * what the portal has (the shared summary), then tail by tail: how many stand as expected, and
 * each one that does not, with why where it can be told.
 */
function Compare({ site, results, portal }: { site: Site; results: ResultList | null | undefined; portal: string | null }) {
  const [, setParams] = useSearchParams();
  const exp = expectedCounts(site);
  const total = exp.reduce((a, [, n]) => a + n, 0);
  const open = (g?: ExpectedKey) => setParams(g ? { tab: 'map', expected: g } : { tab: 'map' });
  const got = results ? resultCounts(site, results) : null;
  const diff = results ? compareTails(site, results) : null;
  return (
    <div className="space-y-2.5">
      <div className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-xl border-[1.5px] border-violet-300 bg-violet-50 px-4 py-3 dark:border-violet-500/50 dark:bg-violet-500/10">
          <div className="flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-violet-700 uppercase dark:text-violet-300">
            <span className="rounded bg-violet-600 px-1.5 text-[10px] text-white">SIM</span>
            Expected · simulator only
          </div>
          {total === 0 ? (
            <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">No tails yet: add them in the map.</p>
          ) : (
            <>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-gray-900 dark:text-white">{total}</span>
                <span className="text-sm text-gray-600 dark:text-gray-300">tail{total === 1 ? '' : 's'} · what a run should find</span>
              </div>
              <div className="mt-2 flex h-2 gap-0.5">
                {exp.map(([k, v]) => (
                  <span key={k} className="min-w-1 rounded-full" style={{ flex: `${v} 0 0`, background: expectedColor(k) }} title={`${EXPECTED[k].label} ${v}`} />
                ))}
              </div>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {exp.map(([k, v]) => (
                  <button key={k} type="button" className="cursor-pointer" title={`See them in the map: ${EXPECTED[k].label}`} onClick={() => open(k)}>
                    <ExpectedChip k={k} detail={<b className="font-bold">{v}</b>} />
                  </button>
                ))}
              </div>
              <div className="mt-2 text-xs text-gray-600 dark:text-gray-300">
                From the simulator's own wiring of this site.{' '}
                <button type="button" className="cursor-pointer font-semibold text-violet-700 hover:underline dark:text-violet-300" onClick={() => open()}>
                  See it in the map →
                </button>
              </div>
            </>
          )}
        </div>
        <div className="rounded-xl border border-gray-200 bg-white px-4 py-3 dark:border-gray-800 dark:bg-gray-900">
          <div className="flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-gray-600 uppercase dark:text-gray-300">
            Results · on the portal
            {portal && (
              <a className="ml-auto text-xs font-semibold tracking-normal text-violet-700 normal-case hover:underline dark:text-violet-300" href={portal} target="_blank" rel="noreferrer">
                Open in portal ↗
              </a>
            )}
          </div>
          <div className="mt-1.5">
            {results === undefined ? (
              <Spinner />
            ) : got ? (
              <StatusSummary counts={got} rule />
            ) : (
              <p className="text-sm text-gray-600 dark:text-gray-300">Cannot read the portal's results now: they show again as soon as mapper-server answers.</p>
            )}
          </div>
        </div>
      </div>
      {diff && diff.total > 0 && <Differ site={site.external_id} d={diff} />}
    </div>
  );
}

/** Channel pairs as a key (order does not matter) and as words ("1→1, 2→3"). */
const pairKey = (p: number[][]) => JSON.stringify([...p].map((x) => `${x[0]}:${x[1]}`).sort());
const pairText = (p: number[][]) =>
  [...p]
    .sort((x, y) => x[0] - y[0])
    .map(([h, t]) => `${h}→${t}`)
    .join(', ');

/** One tail whose portal result is not what the simulator expects. */
interface Differs {
  tail: string;
  expected: ExpectedKey;
  portal: Status | null;
  why: string;
  /** No device on it now (taken off): whether its result is kept, for the no-device icon; null: has one. */
  noDevice: boolean | null;
}

/**
 * Each tail of the answer key against its portal row: as expected when a match is matched or
 * suggested on the portal on the expected head (and its channel pairs), cannot tell is inconclusive, no head is no match,
 * cannot tell when cannot tell is right too (Either); anything else differs.
 * Why, only where it can be told: settled by a user, heads it may be alike to, run together with a
 * tail on the same line (only when the portal says cannot tell, what that causes), not tested yet;
 * else said plainly that it differs.
 */
function compareTails(site: Site, r: ResultList): { total: number; same: number; differ: Differs[] } {
  const rows = new Map(r.ends.filter((e) => e.cable_end.side === 'tail').map((e) => [e.cable_end.external_id, e]));
  const differ: Differs[] = [];
  const answers = site.answers ?? [];
  for (const a of answers) {
    const row = rows.get(a.terminal);
    const st = row?.status;
    // A match counts only on the expected head, with the expected channel pairs when both have them.
    const found = a.expected.kind === 'match' && (st === 'matched' || st === 'suggested');
    const wantHead = a.expected.head?.external_id ?? a.expected.head?.name;
    const gotHead = row?.matched_end?.external_id ?? row?.matched_end?.name;
    const otherHead = found && !!wantHead && !!gotHead && wantHead !== gotHead;
    const want = a.expected.pairs?.length ? pairKey(a.expected.pairs) : null;
    const got = row?.channel_pairs?.length ? pairKey(row.channel_pairs) : null;
    const otherPairs = found && !otherHead && want !== null && got !== null && want !== got;
    // Either: cannot tell is right too (level loads, or heads it may be alike to).
    const ok =
      (found && !otherHead && !otherPairs) ||
      (a.expected.kind === 'inconclusive' && st === 'inconclusive') ||
      (a.expected.kind === 'no_match' && st === 'no_match') ||
      (!!a.expected.either && st === 'inconclusive');
    if (ok) continue;
    const by = row?.decided_by ? (row.decided_by.name ?? row.decided_by.id) : 'a user';
    const why = otherHead
      ? `a different head: expected ${a.expected.head?.name ?? wantHead}, on the portal ${row?.matched_end?.name ?? gotHead}`
      : otherPairs
        ? `other phases on ${row?.matched_end?.name ?? gotHead}: expected ch ${pairText(a.expected.pairs!)}, on the portal ch ${pairText(row!.channel_pairs!)}`
        : !row
          ? 'not installed on the portal'
          : row.how === 'decided'
            ? `decided by ${by}`
            : row.how === 'confirmed'
              ? `confirmed by ${by}`
              : a.expected.maybe_alike?.length
                ? `may be alike to ${a.expected.maybe_alike.join(', ')}: the same waveform, a load that barely changes`
                : a.with?.length && st === 'inconclusive'
                  ? `run with ${a.with.join(', ')}: a run cannot tell which tail goes with the head`
                  : st === 'untested'
                    ? 'not tested yet'
                    : 'differs from what the simulator expects';
    // Known but with no device now (taken off): its result is still the portal's; the icon says so.
    const noDevice = row?.cable_end.installed === false ? row.status !== 'untested' : null;
    differ.push({ tail: a.terminal, expected: expectedKey(a.expected), portal: row ? statusOfEnd(row.status, row.how, row.reason) : null, why, noDevice });
  }
  differ.sort((x, y) => x.tail.localeCompare(y.tail, undefined, { numeric: true }));
  return { total: answers.length, same: answers.length - differ.length, differ };
}

/** "39 / 50 as expected", then a row per tail that differs, each opening the tail on the map. */
function Differ({ site, d }: { site: string; d: { total: number; same: number; differ: Differs[] } }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white px-4 py-3 dark:border-gray-800 dark:bg-gray-900">
      <div className="flex items-baseline gap-2">
        <span className="text-lg font-bold text-gray-900 dark:text-white">
          {d.same} / {d.total}
        </span>
        <span className="text-sm text-gray-600 dark:text-gray-300">as expected</span>
        <span className="ml-auto text-xs text-gray-500 dark:text-gray-400">tail by tail: the simulator's answer against the portal's result</span>
      </div>
      {d.differ.length > 0 && (
        <div className="mt-2 divide-y divide-gray-100 dark:divide-gray-800">
          {d.differ.map((x) => (
            <Link
              key={x.tail}
              to={`/sites/${encodeURIComponent(site)}?tab=map&tail=${encodeURIComponent(x.tail)}`}
              className="grid grid-cols-[8.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 py-1.5 text-[13px] hover:bg-gray-50 md:grid-cols-[8.5rem_auto_minmax(0,1fr)] dark:hover:bg-gray-800"
              title={`Open ${x.tail} on the map`}
            >
              <span className="flex items-center gap-1.5">
                <SideBadge side="tail" />
                <b className="text-gray-900 dark:text-white">{x.tail}</b>
                {x.noDevice !== null && <NoDeviceIcon title={noDeviceTip(x.noDevice)} />}
              </span>
              <span className="flex flex-wrap items-center gap-1.5 text-gray-600 dark:text-gray-300">
                expected <ExpectedChip k={x.expected} />→ on the portal {x.portal ? <StatusChip status={x.portal} /> : <b>none</b>}
              </span>
              <span className="col-span-2 truncate text-gray-700 md:col-span-1 dark:text-gray-200" title={x.why}>
                {x.why}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
