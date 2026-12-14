import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { SheetDock } from '../../app/SheetDock';
import { useParams, useSearchParams } from 'react-router-dom';
import { AppError, type EndResult, type ResultRow, type RunAction, type RunView } from '../../api/app';
import { AFTER_THE_RUN_CLASS, RunActionLines } from '../../app/runActions';
import { MiniRow } from '../../app/MiniRow';
import { newerAgrees } from '../../app/results';
import { SiteHeader } from '../../app/SiteHeader';
import { appBase, runShort, who } from '../../app/results';
import { useSite } from '../../app/SiteLayout';
import { STATUS, type Status } from '../../app/StatusChip';
import { saidByCard } from '../../app/TailCard';
import { TailSheet } from '../../app/TailSheet';
import { appErrorNode } from '../../app/ErrorText';
import { useTokenRenewed } from '../../app/UserBar';
import { ErrorBanner, Spinner } from '../../components/ui';
import { runName } from '../../components/ui/rules';

/** What the run found for a tail: the page's groups and its summary (a run is a record). */
type Found = 'found' | 'phases_unclear' | 'cannot_tell' | 'no_head' | 'not_recorded';

const FOUND: { k: Found; label: string; icon: string; status: Status }[] = [
  { k: 'found', label: 'Found a head', icon: '✓', status: 'matched' },
  { k: 'phases_unclear', label: 'Phases unclear', icon: '≈', status: 'phases_unclear' },
  { k: 'cannot_tell', label: 'Cannot tell', icon: '≈', status: 'cannot_tell' },
  { k: 'no_head', label: 'No head', icon: '✕', status: 'no_head' },
  { k: 'not_recorded', label: 'Not recorded', icon: '○', status: 'not_tested' },
];

/** The run's own answer for a tail, whatever stands now (later runs, confirming, clearing are the site's). */
function foundOf(e: EndResult): Found {
  if (e.outcome === 'matched') return 'found';
  if (e.outcome === 'no_match') return 'no_head';
  return e.reason === 'channel_ambiguous' ? 'phases_unclear' : e.reason === 'capture_missing' ? 'not_recorded' : 'cannot_tell';
}

/**
 * One run's results (a run is a record, 2026-12-11): named by its time, a summary of what the run
 * found, then its tails grouped the same way: Found a head, Phases unclear, Cannot tell, No head.
 * Its groups and counts are the run's own; what people did with its answers since (confirm, Not right,
 * decide, replace, clear) shows under each tail as fixed history, tagged "After the run". Where a tail
 * stands now (a newer run, say) is the site's.
 * The one exception is the run's owner: their answers still waiting come first, "To settle" (✓ / ✕
 * on a head found; the others in the sheet), and are not listed again below. Opened after a run,
 * and from the run list; a tail opens its sheet in record mode.
 */
