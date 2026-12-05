import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AppError, type EndResult, type ResultRow, type RunView } from '../../api/app';
import { MiniRow } from '../../app/MiniRow';
import { appBase, when } from '../../app/results';
import { useSite } from '../../app/SiteLayout';
import { STATUS, type Status } from '../../app/StatusChip';
import { saidByCard } from '../../app/TailCard';
import { TailSheet } from '../../app/TailSheet';
import { appErrorNode } from '../../app/ErrorText';
import { useTokenRenewed } from '../../app/UserBar';
import { ErrorBanner, Spinner } from '../../components/ui';

/** The donut's parts, in order: what a run's answer for a tail comes to now. */
type Part = 'same' | 'to_confirm' | 'conflict' | 'unclear' | 'no_head';
const PARTS: { k: Part; label: string; color: string }[] = [
  { k: 'same', label: 'Same as confirmed', color: STATUS.matched.color },
  { k: 'to_confirm', label: 'To confirm', color: STATUS.to_confirm.color },
  { k: 'conflict', label: 'Conflict', color: STATUS.conflict.color },
  { k: 'unclear', label: 'Cannot tell', color: STATUS.cannot_tell.color },
  { k: 'no_head', label: 'No head', color: STATUS.no_head.color },
];

/** [[head, tail]…] of a run's map or a row, sorted, to compare. */
const key = (p: number[][] | null | undefined) => JSON.stringify([...(p ?? [])].sort());

/**
 * One tail of the run with what stands for it: which part it is, whether its answer still counts
 * (`live`: the run waits on it, or it was settled from this run), and its status for the row.
 */
function classify(e: EndResult, row: ResultRow | undefined): { part: Part; live: boolean; status?: Status } {
  const live = e.standing === 'waiting' || e.standing === 'confirmed' || e.standing === 'decided';
  const pairs = (e.channel_map ?? []).map((p) => [p.head.channel, p.tail.channel]);
  // What stands is this very answer: the same head with the same phases, or not connected again.
  const same =
    !!row?.how &&
    ((e.outcome === 'matched' && row.matched_end?.id === e.matched_end?.id && key(row.channel_pairs) === key(pairs)) ||
      (e.outcome === 'no_match' && row.status === 'no_match'));
  if (same || e.standing === 'confirmed' || e.standing === 'decided')
    return { part: 'same', live, status: row?.status === 'no_match' ? 'not_connected' : 'matched' };
  if (e.outcome === 'matched') return row?.status === 'conflict' && e.standing === 'waiting' ? { part: 'conflict', live, status: 'conflict' } : { part: 'to_confirm', live };
  if (e.outcome === 'no_match') return { part: 'no_head', live };
  return { part: 'unclear', live };
}

/**
 * This run's results (design D): a donut of what its tails came to, then the tails in groups: to
 * confirm (✓ / ✕ on the row), to settle (tap: the sheet; a conflict is never settled on the row),
 * the same as confirmed (folded). An answer a newer run took over is grey, without buttons. Opened
 * after a run, and from the run list.
 */
