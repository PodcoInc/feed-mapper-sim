import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { AppError, type EndResult, type ResultRow, type RunView } from '../../api/app';
import { BottomBar } from '../../app/BottomBar';
import { MiniRow } from '../../app/MiniRow';
import { SiteHeader } from '../../app/SiteHeader';
import { appBase, runShort, who } from '../../app/results';
import { useSite } from '../../app/SiteLayout';
import { STATUS, type Status } from '../../app/StatusChip';
import { StatusSummary, type SummaryKey } from '../../app/StatusSummary';
import { saidByCard } from '../../app/TailCard';
import { TailSheet } from '../../app/TailSheet';
import { appErrorNode } from '../../app/ErrorText';
import { sameRunWires } from '../../app/explain';
import { useTokenRenewed } from '../../app/UserBar';
import { ErrorBanner, Spinner } from '../../components/ui';
import { dayTime, runName } from '../../components/ui/rules';

/** What a run's answer for a tail comes to now, as the page groups it. */
type Part = 'same' | 'to_confirm' | 'conflict' | 'unclear' | 'no_head';

/**
 * One tail of the run with what stands for it: which part it is, whether its answer still counts
 * (`live`: the run waits on it, or it was settled from this run), and its status for the row.
 */
function classify(e: EndResult, row: ResultRow | undefined): { part: Part; live: boolean; status?: Status; later?: string } {
  // What stands is this very answer: the same head on the same wires (L, as the server compares;
  // other channels after a device swap are still the same), or not connected again.
  const same =
    !!row?.how &&
    ((e.outcome === 'matched' && row.matched_end?.id === e.matched_end?.id && sameRunWires(e.channel_map, row)) ||
      (e.outcome === 'no_match' && row.status === 'no_match'));
  // A newer run was settled with this very answer: it still stands, so it counts as settled here
  // ("confirmed from the newer run of …"), not as gone. Gone only when what stands differs.
  const later = same && e.standing === 'outdated' && row?.from_run_id ? row.from_run_id : undefined;
  const live = e.standing === 'waiting' || e.standing === 'confirmed' || e.standing === 'decided' || !!later;
  if (same || e.standing === 'confirmed' || e.standing === 'decided')
    return { part: 'same', live, status: row?.status === 'no_match' ? 'not_connected' : 'matched', later };
  if (e.outcome === 'matched') return row?.status === 'conflict' && e.standing === 'waiting' ? { part: 'conflict', live, status: 'conflict' } : { part: 'to_confirm', live };
  if (e.outcome === 'no_match') return { part: 'no_head', live };
  return { part: 'unclear', live };
}

/**
 * One run's results (design D), named by its time: the shared summary of what its own answers came to, then the
 * tails in groups: to confirm (✓ / ✕ on the row), to settle (tap: the sheet; a conflict is never
 * settled on the row), matched (its answer settled; folded while anything else waits). An answer a newer run took over is grey, without buttons. Opened
 * after a run, and from the run list.
 */
