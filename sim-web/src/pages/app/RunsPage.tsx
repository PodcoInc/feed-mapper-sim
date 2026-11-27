import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { appErrorText, type EndResult, type RunProgress, type RunSummary, type RunView } from '../../api/app';
import { sim } from '../../api/client';
import type { VerdictKind, VerdictSummary } from '../../api/types';
import { appBase, who } from '../../app/results';
import { SiteHeader } from '../../app/SiteHeader';
import { useDomain } from '../../app/useDomain';
import { useNow, useTokenRenewed } from '../../app/UserBar';
import { VERDICTS, verdictLine } from '../../app/Verdicts';
import { Button, ErrorBanner, Spinner } from '../../components/ui';

const PAGE = 50;

/**
 * GET /domains/{id}/runs: the site's runs, newest first, optionally only this user's, as cards by
 * day. A finished run lists what it found for each tail; one going shows its phase.
 */
export default function RunsPage() {
  const { user = '', site = '' } = useParams();
  const d = useDomain(user, site);
  const api = d.api;
  const [views, setViews] = useState<Record<string, RunView>>({});
  const [mine, setMine] = useState(false);
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [verdicts, setVerdicts] = useState<Record<string, VerdictSummary>>({});
  const [starting, setStarting] = useState<string | null>(null);
  const nav = useNavigate();
  const liveState = d.run?.run.state;

  const load = useCallback(
    async (before?: string) => {
      setBusy(true);
      try {
        const page = await api.runs(site, { user: mine ? user : undefined, limit: PAGE, before });
        setRuns((r) => (before && r ? [...r, ...page] : page));
        setMore(page.length === PAGE);
        setError(null);
      } catch (e) {
        setError(appErrorText(e));
      } finally {
        setBusy(false);
      }
    },
    [api, site, user, mine],
  );

  // Again when this user's run moves on, so its card follows it.
  useEffect(() => {
    void load();
  }, [load, liveState]);

  // What each finished run found: its tails, from the run itself.
  useEffect(() => {
    const want = (runs ?? []).filter((r) => r.state === 'done' && !views[r.id]);
    if (want.length === 0) return;
    Promise.all(want.map((r) => api.run(site, r.id).catch(() => null))).then((got) =>
      setViews((v) => ({ ...v, ...Object.fromEntries(got.filter((x): x is RunView => !!x).map((x) => [x.id, x])) })),
    );
  }, [runs, api, site]); // eslint-disable-line react-hooks/exhaustive-deps

  // The simulator's verdicts (not part of the app): the newest runs simulated devices recorded.
  useEffect(() => {
    sim
      .verdicts(site)
      .then((list) => setVerdicts(Object.fromEntries(list.map((v) => [v.run_id, v]))))
      .catch(() => setVerdicts({}));
  }, [site, liveState]);

  const base = appBase(user, site);
  const totals: Partial<Record<VerdictKind, number>> = {};
  for (const v of Object.values(verdicts)) for (const k of VERDICTS) totals[k] = (totals[k] ?? 0) + (v.counts?.[k] ?? 0);
  const judged = Object.values(verdicts).filter((v) => v.counts).length;

  // Run again: a new run of the same tails, by this page's user (only their own tails can run).
  const again = async (r: RunSummary) => {
    setStarting(r.id);
    try {
      const run = await api.startRun(site, r.tail_device_ids);
      d.setRun({ run, progress: null });
      nav(`${base}/runs/${run.id}`);
    } catch (e) {
      setError(appErrorText(e));
      setStarting(null);
    }
  };

  const nameOf = (mac: string) => d.state?.cable_ends.find((c) => c.device_id === mac)?.name ?? d.state?.devices.find((x) => x.device_id === mac)?.name ?? mac.slice(-5);
  const days: [string, RunSummary[]][] = [];
  for (const r of runs ?? []) {
    const k = dayLabel(r.queued_at);
    const last = days[days.length - 1];
    if (last && last[0] === k) last[1].push(r);
    else days.push([k, [r]]);
  }

  useTokenRenewed(load);
  return (
    <div className="mx-auto max-w-xl pb-16">
      <SiteHeader user={user} site={site} tab="runs" refresh={liveState} />
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        {(
          [
            [false, 'All'],
            [true, 'Mine'],
          ] as const
        ).map(([k, l]) => (
          <button
            key={l}
            type="button"
            onClick={() => setMine(k)}
            className={[
              'cursor-pointer rounded-full border px-3 py-1 text-xs',
              mine === k ? 'border-brand-500 bg-brand-500 text-white' : 'border-gray-300 hover:border-brand-400 dark:border-gray-600',
            ].join(' ')}
          >
            {l}
          </button>
        ))}
        {judged > 0 && (
          <span className="ml-auto text-xs text-violet-600 dark:text-violet-300" title="Worked out by the simulator; not part of the app">
            Simulator: {verdictLine(totals)}
          </span>
        )}
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {!runs && !error && <Spinner />}
      {runs && runs.length === 0 && <p className="py-6 text-center text-sm text-gray-500">No runs yet.</p>}
      {days.map(([day, list]) => (
        <div key={day}>
          <div className="mt-3 mb-1.5 text-[11px] font-semibold tracking-wide text-gray-500 uppercase dark:text-gray-400">{day}</div>
          {list.map((r) => (
            <RunCard
              key={r.id}
              r={d.run && d.run.run.id === r.id ? d.run.run : r}
              progress={d.run && d.run.run.id === r.id ? d.run.progress : null}
              view={views[r.id]}
              verdict={verdicts[r.id]?.counts}
              mine={r.user.id === user}
              base={base}
              nameOf={nameOf}
              starting={starting}
              onAgain={() => void again(r)}
            />
          ))}
        </div>
      ))}
      {more && runs && (
        <Button className="mt-2 w-full" size="sm" variant="secondary" loading={busy} onClick={() => void load(runs[runs.length - 1].queued_at)}>
          Older runs
        </Button>
      )}
    </div>
  );
}

