import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AppError, appErrorText, type CableEnd, type EndInfo, type EndResult, type PriorResult, type ResultDetail, type RunView } from '../../api/app';
import { MatchGraph } from '../../app/MatchGraph';
import { VerdictCard } from '../../app/Verdicts';
import { appBase, endLabel, num, outcomeTone, pairsText, standingTone, who } from '../../app/results';
import { RunProgressView, stateTone } from '../../app/RunProgressView';
import { useDomain } from '../../app/useDomain';
import { UserBar } from '../../app/UserBar';
import { Badge, Button, Card, ErrorBanner, inputClass, Spinner } from '../../components/ui';
import { useSim } from '../../context/SimContext';

type Mode = 'confirm' | 'reject' | 'decide' | 'replace';

interface Panel {
  end: EndResult;
  mode: Mode;
  head: string | null; // matched_end_id
  pairs: number[][] | null; // channel_pairs, sent when not null
  replaces: PriorResult[];
  note: string;
  error: string | null;
  newer: string | null; // run_outdated: the newer run
}

/**
 * One run, as the app shows it (design §8): progress while it goes; when done, the summary of
 * this run's tails, what the owner can do with each (Confirm, Reject, Decide, Replace after a
 * conflict), and a match diagram. Only the fields the app doc guarantees are used.
 */