export default function RunResultsPage() {
  const { user = '', site = '', runId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const d = useSite();
  const base = appBase(user, site);
  const [run, setRun] = useState<RunView | null>(null);
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [error, setError] = useState<ReactNode>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [sameOpen, setSameOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const [r, res] = await Promise.all([d.api.run(site, runId), d.api.results(site)]);
      setRun(r);
      setRows(res.ends);
      setError(null);
    } catch (e) {
      setError(appErrorNode(e));
    }
  }, [d.api, site, runId]);
  useEffect(() => {
    void load();
  }, [load]);
  useTokenRenewed(load);

  const owner = run?.user.id === user;
  const tails = useMemo(() => (run?.result?.ends ?? []).filter((e) => e.cable_end.side === 'tail'), [run]);
  const items = tails.map((e) => {
    const row = rows.find((r) => r.cable_end.id === e.cable_end.id);
    return { e, row, ...classify(e, row) };
  });
  const count = (k: Part) => items.filter((x) => x.part === k).length;
  const toConfirm = items.filter((x) => x.live && x.part === 'to_confirm');
  const toSettle = items.filter((x) => x.live && (x.part === 'conflict' || x.part === 'unclear' || x.part === 'no_head'));
  const same = items.filter((x) => x.live && x.part === 'same');
  const gone = items.filter((x) => !x.live);
  // The sheet's Next: the next one to act on, in the order listed.
  const order = [...toConfirm, ...toSettle].map((x) => x.e.cable_end.id);
  const sheetTail = params.get('tail');
  const open = (id: string) => setParams({ tail: id });
  const nextId = sheetTail ? order[order.indexOf(sheetTail) + 1] : undefined;
  const nextName = nextId ? tails.find((e) => e.cable_end.id === nextId)?.cable_end.name : undefined;

  const confirm = async (e: EndResult) => {
    setBusy(e.cable_end.id);
    try {
      await d.api.confirm(site, e.cable_end.id, { run_id: runId });
      await load();
    } catch (err) {
      // Something confirmed is in the way, or more than the row knew: the sheet says what.
      if (saidByCard(err) || (err instanceof AppError && err.status === 409)) open(e.cable_end.id);
      else setError(appErrorNode(err));
    } finally {
      setBusy(null);
    }
  };
  const reject = async (e: EndResult) => {
    setBusy(e.cable_end.id);
    try {
      await d.api.reject(site, e.cable_end.id, { run_id: runId });
      await load();
    } catch (err) {
      if (err instanceof AppError && err.status === 409) open(e.cable_end.id);
      else setError(appErrorNode(err));
    } finally {
      setBusy(null);
    }
  };

  const row = (x: (typeof items)[number], actions: boolean) =>
    x.row ? (
      <MiniRow
        key={x.e.cable_end.id}
        row={x.row}
        end={x.e}
        status={x.status}
        onOpen={() => open(x.e.cable_end.id)}
        actions={actions && owner && x.e.standing === 'waiting' ? { busy: busy === x.e.cable_end.id, onConfirm: () => void confirm(x.e), onReject: () => void reject(x.e) } : undefined}
      />
    ) : null;

  return (
    <div className="mx-auto max-w-xl space-y-3 pb-28">
      <div className="flex items-center gap-2 text-sm">
        <Link to={base} className="text-brand-600 hover:underline dark:text-brand-400">
          ‹ Map
        </Link>
        <b className="text-gray-900 dark:text-white">This run's results</b>
        <Link to={`${base}/runs`} className="ml-auto text-xs text-brand-600 hover:underline dark:text-brand-400">
          All runs ›
        </Link>
      </div>
      {error && !d.blocked && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {!run && !error && <Spinner />}
      {run && (
        <>
          <div className="flex items-center gap-4 rounded-2xl border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-900">
            <Donut parts={PARTS.map((p) => ({ ...p, n: count(p.k) }))} total={tails.length} />
            <div className="min-w-0 flex-1">
              <div className="text-xs text-gray-500 dark:text-gray-400">
                {when(run.finished_at ?? run.queued_at).slice(5, 16)} · {tails.length} tail{tails.length === 1 ? '' : 's'}
                {!owner && ` · ${run.user.name ?? run.user.id}'s run`}
              </div>
              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
                {PARTS.filter((p) => count(p.k)).map((p) => (
                  <span key={p.k} className="inline-flex items-center gap-1 text-[13px] text-gray-800 dark:text-gray-100">
                    <span className="inline-block size-2.5 rounded-full" style={{ background: p.color }} />
                    {p.label} <b>{count(p.k)}</b>
                  </span>
                ))}
              </div>
            </div>
          </div>
          {run.state !== 'done' && <p className="text-sm text-gray-600 dark:text-gray-300">This run is {run.state}: no results{run.state === 'failed' ? '' : ' yet'}.</p>}

          {toConfirm.length > 0 && (
            <Group title={`To confirm · ${toConfirm.length}`} hint="Check on site, then confirm">
              {toConfirm.map((x) => row(x, true))}
            </Group>
          )}
          {toSettle.length > 0 && (
            <Group title={`To settle · ${toSettle.length}`} hint="Tap one to see why">
              {toSettle.map((x) => row(x, false))}
            </Group>
          )}
          {same.length > 0 && (
            <div>
              <button type="button" onClick={() => setSameOpen(!sameOpen)} className="flex w-full cursor-pointer items-center gap-2 text-left text-sm font-semibold text-gray-800 dark:text-gray-100">
                Same as confirmed · {same.length}
                <span className="text-xs font-normal text-gray-500 dark:text-gray-400">nothing to do</span>
                <span className="ml-auto text-xs text-brand-600">{sameOpen ? 'Hide' : 'Show'}</span>
              </button>
              {sameOpen && <div className="mt-1.5 space-y-1.5">{same.map((x) => row(x, false))}</div>}
            </div>
          )}
          {gone.length > 0 && (
            <Group title={`No longer counts · ${gone.length}`} hint="A newer run or another result took over">
              {gone.map((x) => row(x, false))}
            </Group>
          )}
        </>
      )}

      <div className={['app-bar fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white px-4 py-3 dark:border-gray-800 dark:bg-gray-900', sheetTail ? 'hidden' : ''].join(' ')}>
        <div className="mx-auto flex max-w-xl gap-2">
          <Link to={base} className="flex-1 rounded-xl border border-brand-300 py-2.5 text-center text-sm font-semibold text-brand-700 dark:text-brand-300">
            See the map
          </Link>
          <button type="button" onClick={() => navigate(`${base}/measure`)} className="flex-1 cursor-pointer rounded-xl bg-brand-500 py-2.5 text-sm font-semibold text-white hover:bg-brand-600">
            ▶ Measure again
          </button>
        </div>
      </div>

      {sheetTail && (
        <div className="fixed inset-x-0 bottom-0 z-30 mx-auto w-full max-w-xl">
          <TailSheet
            site={site}
            tailId={sheetTail}
            runId={runId}
            onClose={() => setParams({})}
            onNext={nextId ? () => open(nextId) : undefined}
            nextLabel={nextName ? `Next: ${nextName}` : undefined}
            onChanged={load}
          />
        </div>
      )}
    </div>
  );
}

