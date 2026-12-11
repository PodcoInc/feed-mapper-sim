import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SheetDock } from '../../app/SheetDock';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import type { ResultRow, RunSummary } from '../../api/app';
import { appErrorNode } from '../../app/ErrorText';
import { MiniRow } from '../../app/MiniRow';
import { appBase, newerDisagrees, settleRows } from '../../app/results';
import { SiteHeader, shortWhen } from '../../app/SiteHeader';
import { useSite } from '../../app/SiteLayout';
import { STATUS, StatusIcon, statusOfEnd, type Status } from '../../app/StatusChip';
import { TailSheet } from '../../app/TailSheet';
import { useTokenRenewed } from '../../app/UserBar';
import { ErrorBanner, Spinner } from '../../components/ui';
import { dayTime } from '../../components/ui/rules';
import { BottomBar } from '../../app/BottomBar';

/** The groups, conflicts first: they stand against a confirmed result and need a look before the rest. */
const GROUPS: { key: string; label: string; has: Status[]; hint?: string }[] = [
  { key: 'conflict', label: 'Conflict', has: ['conflict'], hint: 'first' },
  { key: 'to_confirm', label: 'To confirm', has: ['to_confirm'] },
  { key: 'unsure', label: 'Cannot tell', has: ['cannot_tell', 'phases_unclear'] },
  { key: 'no_head', label: 'No head', has: ['no_head'] },
];

/**
 * To settle (H), from the map's orange banner: every tail of mine a run tested that is not settled
 * yet, from every run (not only the last), grouped by status with conflicts first; a row a tail,
 * drawn small (MiniRow) with the time of the run it comes from. A tap, or "Start from the first",
 * opens its sheet; Next there goes on down the list.
 */