export default function RunPage() {
  const { user = '', site = '', runId = '' } = useParams();
  const d = useDomain(user, site);
  const { me } = useSim();
  const [view, setView] = useState<RunView | null>(null);
  const [details, setDetails] = useState<Record<string, ResultDetail>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [busy, setBusy] = useState(false);
  const live = d.run && d.run.run.id === runId ? d.run : null;
  const state = live?.run.state ?? view?.state;

  const load = useCallback(async () => {
    try {
      const r = await d.api.run(site, runId);
      setView(r);
      setError(null);
      const tails = (r.result?.ends ?? []).filter((e) => e.cable_end.side === 'tail');
      const got = await Promise.all(tails.map((e) => d.api.result(site, e.cable_end.id).catch(() => null)));
      const m: Record<string, ResultDetail> = {};
      got.forEach((x, i) => {
        if (x) m[tails[i].cable_end.id] = x;
      });
      setDetails(m);
    } catch (e) {
      setError(appErrorText(e));
    }
  }, [d.api, site, runId]);

  // Read it on opening and whenever the pushed state changes (done brings the result).
  useEffect(() => {
    void load();
  }, [load, live?.run.state]);

  const owner = view ? view.user.id === user : false;
  const tails = (view?.result?.ends ?? []).filter((e) => e.cable_end.side === 'tail');
  const decided: Record<string, EndInfo> = {};
  for (const [id, x] of Object.entries(details)) {
    if (x.confirmed?.from_run_id === runId && x.confirmed.how === 'decided' && x.confirmed.matched_end) decided[id] = x.confirmed.matched_end;
  }

  const open = (end: EndResult, mode: Mode, replaces: PriorResult[] = []) => {
    const cands = end.reason_detail?.candidates ?? [];
    const head = end.matched_end?.id ?? (end.outcome === 'inconclusive' ? (cands[0]?.cable_end.id ?? null) : null);
    setPanel({
      end,
      mode,
      head,
      pairs: end.reason === 'channel_ambiguous' && head ? defaultPairs(d.state?.cable_ends ?? [], head, end.cable_end.id) : null,
      replaces,
      note: '',
      error: null,
      newer: null,
    });
  };

  const submit = async () => {
    if (!panel) return;
    const endId = panel.end.cable_end.id;
    const note = panel.note.trim();
    setBusy(true);
    setNotice(null);
    try {
      let ans;
      if (panel.mode === 'confirm') ans = await d.api.confirm(site, endId, { run_id: runId, ...(note ? { note } : {}) });
      else if (panel.mode === 'reject') ans = await d.api.reject(site, endId, { run_id: runId, ...(note ? { note } : {}) });
      else if (panel.mode === 'decide')
        ans = await d.api.decide(site, endId, { run_id: runId, matched_end_id: panel.head ?? '', ...(panel.pairs ? { channel_pairs: panel.pairs } : {}), note });
      else
        ans = await d.api.replace(site, endId, {
          run_id: runId,
          matched_end_id: panel.head,
          ...(panel.pairs ? { channel_pairs: panel.pairs } : {}),
          replaces: panel.replaces.map((r) => r.id),
          note,
        });
      const done = `${panel.mode} ${panel.end.cable_end.name}: ${ans.end.status}${ans.end.matched_end ? ` with ${ans.end.matched_end.name}` : ''}`;
      const gone = ans.replaced.map((r) => `${who(r.user)}'s ${r.cable_end.name} ↔ ${r.matched_end?.name ?? 'not connected'}`);
      setNotice(gone.length ? `${done}. Replaced ${gone.join(' and ')}.` : `${done}.`);
      setPanel(null);
      await load();
    } catch (e) {
      const b = e instanceof AppError ? e.body : null;
      if (b && (b.code === 'confirmed_elsewhere' || b.code === 'conflicts_changed') && b.conflicts) {
        // Ask before replacing what someone confirmed earlier; Replace needs a note.
        setPanel({ ...panel, mode: 'replace', replaces: b.conflicts, error: b.code === 'conflicts_changed' ? 'The conflicts changed since you looked; here they are again.' : null });
      } else {
        setPanel({ ...panel, error: appErrorText(e), newer: b?.code === 'run_outdated' && typeof b.newer_run_id === 'string' ? b.newer_run_id : null });
      }
    } finally {
      setBusy(false);
    }
  };

  const base = appBase(user, site);
  const portal = me ? `${me.portal_url}/runs/${runId}` : null;
  const found = tails.filter((e) => e.outcome === 'matched').length;
  const review = tails.filter((e) => e.outcome === 'inconclusive').length;
  const unmatched = tails.filter((e) => e.outcome === 'no_match').length;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <UserBar user={user} site={site} onRenewed={d.reconnect} />
      <div className="flex flex-wrap items-center gap-3">
        <Link to={base} className="text-sm text-brand-600 hover:underline dark:text-brand-400">
          ← {site}
        </Link>
        <h1 className="text-xl font-semibold text-gray-900 dark:text-white">Run</h1>
        <span className="font-mono text-xs text-gray-500">{runId}</span>
        {state && <Badge tone={stateTone(state)}>{state}</Badge>}
        {view && <span className="text-sm text-gray-500">by {who(view.user)}</span>}
        <span className="ml-auto flex gap-4 text-sm">
          <Link to={`${base}/runs`} className="text-brand-600 hover:underline dark:text-brand-400">
            All runs
          </Link>
          <Link to={`${base}/results`} className="text-brand-600 hover:underline dark:text-brand-400">
            Results overview
          </Link>
          {portal && (
            <a href={portal} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline dark:text-brand-400">
              Open in the portal ↗
            </a>
          )}
        </span>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {notice && (
        <div className="rounded-lg bg-success-50 px-4 py-2 text-sm text-success-700 dark:bg-success-500/15 dark:text-success-400">{notice}</div>
      )}
      {!view && !error && <Spinner />}

      {(live || view) && state !== 'done' && (
        <Card header={<span className="font-medium">Progress</span>}>
          <RunProgressView run={live?.run ?? view!} progress={live?.progress ?? null} />
          {!live && view && !['failed', 'cancelled'].includes(view.state) && (
            <p className="mt-2 text-xs text-gray-500">Step by step progress is pushed only to the user who started the run.</p>
          )}
        </Card>
      )}

      {view?.state === 'failed' && (
        <Card header={<span className="font-medium text-error-600">Failed: {view.failure_reason}</span>}>
          <pre className="overflow-x-auto text-xs">{JSON.stringify(view.failure_detail, null, 2)}</pre>
          <p className="mt-2 text-xs text-gray-500">The text above is the server's failure_detail as it came; the portal's run page shows the timeline.</p>
        </Card>
      )}

      {view?.result && (
        <>
          <Card
            header={
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-medium">
                  {found} feed{found === 1 ? '' : 's'} found · {review} need{review === 1 ? 's' : ''} review · {unmatched} unmatched
                </span>
                {!owner && <span className="text-xs text-gray-500">Only the run's owner ({who(view.user)}) can handle these.</span>}
              </div>
            }
          >
            <div className="divide-y divide-gray-100 dark:divide-gray-800">
              {tails.map((e) => (
                <TailRow
                  key={e.cable_end.id}
                  e={e}
                  detail={details[e.cable_end.id]}
                  runId={runId}
                  owner={owner}
                  open={open}
                  panel={panel?.end.cable_end.id === e.cable_end.id ? panel : null}
                  setPanel={setPanel}
                  submit={submit}
                  busy={busy}
                  ends={view.result!.ends}
                  cableEnds={d.state?.cable_ends ?? []}
                  base={base}
                />
              ))}
              {tails.length === 0 && <p className="py-2 text-sm text-gray-500">This run has no tail ends.</p>}
            </div>
          </Card>
          <Card header={<span className="font-medium">Match diagram</span>}>
            <MatchGraph ends={view.result.ends} decided={decided} />
          </Card>
        </>
      )}
      <VerdictCard domain={site} runId={runId} state={state} />
    </div>
  );
}