function Group({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <div>
      <div className="flex items-baseline gap-2">
        <b className="text-sm text-gray-800 dark:text-gray-100">{title}</b>
        <span className="text-xs text-gray-500 dark:text-gray-400">{hint}</span>
      </div>
      <div className="mt-1.5 space-y-1.5">{children}</div>
    </div>
  );
}

/** A ring of the tails' parts; the total in the middle. */
function Donut({ parts, total }: { parts: { k: string; n: number; color: string; label: string }[]; total: number }) {
  const R = 40;
  const C = 2 * Math.PI * R;
  let at = 0;
  return (
    <svg viewBox="0 0 100 100" className="size-24 shrink-0" role="img" aria-label={parts.filter((p) => p.n).map((p) => `${p.label} ${p.n}`).join(', ')}>
      <circle cx={50} cy={50} r={R} fill="none" stroke="var(--color-gray-100)" strokeWidth={14} />
      {total > 0 &&
        parts
          .filter((p) => p.n)
          .map((p) => {
            const len = (p.n / total) * C;
            const el = (
              <circle
                key={p.k}
                cx={50}
                cy={50}
                r={R}
                fill="none"
                stroke={p.color}
                strokeWidth={14}
                strokeDasharray={`${Math.max(0, len - 1.5)} ${C - Math.max(0, len - 1.5)}`}
                strokeDashoffset={-at}
                transform="rotate(-90 50 50)"
              />
            );
            at += len;
            return el;
          })}
      <text x={50} y={49} textAnchor="middle" fontSize={20} fontWeight={700} fill="var(--color-gray-900)">
        {total}
      </text>
      <text x={50} y={64} textAnchor="middle" fontSize={10} fill="var(--color-gray-500)">
        {total === 1 ? 'tail' : 'tails'}
      </text>
    </svg>
  );
}
