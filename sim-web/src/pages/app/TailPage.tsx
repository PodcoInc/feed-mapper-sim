import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { appApi, appErrorText, type CableEnd, type EndResult, type EndStatus, type HistoryEntry, type ResultDetail, type ResultRow, type RunView } from '../../api/app';
import { chColor } from '../../app/channels';
import { appBase, who } from '../../app/results';
import { SiteHeader } from '../../app/SiteHeader';
import { StatusChip, statusOfEnd, statusOfOutcome } from '../../app/StatusChip';
import { TailCard, Wiring } from '../../app/TailCard';
import { useTokenRenewed } from '../../app/UserBar';
import { ErrorBanner, Spinner } from '../../components/ui';

/**
 * One tail, on a page of its own (from a run's card, or the site's Results): what stands for it,
 * the run's card to settle it when that run waits for this user, its CTs and its history. `?run=`:
 * the run it was opened from; settling goes back to that run, and the next tail of it to settle
 * is a tap away.
 */
export default function TailPage() {
  const { user = '', site = '', tailId = '' } = useParams();
  const [params] = useSearchParams();
  const from = params.get('run');
  const navigate = useNavigate();
  const api = useMemo(() => appApi(user), [user]);
  const base = appBase(user, site);
  const [row, setRow] = useState<ResultRow | null>(null);
  const [d, setD] = useState<ResultDetail | null>(null);
  const [h, setH] = useState<HistoryEntry[] | null>(null);
  const [run, setRun] = useState<RunView | null>(null);
  const [cableEnds, setCableEnds] = useState<CableEnd[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, a, b, dom] = await Promise.all([api.results(site), api.result(site, tailId), api.history(site, tailId), api.domain(site)]);
      setRow(list.ends.find((r) => r.cable_end.id === tailId) ?? null);
      setD(a);
      setH(b.entries);
      setCableEnds(dom.cable_ends);
      const rid = from ?? a.run_id;
      setRun(rid ? await api.run(site, rid).catch(() => null) : null);
      setError(null);
    } catch (e) {
      setError(appErrorText(e));
    }
  }, [api, site, tailId, from]);
  useEffect(() => {
    void load();
  }, [load]);
  useTokenRenewed(load);

  const runPage = from ? `${base}/runs/${from}` : null;
  // Settled from a run: back to it; from Results: stay, with what stands now.
  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      if (runPage) navigate(runPage);
      else await load();
    } catch (e) {
      setError(appErrorText(e));
      throw e;
    } finally {
      setBusy(null);
    }
  };

  const end: EndResult | undefined = run?.result?.ends.find((e) => e.cable_end.id === tailId);
  // The run's card, to settle it, when the run waits for this user.
  const settle = end && end.standing === 'waiting' && run && run.user.id === user;
  // The run's other tails that wait for this user: the next one to settle.
  const next =
    from && run && run.user.id === user
      ? (run.result?.ends ?? []).find((e) => e.cable_end.side === 'tail' && e.standing === 'waiting' && e.cable_end.id !== tailId)
      : undefined;
  const hhmm = (t: string) => new Date(t).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const linkRun = (rid: string) => (
    <Link to={`${base}/runs/${rid}`} className="text-brand-600 hover:underline dark:text-brand-400">
      open ›
    </Link>
  );
  const name = row?.cable_end.name ?? end?.cable_end.name ?? '';
  return (
    <div className="mx-auto max-w-xl space-y-3 pb-16">
      <div>
        <SiteHeader user={user} site={site} tab={from ? 'runs' : 'results'} refresh={d} />
        <div className="flex items-center gap-2 text-sm">
          {from ? (
            <Link to={runPage!} className="text-brand-600 hover:underline dark:text-brand-400">
              ‹ Run {run ? hhmm(run.queued_at) : ''}
            </Link>
          ) : (
            <Link to={`${base}/results`} className="text-brand-600 hover:underline dark:text-brand-400">
              ‹ Results
            </Link>
          )}
          {next && (
            <Link to={`${base}/tails/${next.cable_end.id}?run=${from}`} replace className="ml-auto text-brand-600 hover:underline dark:text-brand-400">
              Next: {next.cable_end.name} ›
            </Link>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <h2 className="text-xl font-semibold text-gray-900 dark:text-white">{name}</h2>
        {row && <span className="text-xs text-gray-500">{row.cable_end.user ? (row.cable_end.user.id === user ? 'your tail' : `${who(row.cable_end.user)}'s tail`) : 'tail'}</span>}
        {/* While its run waits: what the run found; else what stands. */}
        {row && <StatusChip status={settle ? statusOfOutcome(end.outcome, end.reason) : statusOfEnd(row.status, row.how)} className="ml-auto" />}
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {(!d || !row) && !error && <Spinner />}
      {d && row && (
        <div className="space-y-4 text-sm">
          {settle ? (
            <TailCard e={end} detail={d} owner site={site} runId={run.id} cableEnds={cableEnds} busy={busy} act={act} api={api} base={base} inline />
          ) : (
            <Pair row={row} d={d} cableEnds={cableEnds} />
          )}
          {!settle && end && end.standing === 'waiting' && run && (
            <p className="text-xs text-gray-500">
              {row.how ? `${who(run.user)}'s newer run waits to be settled by ${who(run.user)}.` : `Only ${who(run.user)}, who ran it, can settle this.`}
            </p>
          )}
          {d.conflict_with.length > 0 && (
            <p className="text-xs text-error-600 dark:text-error-400">
              Conflicts with {d.conflict_with.map((c) => `${who(c.user)}'s ${c.cable_end.name} ↔ ${c.matched_end?.name ?? 'not connected'}`).join(', ')}
            </p>
          )}
          {d.disagreements.length > 0 && (
            <p className="text-xs text-warning-600 dark:text-warning-400">
              A later run disagrees: {d.disagreements.map((x) => `${who(x.run.user)}'s run suggests ${x.suggests.name}`).join(', ')}
            </p>
          )}
          {d.config_changed && <p className="text-xs text-warning-600 dark:text-warning-400">The devices or channels changed since that run.</p>}

          <div>
            <div className="mb-1 text-xs font-semibold text-gray-500 dark:text-gray-400">CTs</div>
            <div className="flex flex-wrap gap-x-3 font-mono text-xs">
              {d.channels.map((c) => (
                <span key={c.channel}>
                  <span style={{ color: chColor(c.channel) }}>ch{c.channel}</span> <span className="text-gray-500">{c.ct}</span>
                </span>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-xs font-semibold text-gray-500 dark:text-gray-400">History</div>
            <History row={row} run={run} end={end} entries={h ?? []} linkRun={linkRun} />
          </div>
        </div>
      )}
    </div>
  );
}

/** The tail and what it stands with, drawn: head ━ tail, or no head. */
function Pair({ row, d, cableEnds }: { row: ResultRow; d: ResultDetail; cableEnds: CableEnd[] }) {
  const head = d.confirmed ? d.confirmed.matched_end : row.matched_end;
  const pairs = d.confirmed?.channel_map?.map((p) => [p.head.channel, p.tail.channel]) ?? row.channel_pairs ?? null;
  const words: Record<EndStatus, string> = {
    matched: `${row.how === 'decided' ? 'Decided' : 'Confirmed'} by ${who(row.decided_by)}${row.decided_at ? `, ${new Date(row.decided_at).toLocaleString()}` : ''}${d.confirmed?.note ? `: “${d.confirmed.note}”` : ''}.`,
    suggested: 'A run found this head; it waits to be confirmed.',
    conflict: 'Another tail is on the same head channel.',
    inconclusive: 'The run could not tell which head: settle it from the run, or run the test again from the site.',
    no_match: row.how ? `Confirmed not connected by ${who(row.decided_by)}.` : 'No head carries the same current.',
    untested: 'No run has tested this tail yet.',
  };
  return (
    <div>
      {row.status !== 'untested' && row.status !== 'inconclusive' && (
        <Wiring
          head={head ? cableEnds.find((c) => c.id === head.id) : undefined}
          headName={head?.name ?? null}
          tail={cableEnds.find((c) => c.id === row.cable_end.id)}
          tailName={row.cable_end.name}
          pairs={head ? pairs : null}
          amps={{ head: {}, tail: {} }}
          dashed={!row.how}
          editable={false}
          onChange={() => undefined}
        />
      )}
      <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">{words[row.status]}</p>
    </div>
  );
}

/** A timeline: what the latest run found while it waits, then every result kept for this tail. */
function History({ row, run, end, entries, linkRun }: { row: ResultRow; run: RunView | null; end?: EndResult; entries: HistoryEntry[]; linkRun: (id: string) => React.ReactNode }) {
  const dot = 'absolute top-1 -left-4 h-2.5 w-2.5 rounded-full border-2';
  const at = (t: string) => new Date(t).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const found = (e: EndResult) =>
    e.outcome === 'matched' ? `Found ${e.matched_end?.name}` : e.outcome === 'no_match' ? 'Found no head' : `Cannot tell${(e.reason_detail?.candidates ?? []).length ? `: ${e.reason_detail!.candidates.map((c) => c.cable_end.name).join(' or ')}` : ''}`;
  if (!entries.length && !(end && end.standing === 'waiting')) return <p className="text-xs text-gray-500">Nothing yet.</p>;
  return (
    <div className="relative pl-4 before:absolute before:top-1.5 before:bottom-1.5 before:left-[4px] before:w-0.5 before:bg-gray-200 dark:before:bg-gray-700">
      {end && end.standing === 'waiting' && run && (
        <div className="relative mb-2.5 text-xs">
          <span className={`${dot} border-brand-400 bg-white dark:bg-gray-900`} />
          <b>{found(end)}</b> · waiting
          <div className="text-gray-500">
            {run.finished_at ? at(run.finished_at) : ''} · {who(run.user)}'s run · {linkRun(run.id)}
          </div>
        </div>
      )}
      {entries.map((x) => (
        <div key={x.id} className={['relative mb-2.5 text-xs', x.cleared_at ? 'opacity-55' : ''].join(' ')}>
          <span className={`${dot} ${x.cleared_at ? 'border-gray-400 bg-white dark:bg-gray-900' : 'border-success-500 bg-success-500'}`} />
          <b className={x.cleared_at ? 'line-through' : ''}>
            {x.how === 'decided' ? 'Decided' : 'Confirmed'} {x.matched_end ? x.matched_end.name : 'not connected'}
          </b>
          {x.channel_map && x.channel_map.length > 1 && <span className="text-gray-500"> · ch {x.channel_map.map((p) => `${p.head.channel}→${p.tail.channel}`).join(', ')}</span>}
          {x.cleared_at && <span className="text-gray-500"> · cleared{x.cleared_by ? ` by ${who(x.cleared_by)}` : ''}</span>}
          <div className="text-gray-500">
            {at(x.decided_at)} · {who(x.user)}
            {x.note ? ` · “${x.note}”` : ''} · {linkRun(x.from_run_id)}
          </div>
        </div>
      ))}
      {row.status === 'untested' && !entries.length && <p className="text-xs text-gray-500">No run yet.</p>}
    </div>
  );
}
