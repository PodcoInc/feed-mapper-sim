import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { appApi, AppError, type CableEnd, type ChannelPair, type EndResult, type EndStatus, type ResultDetail, type ResultRow, type RunView } from '../../api/app';
import { appBase, runShort, waitingInConflict, when, who, whoTo } from '../../app/results';
import { SiteHeader } from '../../app/SiteHeader';
import { StatusChip, statusOfEnd, statusOfOutcome } from '../../app/StatusChip';
import { useSite } from '../../app/SiteLayout';
import { appErrorNode } from '../../app/ErrorText';
import { ChannelPairs } from '../../app/ChannelPairs';
import { saidByCard, TailCard, Wiring } from '../../app/TailCard';
import { useTokenRenewed } from '../../app/UserBar';
import { GoneChip, goneKey, LegendLink, LINE, lineOfEnd, lineOfRow } from '../../app/lineStates';
import { ErrorBanner, Spinner } from '../../components/ui';

/**
 * One tail, on a page of its own (from a run's card, or the site's Results): what stands for it,
 * the run's card to settle it when that run waits for this user. A tail's whole history (every run,
 * every result) is the portal's, for whoever looks into it. `?run=`:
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
  const [run, setRun] = useState<RunView | null>(null);
  const [cableEnds, setCableEnds] = useState<CableEnd[]>([]);
  // A plain sentence, the code under Details (appErrorNode), or a sentence of the page's own.
  const [error, setError] = useState<ReactNode>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, a, dom] = await Promise.all([api.results(site), api.result(site, tailId), api.domain(site)]);
      setRow(list.ends.find((r) => r.cable_end.id === tailId) ?? null);
      setD(a);
      setCableEnds(dom.cable_ends);
      const rid = from ?? a.run_id;
      setRun(rid ? await api.run(site, rid).catch(() => null) : null);
      setError(null);
    } catch (e) {
      setError(appErrorNode(e));
    }
  }, [api, site, tailId, from]);
  useEffect(() => {
    void load();
  }, [load]);
  useTokenRenewed(
    useCallback(() => {
      // What failed while signed out is not true any more.
      setError(null);
      void load();
    }, [load]),
  );

  const runPage = from ? `${base}/runs/${from}` : null;
  // Settled here, opened from a run that has more to settle: stay, and offer the next one.
  const [settledHere, setSettledHere] = useState(false);
  // Settled from a run: on to its next tail to settle, or back to it when none is left; from
  // Results: stay, with what stands now.
  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      if (embedded) {
        await load();
        embedded.onChanged();
      } else if (runPage && next) {
        setSettledHere(true);
        await load();
      } else if (runPage) navigate(runPage);
      else await load();
    } catch (e) {
      // A newer run of this user tested the tail meanwhile: say so, and where to settle it.
      if (e instanceof AppError && e.body.code === 'run_outdated') {
        setOutdatedBy(typeof e.body.newer_run_id === 'string' ? e.body.newer_run_id : '');
        void load();
      } else if (!saidByCard(e)) setError(appErrorNode(e));
      throw e;
    } finally {
      setBusy(null);
    }
  };

  // Any run of the site finishing may take this one over: read again, so its buttons go when it does.
  const { run: live, blocked } = useSite();
  const liveDone = live && ['done', 'failed', 'cancelled'].includes(live.run.state) ? live.run.id : null;
  useEffect(() => {
    if (liveDone && liveDone !== from) void load();
  }, [liveDone]); // eslint-disable-line react-hooks/exhaustive-deps
  const [outdatedBy, setOutdatedBy] = useState<string | null>(null);
  const [newer, setNewer] = useState<RunView | null>(null);
  // Another tail or run opened in this page: its own notice.
  useEffect(() => setOutdatedBy(null), [tailId, from]);
  useEffect(() => {
    if (outdatedBy) api.run(site, outdatedBy).then(setNewer).catch(() => setNewer(null));
  }, [api, site, outdatedBy]);

  const end: EndResult | undefined = run?.result?.ends.find((e) => e.cable_end.id === tailId);
  // The run's card, to settle it, when the run waits for this user.
  const settle = end && end.standing === 'waiting' && run && run.user.id === user;
  // The run's other tails that wait for this user: the next one to settle.
  const next =
    from && run && run.user.id === user
      ? (run.result?.ends ?? []).find((e) => e.cable_end.side === 'tail' && e.standing === 'waiting' && e.cable_end.id !== tailId)
      : undefined;
  const name = row?.cable_end.name ?? end?.cable_end.name ?? '';
  // The results in the way; not again the one the "Replaced by" block names.
  const inWay = d?.conflict_with.filter((c) => c.id !== d.replaced_by?.result?.id) ?? [];
  const conflicts = inWay.length > 0 && (
    <p className="text-xs text-error-600 dark:text-error-400">
      Conflicts with {inWay.map((c) => `${who(c.user)}'s ${c.cable_end.name} ↔ ${c.matched_end?.name ?? 'not connected'}`).join(', ')}
    </p>
  );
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
        {settledHere && next && (
          <div className="mt-2 flex items-center gap-2 rounded-xl border border-success-300 bg-success-50 px-3 py-2 text-sm text-success-800 dark:border-success-500/40 dark:bg-success-500/10 dark:text-success-300">
            ✓ Settled.
            <Link
              to={`${base}/tails/${next.cable_end.id}?run=${from}`}
              replace
              onClick={() => setSettledHere(false)}
              className="ml-auto rounded-full bg-brand-500 px-3 py-1 text-xs font-semibold text-white hover:bg-brand-600"
            >
              Next: {next.cable_end.name} ›
            </Link>
          </div>
        )}
      </div>
      )}

      <div className="flex items-center gap-2">
        <h2 className="text-xl font-semibold text-gray-900 dark:text-white">{name}</h2>
        {/* Someone else's tail: whose (yours has the tag on its card). */}
        {row?.cable_end.user && row.cable_end.user.id !== user && <span className="text-xs text-gray-500 dark:text-gray-400">{who(row.cable_end.user)}&apos;s tail</span>}
        {/* While its run waits: what the run found; else what stands. */}
        {row && <StatusChip status={settle ? (waitingInConflict(end.standing, d) ? 'conflict' : statusOfOutcome(end.outcome, end.reason)) : statusOfEnd(row.status, row.how, row.reason)} className="ml-auto" />}
      </div>
      {row && (
        <div className="-mt-1 flex justify-end">
          <LegendLink />
        </div>
      )}
      {/* Signed out or no server: the banner says it once, not each failed call again. */}
      {error && !blocked && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {outdatedBy !== null && (
        <p className="rounded-lg bg-warning-50 px-3 py-2 text-sm text-warning-700 dark:bg-warning-500/10 dark:text-warning-400">
          A newer run{newer ? ` (${when(newer.queued_at)} · ${runShort(newer.id)})` : ''} tested {row?.cable_end.name ?? 'this tail'} after this one: settle it there.{' '}
          {outdatedBy && (
            <Link to={`${base}/tails/${tailId}?run=${outdatedBy}`} className="font-semibold underline">
              Open it ›
            </Link>
          )}
        </p>
      )}
      {(!d || !row) && !error && <Spinner />}
      {d && row && (
        <div className="space-y-4 text-sm">
          {/* Settling: what is in the way is read before the card's Replace. */}
          {settle && conflicts}
          {settle ? (
            // Signed out or no server: its buttons cannot be tapped (the banner says why).
            <fieldset disabled={!!blocked} className="m-0 min-w-0 border-0 p-0">
              <TailCard e={end} detail={d} owner site={site} runId={run.id} cableEnds={cableEnds} busy={busy} act={act} api={api} base={base} inline />
            </fieldset>
          ) : (
            <>
              {/* Opened from a run: what that run found for this tail, before what stands now. */}
              {from && run && end && <ThisRun run={run} e={end} d={d} cableEnds={cableEnds} />}
              {/* What stands now; not again when it was taken from this very run. */}
              {!(from && run && end && d.confirmed?.from_run_id === run.id) && (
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
                <Pair row={row} d={d} cableEnds={cableEnds} viewer={user} rejectedHead={run?.result?.ends.find((x) => x.cable_end.id === tailId)?.matched_end?.name ?? null} />
                {/* Its result was replaced or cleared by someone else: who, when, why, and what to do. */}
                {d.replaced_by && (
                  <div className="mt-2 rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-xs text-gray-700 dark:border-gray-700 dark:bg-gray-800/60 dark:text-gray-200">
                    <p>
                      {d.replaced_by.result ? `Replaced by ${who(d.replaced_by.user)}` : `Cleared in Feed Portal by ${who(d.replaced_by.user)}`} · {when(d.replaced_by.at)}
                      {d.replaced_by.note ? ` · “${d.replaced_by.note}”` : ''}
                    </p>
                    {d.replaced_by.result && (
                      <p>
                        What stands: {who(d.replaced_by.result.user)}'s {d.replaced_by.result.cable_end.name} ↔ {d.replaced_by.result.matched_end?.name ?? 'not connected'}
                      </p>
                    )}
                    <p className="mt-0.5 font-medium">Run mapping again to check{d.replaced_by.result ? `, or ask ${who(d.replaced_by.user)}` : ''}.</p>
                  </div>
                )}
                {/* Marked not right: what to do next is a new run, from the site; only the tail's owner runs it. */}
                {row.rejected && row.status === 'no_match' && !row.how &&
                  (row.cable_end.user?.id === user ? (
                    <Link to={base} className="mt-2 inline-block rounded-full bg-brand-500 px-3 py-1 text-xs font-semibold text-white hover:bg-brand-600">
                      Run again ›
                    </Link>
                  ) : (
                    <p className="mt-2 text-xs font-medium text-gray-700 dark:text-gray-200">Ask {who(row.cable_end.user)} to run mapping again.</p>
                  ))}
              </div>
              )}
            </>
          )}
          {!settle && end && end.standing === 'waiting' && run && (
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {row.how ? `${who(run.user)}'s newer run waits to be settled by ${who(run.user)}.` : `Only ${who(run.user)}, who ran it, can settle this.`}
            </p>
          )}
          {!settle && conflicts}
          {d.disagreements.length > 0 && (
            <p className="text-xs text-warning-600 dark:text-warning-400">
              A later run disagrees: {d.disagreements.map((x) => `${who(x.run.user)}'s run suggests ${x.suggests.name}`).join(', ')}
            </p>
          )}
          {/* Said of the result in force; not under a run being settled, which already reflects the change. */}
          {!settle && d.config_changed && (
            <p className="text-xs text-warning-600 dark:text-warning-400">
              The device or its channels changed since this result: run mapping again to check its phases.
            </p>
          )}


        </div>
      )}
    </div>
  );
}