function dayLabel(t: string): string {
  const d = new Date(t);
  const today = new Date();
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString();
}

const PHASE: Partial<Record<RunSummary['state'], string>> = {
  queued: 'In the queue',
  preparing: 'Sync · getting ready',
  capturing: 'Sample · recording',
  uploading: 'Upload',
  matching: 'Compare',
};
const STEPS: RunSummary['state'][] = ['queued', 'preparing', 'capturing', 'uploading', 'matching', 'done'];

const FAILURE: Record<string, string> = {
  missing_start: 'A device did not start',
  device_failed: 'A device failed',
  device_offline: 'A device is offline',
  prepare_failed: 'A device could not get ready',
  upload_timeout: 'An upload did not come',
  start_spread: 'The devices did not start together',
};

/** One run: when, who, its state; what it found per tail when done, its phase while it goes. */
function RunCard({
  r,
  progress,
  view,
  verdict,
  mine,
  base,
  nameOf,
  starting,
  onAgain,
}: {
  r: RunSummary;
  progress: RunProgress | null;
  view?: RunView;
  verdict?: Partial<Record<VerdictKind, number>>;
  mine: boolean;
  base: string;
  nameOf: (mac: string) => string;
  starting: string | null;
  onAgain: () => void;
}) {
  const going = !['done', 'failed', 'cancelled'].includes(r.state);
  const time = new Date(r.queued_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const tails = (view?.result?.ends ?? []).filter((e) => e.cable_end.side === 'tail');
  const missing = (r.failure_detail as { missing?: string[]; failed?: Record<string, string> } | null) ?? null;
  const who_ = [...(missing?.missing ?? []), ...Object.keys(missing?.failed ?? {})].map(nameOf);
  const badge = going
    ? 'bg-brand-500/15 text-brand-600 dark:text-brand-300'
    : r.state === 'done'
      ? 'bg-success-500/15 text-success-700 dark:text-success-400'
      : r.state === 'failed'
        ? 'bg-error-500/15 text-error-600 dark:text-error-400'
        : 'bg-gray-500/15 text-gray-500';
  return (
    <div className={['mb-2 rounded-2xl border bg-white p-3 dark:bg-gray-900', going ? 'border-brand-400 dark:border-brand-500/60' : 'border-gray-200 dark:border-gray-800'].join(' ')}>
      <div className="flex items-center gap-2 text-sm">
        {going && <MiniRing r={r} progress={progress} />}
        <div className="min-w-0">
          <b>{time}</b> <span className="text-gray-500">· {who(r.user)}</span>
          {going && <div className="text-xs text-brand-600 dark:text-brand-400">{PHASE[r.state] ?? r.state}</div>}
        </div>
        <span className={['ml-auto rounded-full px-2 text-[11px] font-semibold', badge].join(' ')}>{going ? 'running' : r.state}</span>
      </div>
      {r.state === 'failed' && (
        <div className="mt-1 text-xs text-error-600 dark:text-error-400">
          {FAILURE[r.failure_reason ?? ''] ?? r.failure_reason}
          {who_.length > 0 && `: ${who_.join(', ')}`}
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {tails.length > 0 ? tails.map((e) => <TailChip key={e.cable_end.id} e={e} />) : r.state !== 'failed' && r.tail_device_ids.map((m) => <span key={m} className="rounded-lg border border-gray-200 px-1.5 text-[11px] text-gray-500 dark:border-gray-700">{nameOf(m)}</span>)}
      </div>
      <div className="mt-2 flex items-center gap-2 text-xs">
        {verdict && VERDICTS.some((k) => (verdict[k] ?? 0) > 0) && (
          <span className="rounded-md bg-violet-50 px-1.5 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300" title="Worked out by the simulator; not part of the app">
            Simulator {verdictLine(verdict)}
          </span>
        )}
        <span className="ml-auto flex gap-3">
          {mine && !going && (
            <button type="button" className="cursor-pointer text-brand-600 hover:underline disabled:opacity-50 dark:text-brand-400" disabled={starting !== null} title="Start a new run with the same tails" onClick={onAgain}>
              {starting === r.id ? 'Starting…' : 'Run again'}
            </button>
          )}
          <Link to={`${base}/runs/${r.id}`} className="text-brand-600 hover:underline dark:text-brand-400">
            Open ›
          </Link>
        </span>
      </div>
    </div>
  );
}

/** A small ring: the capture counting down, or how far the run is through its steps. */
function MiniRing({ r, progress }: { r: RunSummary; progress: RunProgress | null }) {
  const now = useNow(500);
  const cap = progress?.capture;
  const capFrac = cap ? Math.min(1, Math.max(0, (now - Date.parse(cap.started_at)) / cap.duration_ms)) : 0;
  const frac = r.state === 'capturing' && cap ? capFrac : Math.max(0, STEPS.indexOf(r.state)) / (STEPS.length - 1);
  const left = r.state === 'capturing' && cap ? Math.max(0, Math.ceil((cap.duration_ms * (1 - capFrac)) / 1000)) : null;
  const L = 2 * Math.PI * 14;
  return (
    <svg viewBox="0 0 36 36" className="h-9 w-9 shrink-0 -rotate-90">
      <circle cx="18" cy="18" r="14" fill="none" strokeWidth="4" className="stroke-gray-200 dark:stroke-gray-700" />
      <circle cx="18" cy="18" r="14" fill="none" strokeWidth="4" strokeLinecap="round" className="stroke-brand-500" strokeDasharray={L} strokeDashoffset={L * (1 - frac)} />
      {left !== null && (
        <text x="18" y="22" textAnchor="middle" fontSize="10" className="rotate-90 fill-gray-800 dark:fill-white" style={{ transformOrigin: '18px 18px' }}>
          {left}s
        </text>
      )}
    </svg>
  );
}

/** What a run found for one tail: ✓ the head, ? when it waits or cannot tell, ✕ no head; faded once it no longer stands. */
function TailChip({ e }: { e: EndResult }) {
  const settled = e.standing === 'confirmed' || e.standing === 'decided';
  // Rejected or replaced: struck through; outdated (a newer run decides it): faded.
  const gone = e.standing === 'rejected' || e.standing === 'replaced';
  const old = e.standing === 'outdated';
  const cands = e.reason_detail?.candidates ?? [];
  let text: string;
  let cls: string;
  if (e.outcome === 'matched') {
    text = `${settled ? '✓' : '?'} ${e.matched_end?.name ?? ''}`;
    cls = settled ? 'border-success-500/60 text-success-600 dark:text-success-400' : 'border-dashed border-brand-400 text-brand-600 dark:text-brand-300';
  } else if (e.outcome === 'no_match') {
    text = '✕ none';
    cls = settled ? 'border-gray-300 text-gray-500 dark:border-gray-600' : 'border-dashed border-gray-300 text-gray-500 dark:border-gray-600';
  } else if (settled) {
    text = '✓ decided';
    cls = 'border-success-500/60 text-success-600 dark:text-success-400';
  } else {
    text = e.reason === 'channel_ambiguous' ? '? channels' : cands.length === 1 ? `? ${cands[0].cable_end.name}` : cands.length > 1 ? `? ${cands.length} heads` : `? ${e.reason ?? ''}`;
    cls = 'border-warning-500/60 text-warning-600 dark:text-warning-400';
  }
  return (
    <span className={['inline-flex items-center gap-1 rounded-lg border px-1.5 text-[11px]', cls, gone ? 'line-through opacity-50' : old ? 'opacity-50' : ''].join(' ')} title={old ? 'a newer run decides this' : (e.standing ?? '')}>
      <b className="text-gray-800 dark:text-gray-100">{e.cable_end.name}</b>
      {text}
    </span>
  );
}