function TailRow({
  e,
  detail,
  runId,
  owner,
  open,
  panel,
  setPanel,
  submit,
  busy,
  ends,
  cableEnds,
  base,
}: {
  e: EndResult;
  detail?: ResultDetail;
  runId: string;
  owner: boolean;
  open: (e: EndResult, m: Mode, replaces?: PriorResult[]) => void;
  panel: Panel | null;
  setPanel: (p: Panel | null) => void;
  submit: () => Promise<void>;
  busy: boolean;
  ends: EndResult[];
  cableEnds: CableEnd[];
  base: string;
}) {
  const waiting = e.standing === 'waiting';
  const can = owner && waiting;
  const decidable = e.reason === 'ambiguous' || e.reason === 'channel_ambiguous';
  // The end's detail tells of a conflict ahead of time when this run is the one it goes by.
  const conflict = detail && detail.run_id === runId && detail.conflict ? detail.conflict_with : [];
  const why = owner ? undefined : "Only the run's owner can do this";

  return (
    <div className="space-y-2 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <b>{endLabel(e.cable_end)}</b>
        <span className="text-xs text-gray-500">{e.cable_end.device_id}</span>
        <Badge tone={outcomeTone(e.outcome)}>{e.outcome}</Badge>
        {e.matched_end && <span>→ {endLabel(e.matched_end)}</span>}
        {e.reason && <span className="text-gray-600 dark:text-gray-300">{e.reason}</span>}
        {e.margin !== null && <span className="text-xs text-gray-500">margin {num(e.margin)}</span>}
        {e.standing && <Badge tone={standingTone(e.standing)}>{e.standing}</Badge>}
        <span className={`ml-auto flex gap-2 ${waiting ? '' : 'hidden'}`}>
          {e.outcome === 'matched' && (
            <>
              <Button size="xs" disabled={!can} title={why} onClick={() => open(e, conflict.length ? 'replace' : 'confirm', conflict)}>
                {conflict.length ? 'Replace…' : 'Confirm'}
              </Button>
              <Button size="xs" variant="secondary" disabled={!can} title={why} onClick={() => open(e, 'reject')}>
                Reject
              </Button>
            </>
          )}
          {e.outcome === 'no_match' && (
            <Button size="xs" disabled={!can} title={why} onClick={() => open(e, conflict.length ? 'replace' : 'confirm', conflict)}>
              {conflict.length ? 'Replace…' : 'Confirm not connected'}
            </Button>
          )}
          {e.outcome === 'inconclusive' &&
            (decidable ? (
              <Button size="xs" disabled={!can} title={why} onClick={() => open(e, 'decide')}>
                Decide…
              </Button>
            ) : (
              <span className="text-xs text-gray-500">Nothing to decide: fix the cause and run again</span>
            ))}
        </span>
      </div>
      {conflict.length > 0 && waiting && (
        <div className="text-xs text-error-600 dark:text-error-400">Conflicts with: {conflict.map(priorText).join('; ')}</div>
      )}
      {detail?.confirmed && detail.confirmed.from_run_id === runId && (
        <div className="text-xs text-gray-500">
          {detail.confirmed.how} by {who(detail.confirmed.user)}
          {detail.confirmed.matched_end ? ` with ${detail.confirmed.matched_end.name}` : ' as not connected'}
          {detail.confirmed.channel_map ? ` · channels ${detail.confirmed.channel_map.map((p) => `${p.head.channel}→${p.tail.channel}`).join(', ')}` : ''}
          {detail.confirmed.note ? ` · “${detail.confirmed.note}”` : ''}
        </div>
      )}
      {e.standing === 'replaced' && detail?.replaced_by && (
        <div className="text-xs text-error-600 dark:text-error-400">
          Replaced by {who(detail.replaced_by.user)}: “{detail.replaced_by.note}”
        </div>
      )}
      {e.standing === 'outdated' && detail?.run_id && detail.run_id !== runId && (
        <div className="text-xs text-gray-500">
          A newer run decides this end: <Link to={`${base}/runs/${detail.run_id}`}>{detail.run_id.slice(-8)}</Link>
        </div>
      )}
      {panel && <ActionPanel p={panel} setPanel={setPanel} submit={submit} busy={busy} ends={ends} cableEnds={cableEnds} base={base} />}
    </div>
  );
}

function priorText(r: PriorResult): string {
  return `${who(r.user)}'s ${r.cable_end.name} ↔ ${r.matched_end?.name ?? 'not connected'}`;
}