export default function SettleList() {
  const { user = '', site = '' } = useParams();
  const d = useSite();
  const base = appBase(user, site);
  const [params, setParams] = useSearchParams();
  const sheetTail = params.get('tail');
  const [rows, setRows] = useState<ResultRow[] | null>(null);
  const [runs, setRuns] = useState<Map<string, RunSummary>>(new Map());
  const [error, setError] = useState<ReactNode>(null);

  const load = useCallback(() => {
    d.api
      .results(site, { user })
      .then((r) => {
        setRows(settleRows(r.ends, user));
        setError(null);
      })
      .catch((e) => setError(appErrorNode(e)));
    // The runs' times (only mine can be waiting on me).
    d.api
      .runs(site, { user, limit: 200 })
      .then((list) => setRuns(new Map(list.map((r) => [r.id, r]))))
      .catch(() => undefined);
  }, [d.api, site, user]);
  useEffect(load, [load]);
  useTokenRenewed(load);

  const groups = useMemo(
    () =>
      GROUPS.map((g) => ({ ...g, rows: (rows ?? []).filter((r) => g.has.includes(statusOfEnd(r.status, r.how, r.reason))) })).filter((g) => g.rows.length),
    [rows],
  );
  // Settled tails whose newer run of yours found something else: that run waits for you (full-4 #2).
  const newer = useMemo(() => (rows ?? []).filter(newerDisagrees), [rows]);
  // What each newer run found for its tail, and when: why it waits ("↻ Newer run 12-11 14:17: no head").
  const [newerSays, setNewerSays] = useState<Map<string, string>>(new Map());
  const newerKey = newer.map((r) => `${r.cable_end.id}@${r.run_id}`).join(',');
  useEffect(() => {
    for (const r of newer) {
      if (!r.run_id) continue;
      void d.api
        .run(site, r.run_id)
        .then((v) => {
          const e = v.result?.ends.find((x) => x.cable_end.id === r.cable_end.id);
          if (!e) return;
          const what = e.outcome === 'matched' ? `found ${e.matched_end?.name ?? 'a head'}` : e.outcome === 'no_match' ? 'no head' : e.reason === 'channel_ambiguous' ? 'phases unclear' : 'cannot tell';
          setNewerSays((m) => new Map(m).set(r.cable_end.id, `↻ Newer run ${dayTime(v.queued_at)}: ${what}`));
        })
        .catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newerKey, site]);
  // The list's order, for Next: as it was when the sheet opened (a tail settled meanwhile leaves the
  // list, but Next still goes on from where it stood), skipping the ones settled since.
  const order = [...newer, ...groups.flatMap((g) => g.rows)];
  const snap = useRef<ResultRow[]>([]);
  const still = new Set(order.map((r) => r.cable_end.id));
  // Opened from an address (no snapshot yet): the list as it is.
  const from = snap.current.some((r) => r.cable_end.id === sheetTail) ? snap.current : order;
  const at = from.findIndex((r) => r.cable_end.id === sheetTail);
  const next = at >= 0 ? (from.slice(at + 1).find((r) => still.has(r.cable_end.id)) ?? null) : null;
  const open = (id: string | null) =>
    setParams((p) => {
      if (id && !snap.current.some((r) => r.cable_end.id === id)) snap.current = order;
      const n = new URLSearchParams(p);
      if (id) n.set('tail', id);
      else n.delete('tail');
      return n;
    });

  return (
    <div className="mx-auto max-w-xl pb-32">
      <SiteHeader user={user} site={site} title={`To settle${rows ? ` · ${rows.length}` : ''}`} back={{ to: base, label: 'Map' }} history={false} />
      <p className="-mt-1 mb-3 text-sm text-gray-500 dark:text-gray-400">Everything of yours not settled yet, from every run: not only the last.</p>
      {error && (
        <div className="mb-3">
          <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>
        </div>
      )}
      {rows === null && !error && <Spinner />}
      {rows && rows.length === 0 && (
        <div className="rounded-xl border border-success-400 bg-success-50 p-4 text-center text-sm text-success-700 dark:border-success-500/40 dark:bg-success-500/10 dark:text-success-400">
          Nothing of yours to settle.{' '}
          <Link to={base} className="font-semibold underline">
            Back to the map
          </Link>
        </div>
      )}
      {newer.length > 0 && (
        <section className="mb-4">
          <h2 className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold text-gray-900 dark:text-white">
            <span className="inline-flex items-center rounded-full bg-gray-100 px-1.5 py-0.5 text-gray-700 dark:bg-gray-800 dark:text-gray-200">↻</span>
            Newer run to settle {newer.length}
            <span className="text-xs font-normal text-gray-600 dark:text-gray-300">what stands stays until you settle it</span>
          </h2>
          <div className="space-y-1.5">
            {newer.map((r) => (
              <MiniRow
                key={r.cable_end.id}
                row={r}
                note={<span className="font-semibold text-gray-700 dark:text-gray-200">{newerSays.get(r.cable_end.id) ?? '↻ Newer run'}</span>}
                onOpen={() => open(r.cable_end.id)}
              />
            ))}
          </div>
        </section>
      )}
      {groups.map((g) => (
        <section key={g.key} className="mb-4">
          <h2 className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold text-gray-900 dark:text-white">
            <span className={`inline-flex items-center rounded-full px-1.5 py-0.5 ${STATUS[g.has[0]].chip}`}>
              <StatusIcon status={g.has[0]} />
            </span>
            {g.label} {g.rows.length}
            {g.hint && <span className="text-xs font-normal text-error-600 dark:text-error-400">{g.hint}</span>}
          </h2>
          <div className="space-y-1.5">
            {g.rows.map((r) => {
              const run = r.run_id ? runs.get(r.run_id) : undefined;
              return <MiniRow key={r.cable_end.id} row={r} runAt={run ? shortWhen(run.queued_at) : undefined} onOpen={() => open(r.cable_end.id)} />;
            })}
          </div>
        </section>
      ))}

      {sheetTail && (
        <SheetDock onClose={() => open(null)}>
          <TailSheet
            site={site}
            tailId={sheetTail}
            onClose={() => open(null)}
            onNext={next ? () => open(next.cable_end.id) : undefined}
            nextLabel={next ? `Next tail: ${next.cable_end.name}` : undefined}
            onChanged={load}
          />
        </SheetDock>
      )}
      {order.length > 0 && <BottomBar hidden={!!sheetTail} primary={{ label: 'Start from the first ›', onClick: () => open(order[0].cable_end.id) }} />}
    </div>
  );
}