/** The tail and what it stands with, drawn: head ━ tail, or no head. */
/** `rejectedHead`: the head its latest run found, which its owner marked not right; `viewer`: who reads it. */
function Pair({ row, d, cableEnds, viewer, rejectedHead }: { row: ResultRow; d: ResultDetail; cableEnds: CableEnd[]; viewer: string; rejectedHead?: string | null }) {
  const head = d.confirmed ? d.confirmed.matched_end : row.matched_end;
  const pairs = d.confirmed?.channel_map?.map((p) => [p.head.channel, p.tail.channel]) ?? row.channel_pairs ?? null;
  // The currents and scores of the run the result was taken from, carried by the result.
  const map = (d.confirmed?.channel_map ?? []).filter((p) => typeof p.r === 'number');
  const amps = { head: {} as Record<number, number>, tail: {} as Record<number, number> };
  for (const p of map) {
    amps.head[p.head.channel] = p.rms_head;
    amps.tail[p.tail.channel] = p.rms_tail;
  }
  const words: Record<EndStatus, string> = {
    matched: `${row.how === 'decided' ? 'Decided' : 'Confirmed'} by ${who(row.decided_by)}${row.decided_at ? `, ${when(row.decided_at)}` : ''}${d.confirmed?.note ? `: “${d.confirmed.note}”` : ''}.`,
    suggested: 'A run found this head; it waits to be confirmed.',
    conflict: 'Another tail is on the same head channel.',
    inconclusive: 'The run could not tell which head: settle it from your latest run, or run the test again from the site.',
    no_match: row.how
      ? `Confirmed not connected by ${who(row.decided_by)}.`
      : row.rejected
        ? `${whoTo(row.cable_end.user, viewer)} marked ${rejectedHead ?? 'the head the run found'} not right. Check the clamps, then run mapping again.`
        : 'No head carries the same current.',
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
          amps={amps}
          dashed={!row.how}
          line={head ? lineOfRow(statusOfEnd(row.status, row.how, row.reason)) : undefined}
          editable={false}
          onChange={() => undefined}
        />
      )}
      <ScoreTable map={map} />
      <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">{words[row.status]}</p>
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
  outdated: LINE.newer_run.meaning,
  replaced: 'replaced later',
  cleared: 'cleared in Feed Portal',
};

