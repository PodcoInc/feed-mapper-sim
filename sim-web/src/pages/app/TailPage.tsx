import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { appApi, appErrorText, type CableEnd, type EndResult, type EndStatus, type HistoryEntry, type ResultDetail, type ResultRow, type RunView } from '../../api/app';
import { appBase, runShort, when, who } from '../../app/results';
import { SiteHeader } from '../../app/SiteHeader';
import { StatusChip, statusOfEnd, statusOfOutcome } from '../../app/StatusChip';
import { ChannelPairs } from '../../app/ChannelPairs';
import { TailCard, Wiring } from '../../app/TailCard';
import { useTokenRenewed } from '../../app/UserBar';
import { ErrorBanner, Spinner } from '../../components/ui';

/**
 * One tail, on a page of its own (from a run's card, or the site's Results): what stands for it,
 * the run's card to settle it when that run waits for this user, and its history (the CT model is on the cards). `?run=`:
 * the run it was opened from; settling goes back to that run, and the next tail of it to settle
 * is a tap away.
 */
export default function TailPage({ embedded }: { embedded?: { tailId: string; runId: string; onChanged: () => void } } = {}) {
  const { user = '', site = '', tailId: routeTail = '' } = useParams();
  const [params] = useSearchParams();
  // Embedded in its run's page (a run of one tail): that tail, and no header of its own.
  const tailId = embedded?.tailId ?? routeTail;
  const from = embedded?.runId ?? params.get('run');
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
      if (embedded) {
        await load();
        embedded.onChanged();
      } else if (runPage) navigate(runPage);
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
  const linkRun = (rid: string) => (
    <Link to={`${base}/runs/${rid}`} className="text-brand-600 hover:underline dark:text-brand-400">
      run {runShort(rid)} ›
    </Link>
  );
  const name = row?.cable_end.name ?? end?.cable_end.name ?? '';
  return (
    <div className={embedded ? 'space-y-3' : 'mx-auto max-w-xl space-y-3 pb-16'}>
      {!embedded && (
      <div>
        <SiteHeader user={user} site={site} tab={from ? 'runs' : 'results'} refresh={d} />
        <div className="flex items-center gap-2 text-sm">
          {from ? (
            <Link to={runPage!} className="text-brand-600 hover:underline dark:text-brand-400">
              ‹ Run {run ? `${when(run.queued_at)} · ${runShort(run.id)}` : ''}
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
      )}

      <div className="flex items-center gap-2">
        <h2 className="text-xl font-semibold text-gray-900 dark:text-white">{name}</h2>
        {/* Someone else's tail: whose (yours has the tag on its card). */}
        {row?.cable_end.user && row.cable_end.user.id !== user && <span className="text-xs text-gray-500 dark:text-gray-400">{who(row.cable_end.user)}&apos;s tail</span>}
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
            <>
              {/* Opened from a run: what that run found for this tail, before what stands now. */}
              {from && run && end && <ThisRun run={run} e={end} d={d} cableEnds={cableEnds} />}
              <div>
                <div className="mb-1 flex flex-wrap items-baseline gap-1.5">
                  <b className="text-[13px]">Now</b>
                  {d.confirmed?.from_run_id && (
                    <span className="text-xs text-gray-500 dark:text-gray-400">
                      from run{' '}
                      <Link to={`${base}/runs/${d.confirmed.from_run_id}`} className="text-brand-600 hover:underline dark:text-brand-400">
                        {runShort(d.confirmed.from_run_id)}
                      </Link>
                    </span>
                  )}
                </div>
                <Pair row={row} d={d} cableEnds={cableEnds} />
              </div>
            </>
          )}
          {!settle && end && end.standing === 'waiting' && run && (
            <p className="text-xs text-gray-500 dark:text-gray-400">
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
    matched: `${row.how === 'decided' ? 'Decided' : 'Confirmed'} by ${who(row.decided_by)}${row.decided_at ? `, ${when(row.decided_at)}` : ''}${d.confirmed?.note ? `: “${d.confirmed.note}”` : ''}.`,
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
  const at = when;
  const found = (e: EndResult) =>
    e.outcome === 'matched' ? `Found ${e.matched_end?.name}` : e.outcome === 'no_match' ? 'Found no head' : `Cannot tell${(e.reason_detail?.candidates ?? []).length ? `: ${e.reason_detail!.candidates.map((c) => c.cable_end.name).join(' or ')}` : ''}`;
  if (!entries.length && !(end && end.standing === 'waiting')) return <p className="text-xs text-gray-500 dark:text-gray-400">Nothing yet.</p>;
  return (
    <div className="relative pl-4 before:absolute before:top-1.5 before:bottom-1.5 before:left-[4px] before:w-0.5 before:bg-gray-200 dark:before:bg-gray-700">
      {end && end.standing === 'waiting' && run && (
        <div className="relative mb-2.5 text-xs">
          <span className={`${dot} border-brand-400 bg-white dark:bg-gray-900`} />
          <b>{found(end)}</b> · waiting
          <div className="text-gray-500 dark:text-gray-400">
            {run.finished_at ? at(run.finished_at) : ''} · {who(run.user)}'s run · {linkRun(run.id)}
          </div>
        </div>
      )}
      {entries.map((x) => (
        // A cleared result: struck through in grey, still readable on a dark page (no fading).
        <div key={x.id} className="relative mb-2.5 text-xs">
          <span className={`${dot} ${x.cleared_at ? 'border-gray-400 bg-white dark:bg-gray-900' : 'border-success-500 bg-success-500'}`} />
          <b className={x.cleared_at ? 'text-gray-500 line-through dark:text-gray-400' : ''}>
            {x.how === 'decided' ? 'Decided' : 'Confirmed'} {x.matched_end ? x.matched_end.name : 'not connected'}
          </b>
          {x.channel_map && x.channel_map.length > 1 && <span className="text-gray-500 dark:text-gray-400"> · ch {x.channel_map.map((p) => `${p.head.channel}→${p.tail.channel}`).join(', ')}</span>}
          {/* Replaced by a later result, or cleared with none after it. */}
          {x.cleared_at && (
            <span className="text-gray-500 dark:text-gray-400">
              {' · '}
              {x.replaced_by_id ? 'replaced' : 'cleared'}
              {x.cleared_by ? ` by ${who(x.cleared_by)}` : ''}
            </span>
          )}
          <div className="text-gray-500 dark:text-gray-400">
            {at(x.decided_at)} · {who(x.user)}
            {x.note ? ` · “${x.note}”` : ''} · {linkRun(x.from_run_id)}
          </div>
        </div>
      ))}
      {row.status === 'untested' && !entries.length && <p className="text-xs text-gray-500 dark:text-gray-400">No run yet.</p>}
    </div>
  );
}

/** Head and tail currents more than 10 % apart: worth a look (the server's own limit is in the run). */
const ratioOff = (p: { rms_head: number; rms_tail: number }) => p.rms_tail > 0 && Math.abs(p.rms_head / p.rms_tail - 1) > 0.1;

/** How a run's answer for a tail stands, in words: settled from it, or why it no longer counts. */
const STANDING_WORDS: Record<string, string> = {
  waiting: 'waits to be settled',
  confirmed: 'confirmed from this run',
  decided: 'decided from this run',
  rejected: 'marked not right',
  outdated: 'taken over by a newer run',
  replaced: 'replaced later',
};

/**
 * What one run found for a tail (the run it was opened from): its answer and how it stands, the
 * channels drawn with their currents, the scores of each channel pair or the heads it could not
 * choose between, the run itself, and whether it agrees with what stands now.
 */
function ThisRun({ run, e, d, cableEnds }: { run: RunView; e: EndResult; d: ResultDetail; cableEnds: CableEnd[] }) {
  const map = e.channel_map ?? [];
  const pairs = map.map((p) => [p.head.channel, p.tail.channel]);
  const amps = { head: {} as Record<number, number>, tail: {} as Record<number, number> };
  for (const p of map) {
    amps.head[p.head.channel] = p.rms_head;
    amps.tail[p.tail.channel] = p.rms_tail;
  }
  const cands = e.reason_detail?.candidates ?? [];
  const ce = (id?: string) => cableEnds.find((c) => c.id === id);
  const took = run.started_at && run.finished_at ? (Date.parse(run.finished_at) - Date.parse(run.started_at)) / 1000 : null;
  // Whether it says what stands now: the same head and the same channel pairs.
  const now = d.confirmed;
  const nowPairs = JSON.stringify((now?.channel_map ?? []).map((p) => [p.head.channel, p.tail.channel]).sort());
  const same = !!now && (now.matched_end?.id ?? null) === (e.matched_end?.id ?? null) && (e.outcome !== 'matched' || nowPairs === JSON.stringify([...pairs].sort()));
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-800/60">
      <div className="flex flex-wrap items-center gap-1.5">
        <b className="text-[13px]">This run</b>
        {/* Its own status while it counts (to settle, or settled from it); after that, words only. */}
        {e.standing === 'waiting' ? (
          <StatusChip status={statusOfOutcome(e.outcome, e.reason)} className="!px-2 !py-0 text-[11px]" />
        ) : e.standing === 'confirmed' || e.standing === 'decided' ? (
          <StatusChip status={e.matched_end ? 'matched' : 'not_connected'} detail={e.standing} className="!px-2 !py-0 text-[11px]" />
        ) : (
          <span className="text-xs font-medium text-gray-700 dark:text-gray-200">
            {e.outcome === 'matched' ? `found ${e.matched_end?.name ?? ''}` : e.outcome === 'no_match' ? 'found no head' : 'could not tell'} ·
          </span>
        )}
        <span className="text-xs text-gray-500 dark:text-gray-400">{STANDING_WORDS[e.standing ?? ''] ?? ''}</span>
      </div>
      <div className="mt-0.5 text-[11px] text-gray-500 dark:text-gray-400">
        {when(run.queued_at)} · {who(run.user)}
        {took !== null && ` · took ${took.toFixed(1)} s`}
        {run.duration_ms ? ` · ${(run.duration_ms / 1000).toFixed(0)} s recorded` : ''}
        {` · ${run.tail_device_ids.length} tail device${run.tail_device_ids.length === 1 ? '' : 's'}`}
      </div>

      {e.outcome === 'matched' && (
        <Wiring
          head={ce(e.matched_end?.id)}
          headName={e.matched_end?.name ?? null}
          tail={ce(e.cable_end.id)}
          tailName={e.cable_end.name}
          pairs={pairs}
          amps={amps}
          dashed={e.standing !== 'confirmed' && e.standing !== 'decided'}
          editable={false}
          onChange={() => undefined}
        />
      )}

      {/* The scores of each channel pair it chose. */}
      {map.length > 0 && (
        <table className="mt-1 w-full font-mono text-[11px] text-gray-700 dark:text-gray-200">
          <thead>
            <tr className="text-left text-gray-500 dark:text-gray-400">
              <th className="py-0.5 font-normal">channels</th>
              <th className="py-0.5 text-right font-normal" title="The head channel's current over the recording (RMS)">
                head A
              </th>
              <th className="py-0.5 text-right font-normal" title="The tail channel's current over the recording (RMS)">
                tail A
              </th>
              <th className="py-0.5 text-right font-normal" title="Head RMS ÷ tail RMS: about 1 on the same cable">
                h/t
              </th>
              <th
                className="py-0.5 text-right font-normal"
                title="accuracy_pct: after aligning the two and scaling the tail to the head's size, how well they agree sample by sample (smaller ÷ larger, averaged); a pair needs 85 % unless r ≥ 0.99"
              >
                accuracy
              </th>
              <th className="py-0.5 text-right font-normal">r</th>
              <th className="py-0.5 text-right font-normal">nrmse</th>
            </tr>
          </thead>
          <tbody>
            {map.map((p) => (
              <tr key={p.head.channel}>
                <td className="py-0.5">
                  <ChannelPairs pairs={[[p.head.channel, p.tail.channel]]} />
                </td>
                <td className="py-0.5 text-right">{p.rms_head.toFixed(1)}</td>
                <td className="py-0.5 text-right">{p.rms_tail.toFixed(1)}</td>
                {/* Far from 1: the two ends do not carry the same current. */}
                <td className={['py-0.5 text-right', ratioOff(p) ? 'text-warning-600 dark:text-warning-400' : ''].join(' ')}>
                  {p.rms_tail > 0 ? (p.rms_head / p.rms_tail).toFixed(2) : '—'}
                </td>
                <td className="py-0.5 text-right">{p.accuracy_pct.toFixed(1)} %</td>
                <td className="py-0.5 text-right">{p.r.toFixed(3)}</td>
                <td className="py-0.5 text-right">{p.nrmse.toFixed(3)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {e.margin !== null && e.outcome === 'matched' && (
        <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">
          {/* A margin of about 1: nothing else came near (it is 1 minus the next best's score). */}
          {e.margin >= 0.99 ? 'No other head came close.' : `Ahead of the next best head by ${e.margin.toFixed(3)}.`}
        </p>
      )}

      {/* It could not choose: the heads it weighed, each with its score (mean r of its channel pairs). */}
      {cands.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
          {cands.map((c) => (
            <span key={c.cable_end.id} className="rounded-lg border border-dashed border-warning-400 px-2 py-0.5">
              <b>{c.cable_end.name}</b> <span className="text-gray-500 dark:text-gray-400">r {c.score.toFixed(3)}</span>
            </span>
          ))}
        </div>
      )}

      {now && (
        <p className={['mt-2 text-xs', same ? 'text-success-600 dark:text-success-400' : 'text-warning-700 dark:text-warning-400'].join(' ')}>
          {same ? '✓ The same as what stands now.' : '! Not what stands now (below).'}
        </p>
      )}
    </div>
  );
}