export default function RunResultsPage() {
  const { user = '', site = '', runId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const d = useSite();
  const base = appBase(user, site);
  const [run, setRun] = useState<RunView | null>(null);
  const [rows, setRows] = useState<ResultRow[]>([]);
  // What people did with this run's answers since (history; shown under each tail, "After the run").
  // Null: they could not be read (the summary's After the run line is left out, not said as none).
  const [actions, setActions] = useState<RunAction[] | null>(null);
  const [error, setError] = useState<ReactNode>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [foundOpen, setFoundOpen] = useState<boolean | null>(null);

  const load = useCallback(async () => {
    try {
      const [r, res, acts] = await Promise.all([
        d.api.run(site, runId),
        d.api.results(site),
        d.api.runActions(site, runId).catch(() => null),
      ]);
      setRun(r);
      setRows(res.ends);
      setActions(acts?.actions ?? null);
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
  const items = tails.map((e) => ({ e, row: rows.find((r) => r.cable_end.id === e.cable_end.id), found: foundOf(e) }));
  // The summary: what the run found, every tail (to settle ones too).
  const counts = new Map<Found, number>();
  for (const x of items) counts.set(x.found, (counts.get(x.found) ?? 0) + 1);
  // The owner's answers still waiting: to settle, first; not listed again below. One that only agrees
  // with what is already confirmed (newer_agrees) is no news: listed by what it found (full-4 #2).
  const toSettle = owner ? items.filter((x) => x.e.standing === 'waiting' && !newerAgrees(x.row, runId)) : [];
  const rest = items.filter((x) => !toSettle.includes(x));
  // After the run: the tails anyone acted on from this run, and the heads found that no one has.
  const acted = new Set((actions ?? []).map((a) => a.tail.id));
  const untouched = items.filter((x) => x.found === 'found' && !acted.has(x.e.cable_end.id)).length;
  // Found a head folds while something waits for the owner; open when it is all there is.
  const foundShown = foundOpen ?? toSettle.length === 0;
  // The sheet's Next: the next one to settle, in the order listed.
  const order = toSettle.map((x) => x.e.cable_end.id);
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

  const row = (x: (typeof items)[number], settling: boolean) => {
    const mine = (actions ?? []).filter((a) => a.tail.id === x.e.cable_end.id);
    return x.row ? (
      <MiniRow
        key={x.e.cable_end.id}
        row={x.row}
        end={x.e}
        record
        // The owner's head found and waiting: To confirm (a Conflict when its head is confirmed elsewhere: the sheet settles it).
        status={settling && x.found === 'found' ? (x.row.status === 'conflict' ? 'conflict' : 'to_confirm') : undefined}
        onOpen={() => open(x.e.cable_end.id)}
        sameCount={run?.result?.pairs ? run.result.pairs.some((p) => p.tail.id === x.e.cable_end.id) : undefined}
        phases={run?.result?.pairs?.find((p) => p.tail.id === x.e.cable_end.id)?.channel_map.length}
        actions={settling && x.found === 'found' && x.row.status !== 'conflict' ? { busy: busy === x.e.cable_end.id, onConfirm: () => void confirm(x.e), onReject: () => void reject(x.e) } : undefined}
        // What people did with this run's answer since, inside the card (history; the record stays above).
        // A head found that no one has acted on: said, so its ✓ (what the run found) is not read as a
        // confirm. Not on the owner's rows to settle (their buttons say it), nor when actions are unknown.
        after={
          mine.length ? (
            <RunActionLines actions={mine} user={user} />
          ) : !settling && x.found === 'found' && actions !== null ? (
            <p className="text-xs text-gray-500 dark:text-gray-400">No one has acted on it yet</p>
          ) : undefined
        }
      />
    ) : null;
  };

  return (
    <div className="mx-auto max-w-xl space-y-3 pb-6">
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
          {/* What this run found: one chip per kind, as the groups below. */}
          <div className="rounded-2xl border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-900">
            <p className="flex items-baseline gap-1.5">
              <b className="text-xl font-bold tracking-tight text-gray-900 dark:text-white">{tails.length}</b>
              <span className="text-sm text-gray-600 dark:text-gray-300">tail{tails.length === 1 ? '' : 's'} · what this run found</span>
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {FOUND.filter((f) => counts.get(f.k)).map((f) => (
                <span key={f.k} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${STATUS[f.status].chip}`}>
                  {f.icon} {f.label} · {counts.get(f.k)}
                </span>
              ))}
            </div>
            {/* After the run: how many tails people acted on, and the heads found that no one has yet
                (a ✓ on the line is what the run found, not a confirm). */}
            {run.state === 'done' && actions !== null && tails.length > 0 && (
              <p className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 border-t border-gray-100 pt-2 text-xs text-gray-700 dark:border-gray-700/70 dark:text-gray-200">
                <span className={AFTER_THE_RUN_CLASS}>After the run</span>
                {/* One span: on two lines it wraps as a sentence, not as a stray "·" starting the second. */}
                {acted.size ? (
                  <span>
                    <b>{acted.size}</b> tail{acted.size === 1 ? '' : 's'} acted on
                    {untouched > 0 && (
                      <>
                        {' · '}
                        <b>{untouched}</b> head{untouched === 1 ? '' : 's'} found, not acted on yet
                      </>
                    )}
                  </span>
                ) : (
                  <span>No one has acted on its answers yet</span>
                )}
              </p>
            )}
          </div>
          {run.state !== 'done' && <p className="text-sm text-gray-600 dark:text-gray-300">This run is {run.state}: no results{run.state === 'failed' ? '' : ' yet'}.</p>}

          {toSettle.length > 0 && (
            <Group title={`To settle · ${toSettle.length}`} hint="Check on site, then confirm">
              {toSettle.map((x) => row(x, true))}
            </Group>
          )}
          {FOUND.map((f) => {
            const list = rest.filter((x) => x.found === f.k);
            if (!list.length) return null;
            if (f.k !== 'found')
              return (
                <Group key={f.k} title={`${f.label} · ${list.length}`}>
                  {list.map((x) => row(x, false))}
                </Group>
              );
            return (
              <div key={f.k}>
                <button type="button" onClick={() => setFoundOpen(!foundShown)} className="flex w-full cursor-pointer items-center gap-2 text-left text-sm font-semibold text-gray-800 dark:text-gray-100">
                  {f.label} · {list.length}
                  <span className="ml-auto text-xs text-brand-600 dark:text-brand-400">{foundShown ? 'Hide' : 'Show'}</span>
                </button>
                {foundShown && <div className="mt-1.5 space-y-1.5">{list.map((x) => row(x, false))}</div>}
              </div>
            );
          })}
        </>
      )}

      {sheetTail && (
        <SheetDock onClose={() => setParams({})}>
          <TailSheet
            site={site}
            tailId={sheetTail}
            runId={runId}
            onClose={() => setParams({})}
            onNext={nextId ? () => open(nextId) : undefined}
            nextLabel={nextName ? `Next tail: ${nextName}` : undefined}
            onChanged={load}
            record
          />
        </SheetDock>
      )}
    </div>
  );
}

function Group({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <div className="flex items-baseline gap-2">
        <b className="text-sm text-gray-800 dark:text-gray-100">{title}</b>
        {hint && <span className="text-xs text-gray-500 dark:text-gray-400">{hint}</span>}
      </div>
      <div className="mt-1.5 space-y-1.5">{children}</div>
    </div>
  );
}