/**
 * What one run found for a tail (the run it was opened from): its answer and how it stands, the
 * channels drawn with their currents, the scores of each channel pair or the heads it could not
 * choose between, the run itself, and whether it agrees with what stands now.
 */
function ThisRun({ run, e, d, cableEnds }: { run: RunView; e: EndResult; d: ResultDetail; cableEnds: CableEnd[] }) {
  const { user = '', site = '' } = useParams();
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
          // Settled from this run: what it was settled as (a run that could not tell may be decided to a head).
          <StatusChip status={(now?.matched_end ?? e.matched_end) ? 'matched' : 'not_connected'} detail={e.standing} className="!px-2 !py-0 text-[11px]" />
        ) : (
          // No longer counts: where it went, then what it had found.
          <>
            {goneKey(e.standing) && <GoneChip k={goneKey(e.standing)!} className="!px-2 !py-0 text-[11px]" />}
            <span className="text-xs font-medium text-gray-700 dark:text-gray-200">
              {e.outcome === 'matched' ? `found ${e.matched_end?.name ?? ''}` : e.outcome === 'no_match' ? 'found no head' : 'could not tell'}
            </span>
          </>
        )}
        <span className="text-xs text-gray-500 dark:text-gray-400">{STANDING_WORDS[e.standing ?? ''] ?? ''}</span>
        {/* Not settled here: the newer run, where it is settled now. */}
        {e.standing === 'outdated' && d.run_id && d.run_id !== run.id && (
          <Link to={`${appBase(user, site)}/tails/${e.cable_end.id}?run=${d.run_id}`} className="text-xs text-brand-600 hover:underline dark:text-brand-400">
            run {runShort(d.run_id)} ›
          </Link>
        )}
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
          line={lineOfEnd(e, d)}
          gone={!!goneKey(e.standing)}
          editable={false}
          onChange={() => undefined}
        />
      )}

      {/* The scores of each channel pair it chose. */}
      <ScoreTable map={map} />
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
          {now.from_run_id === run.id
            ? `✓ This is what stands now: ${now.how} by ${who(now.user)}, ${when(now.decided_at)}${now.note ? ` (“${now.note}”)` : ''}.`
            : same
              ? '✓ The same as what stands now.'
              : '! Not what stands now (below).'}
        </p>
      )}
    </div>
  );
}

/** Each channel pair's currents and scores: head and tail RMS, their ratio, accuracy, r, nrmse. */
function ScoreTable({ map }: { map: ChannelPair[] }) {
  if (!map.length) return null;
  return (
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
                  title="accuracy_pct: after aligning the two and scaling the tail to the head's size, how well they agree sample by sample (smaller ÷ larger, averaged); a pair needs 85% unless r ≥ 0.99"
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
                  <td className="py-0.5 text-right">{p.accuracy_pct.toFixed(1)}%</td>
                  <td className="py-0.5 text-right">{p.r.toFixed(3)}</td>
                  <td className="py-0.5 text-right">{p.nrmse.toFixed(3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
  );
}