function ActionPanel({
  p,
  setPanel,
  submit,
  busy,
  ends,
  cableEnds,
  base,
}: {
  p: Panel;
  setPanel: (p: Panel | null) => void;
  submit: () => Promise<void>;
  busy: boolean;
  ends: EndResult[];
  cableEnds: CableEnd[];
  base: string;
}) {
  const cands = p.end.reason_detail?.candidates ?? [];
  const pick = p.end.outcome === 'inconclusive' && (p.mode === 'decide' || p.mode === 'replace');
  const noteNeeded = p.mode === 'decide' || p.mode === 'replace';
  const title = {
    confirm: p.end.outcome === 'no_match' ? 'Confirm: not connected to any head' : `Confirm ${p.end.cable_end.name} ↔ ${p.end.matched_end?.name}`,
    reject: `Reject the suggestion ${p.end.matched_end?.name ?? ''}`,
    decide: 'Decide: pick one of this run\'s candidates',
    replace: 'Replace what was confirmed earlier',
  }[p.mode];
  const headEnd = ends.find((x) => x.cable_end.id === p.head)?.cable_end;

  return (
    <div className="space-y-3 rounded-lg bg-gray-50 p-3 dark:bg-white/[0.04]">
      <div className="font-medium">{title}</div>
      {p.mode === 'replace' && (
        <div className="space-y-1 text-xs">
          <div>These confirmed results will be cleared:</div>
          {p.replaces.map((r) => (
            <div key={r.id} className="text-error-600 dark:text-error-400">
              {priorText(r)} <span className="text-gray-500">(from run {r.from_run_id.slice(-8)}, {new Date(r.decided_at).toLocaleString()})</span>
            </div>
          ))}
          {!pick && <div>New result: {p.end.cable_end.name} ↔ {headEnd?.name ?? 'not connected'}</div>}
        </div>
      )}
      {pick && (
        <div className="space-y-1">
          {cands.map((c) => (
            <label key={c.cable_end.id} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                checked={p.head === c.cable_end.id}
                onChange={() =>
                  setPanel({
                    ...p,
                    head: c.cable_end.id,
                    pairs: p.end.reason === 'channel_ambiguous' ? defaultPairs(cableEnds, c.cable_end.id, p.end.cable_end.id) : p.pairs,
                  })
                }
              />
              <b>{endLabel(c.cable_end)}</b>
              <span className="text-xs text-gray-500">score {c.score.toFixed(4)}</span>
              {c.matched_to && <span className="text-xs text-warning-600">already matched to {c.matched_to.name} in this run</span>}
              {c.channel_margin != null && <span className="text-xs text-gray-500">channel margin {num(c.channel_margin)}</span>}
            </label>
          ))}
        </div>
      )}
      {p.pairs && (
        <PairsEditor
          pairs={p.pairs}
          choices={cableEnds.find((x) => x.id === p.end.cable_end.id)?.channels.map((c) => c.channel) ?? []}
          onChange={(pairs) => setPanel({ ...p, pairs })}
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input
          className={`${inputClass} min-w-64 flex-1`}
          placeholder={noteNeeded ? 'Note (required): why this one' : 'Note (optional)'}
          value={p.note}
          maxLength={1000}
          onChange={(ev) => setPanel({ ...p, note: ev.target.value })}
        />
        <Button size="sm" variant={p.mode === 'replace' ? 'warning' : p.mode === 'reject' ? 'secondary' : 'primary'} loading={busy} onClick={() => void submit()}>
          {p.mode === 'replace' ? 'Replace' : p.mode[0].toUpperCase() + p.mode.slice(1)}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setPanel(null)}>
          Cancel
        </Button>
      </div>
      {p.error && (
        <div className="text-xs text-error-600 dark:text-error-400">
          {p.error}
          {p.newer && (
            <>
              {' '}
              <Link to={`${base}/runs/${p.newer}`} className="underline">
                Open the newer run
              </Link>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Head channel i goes with tail channel i, in channel order: the starting point to adjust. */
function defaultPairs(ends: CableEnd[], head: string, tail: string): number[][] | null {
  const h = ends.find((x) => x.id === head)?.channels.map((c) => c.channel) ?? [];
  const t = ends.find((x) => x.id === tail)?.channels.map((c) => c.channel) ?? [];
  if (!h.length || h.length !== t.length) return null;
  return h.map((c, i) => [c, t[i]]);
}

function PairsEditor({ pairs, choices, onChange }: { pairs: number[][]; choices: number[]; onChange: (p: number[][]) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <span className="text-xs text-gray-500">Channels (head → tail):</span>
      {pairs.map(([h, t], i) => (
        <label key={h} className="flex items-center gap-1">
          {h} →
          <select
            className={`${inputClass} w-16 py-0.5`}
            value={t}
            onChange={(ev) => onChange(pairs.map((x, j) => (j === i ? [h, Number(ev.target.value)] : x)))}
          >
            {choices.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      ))}
      <span className="text-xs text-gray-500">{pairsText(pairs)}</span>
    </div>
  );
}