export default function RunResultsPage() {
  const { user = '', site = '', runId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const d = useSite();
  const base = appBase(user, site);
  const [run, setRun] = useState<RunView | null>(null);
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [error, setError] = useState<ReactNode>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [sameOpen, setSameOpen] = useState<boolean | null>(null);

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
  // The newer runs whose settling kept this run's answers: their time, for "confirmed from the newer run of …".
  const laterIds = [...new Set(items.map((x) => x.later).filter((x): x is string => !!x))].join(',');
  const [laterAt, setLaterAt] = useState<Record<string, string>>({});
  useEffect(() => {
    for (const id of laterIds ? laterIds.split(',') : []) {
      if (laterAt[id]) continue;
      void d.api
        .run(site, id)
        .then((r) => setLaterAt((m) => ({ ...m, [id]: dayTime(r.finished_at ?? r.queued_at) })))
        .catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [laterIds, site]);
  // The summary's counts: each tail as its row shows it (the run's own answer; settled ones as settled).
  const found: Partial<Record<SummaryKey, number>> = {};
  for (const x of items) {
    const k: SummaryKey =
      x.part === 'same'
        ? (x.status ?? 'matched')
        : x.part === 'unclear'
          ? x.e.reason === 'channel_ambiguous'
            ? 'phases_unclear'
            : 'cannot_tell'
          : x.part;
    found[k] = (found[k] ?? 0) + 1;
  }
  const toConfirm = items.filter((x) => x.live && x.part === 'to_confirm');
  const toSettle = items.filter((x) => x.live && (x.part === 'conflict' || x.part === 'unclear' || x.part === 'no_head'));
  const same = items.filter((x) => x.live && x.part === 'same');
  const gone = items.filter((x) => !x.live);
  // Folded while something else waits; open when it is all there is.
  const sameShown = sameOpen ?? (toConfirm.length + toSettle.length === 0);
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
        // Kept by a newer run: drawn as settled (no "newer run" chip), the note below says by which.
        end={x.later ? { ...x.e, standing: 'confirmed' } : x.e}
        status={x.status}
        onOpen={() => open(x.e.cable_end.id)}
        sameCount={run?.result?.pairs ? run.result.pairs.some((p) => p.tail.id === x.e.cable_end.id) : undefined}
        minAmps={run?.thresholds?.min_amps ?? null}
        phases={run?.result?.pairs?.find((p) => p.tail.id === x.e.cable_end.id)?.channel_map.length}
        actions={actions && owner && x.e.standing === 'waiting' ? { busy: busy === x.e.cable_end.id, onConfirm: () => void confirm(x.e), onReject: () => void reject(x.e) } : undefined}
        note={
          x.later ? (
            <Link to={`${base}/runs/${x.later}`} className="text-brand-600 hover:underline dark:text-brand-400">
              {x.row.how === 'decided' ? 'decided' : 'confirmed'} from the newer run{laterAt[x.later] ? ` of ${laterAt[x.later]}` : ''} ›
            </Link>
          ) : undefined
        }
      />
    ) : null;

  return (
    <div className="mx-auto max-w-xl space-y-3 pb-28">
      {/* Which run: its time in the title; who ran it, its tails and its id under it. */}
      <SiteHeader user={user} site={site} title={runName(run)} back={{ to: base, label: 'Map' }} />
      {run && (
        <p className="-mt-2 text-sm text-gray-500 dark:text-gray-400">
          {owner ? 'Your run' : `${who(run.user)}'s run`} · {tails.length} tail{tails.length === 1 ? '' : 's'} · <span className="font-mono text-xs">{runShort(run.id)}</span>
        </p>
      )}
      {error && !d.blocked && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {!run && !error && <Spinner />}
      {run && (
        <>
          {/* What this run found, in the shared summary (no donut): its tails as the rows below show them. */}
          <div className="rounded-2xl border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-900">
            <StatusSummary
              size="sm"
              counts={found}
              title={
                <>
                  <b className="text-xl font-bold tracking-tight text-gray-900 dark:text-white">{tails.length}</b>
                  <span className="text-sm text-gray-600 dark:text-gray-300">tail{tails.length === 1 ? '' : 's'} · what this run found</span>
                </>
              }
            />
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
              <button type="button" onClick={() => setSameOpen(!sameShown)} className="flex w-full cursor-pointer items-center gap-2 text-left text-sm font-semibold text-gray-800 dark:text-gray-100">
                {STATUS.matched.label} · {same.length}
                <span className="text-xs font-normal text-gray-500 dark:text-gray-400">settled, nothing to do</span>
                <span className="ml-auto text-xs text-brand-600">{sameShown ? 'Hide' : 'Show'}</span>
              </button>
              {sameShown && <div className="mt-1.5 space-y-1.5">{same.map((x) => row(x, false))}</div>}
            </div>
          )}
          {gone.length > 0 && (
            <Group title={`No longer counts · ${gone.length}`} hint="A newer run or another result took over">
              {gone.map((x) => row(x, false))}
            </Group>
          )}
        </>
      )}

      <BottomBar hidden={!!sheetTail} primary={{ label: '▶ Measure again', to: `${base}?measure=1` }} />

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
