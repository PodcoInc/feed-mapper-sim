import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { appErrorText, type EndResult, type ResultRow, type RunProgress, type RunSummary, type RunView } from '../../api/app';
import { appBase, who } from '../../app/results';
import { SiteHeader } from '../../app/SiteHeader';
import { useDomain } from '../../app/useDomain';
import { useNow, useTokenRenewed } from '../../app/UserBar';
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
  const [results, setResults] = useState<ResultRow[]>([]);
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


  // Where each tail stands now: who settled it, and with which head.
  useEffect(() => {
    api
      .results(site)
      .then((r) => setResults(r.ends))
      .catch(() => setResults([]));
  }, [api, site, liveState]);

  const base = appBase(user, site);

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
              results={results}
              runs={runs ?? []}
              user={user}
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

/** Where a run's tail stands now, as one line of its card. */
interface Line {
  e: EndResult;
  /** What the run found: the head, or the heads it could not tell apart. */
  found: { kind: 'head' | 'pick' | 'none'; text: string; settled: boolean };
  /** What became of it. */
  now: { text: string; tone: 'ok' | 'wait' | 'no' | 'gray' };
}

function lineOf(e: EndResult, run: RunSummary, row: ResultRow | undefined, runs: RunSummary[], user: string): Line {
  const settled = e.standing === 'confirmed' || e.standing === 'decided';
  const cands = e.reason_detail?.candidates ?? [];
  const head = settled && row?.matched_end ? row.matched_end.name : e.matched_end?.name;
  const pairs = settled && row?.channel_pairs && row.channel_pairs.length > 1 ? ` · ${row.channel_pairs.every(([h, t]) => h === t) ? row.channel_pairs.map(([h]) => h).join('·') : row.channel_pairs.map(([h, t]) => `${h}→${t}`).join(', ')}` : '';
  const found: Line['found'] =
    settled && row && !row.matched_end
      ? { kind: 'none', text: 'no head', settled }
      : head
        ? { kind: 'head', text: `${head}${pairs}`, settled }
        : e.outcome === 'no_match'
          ? { kind: 'none', text: 'no head', settled }
          : { kind: 'pick', text: cands.length ? `${cands.map((c) => c.cable_end.name).join(' or ')} ?` : (e.reason ?? 'cannot tell'), settled };
  const mine = run.user.id === user;
  const by = (u: ResultRow['decided_by']) => (u && u.id !== user ? `${who(u)} ` : '');
  let now: Line['now'];
  switch (e.standing) {
    case 'waiting': {
      const what = e.outcome === 'inconclusive' ? (cands.length ? 'pick one' : 'test again') : 'to confirm';
      now = mine ? { text: what, tone: 'wait' } : { text: `waits for ${who(run.user)}`, tone: 'wait' };
      break;
    }
    case 'confirmed':
    case 'decided': {
      // "✓ confirmed", "✓ Ken decided", "✓ not connected", "✓ Ken confirmed not connected".
      const name = by(row?.decided_by ?? null);
      now = { text: row && !row.matched_end ? `✓ ${name ? `${name}confirmed ` : ''}not connected` : `✓ ${name}${e.standing}`, tone: 'ok' };
      break;
    }
    case 'rejected':
      now = { text: `✕ ${mine ? '' : `${who(run.user)}: `}not right`, tone: 'no' };
      break;
    case 'replaced':
      now = { text: 'replaced later', tone: 'gray' };
      break;
    case 'outdated': {
      const newer = row?.run_id ? runs.find((x) => x.id === row.run_id) : undefined;
      now = { text: `not settled · ${newer ? `${hhmm(newer.queued_at)} took over` : 'a newer run took over'}`, tone: 'gray' };
      break;
    }
    default:
      now = { text: '', tone: 'gray' };
  }
  return { e, found, now };
}

const hhmm = (t: string) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const TONE = {
  ok: 'text-success-600 dark:text-success-400',
  wait: 'text-warning-600 dark:text-warning-400',
  no: 'text-error-600 dark:text-error-400',
  gray: 'font-normal text-gray-500 dark:text-gray-400',
};

/**
 * One run: when and who; then a line per tail with what the run found and what became of it (who
 * settled it, what waits and for whom, rejected, a newer run took over). The stripe on its left
 * and the words on its top right sum it up.
 */
function RunCard({
  r,
  progress,
  view,
  results,
  runs,
  user,
  mine,
  base,
  nameOf,
  starting,
  onAgain,
}: {
  r: RunSummary;
  progress: RunProgress | null;
  view?: RunView;
  results: ResultRow[];
  runs: RunSummary[];
  user: string;
  mine: boolean;
  base: string;
  nameOf: (mac: string) => string;
  starting: string | null;
  onAgain: () => void;
}) {
  const going = !['done', 'failed', 'cancelled'].includes(r.state);
  const lines = (view?.result?.ends ?? [])
    .filter((e) => e.cable_end.side === 'tail')
    .map((e) => lineOf(e, r, results.find((x) => x.cable_end.id === e.cable_end.id), runs, user));
  const n = (s: EndResult['standing']) => lines.filter((l) => l.e.standing === s).length;
  const waiting = n('waiting');
  const settled = n('confirmed') + n('decided');
  const missing = (r.failure_detail as { missing?: string[]; failed?: Record<string, string> } | null) ?? null;
  const who_ = [...(missing?.missing ?? []), ...Object.keys(missing?.failed ?? {})].map(nameOf);

  let sum: { text: string; tone: string; stripe: string; faded?: boolean };
  if (going) sum = { text: 'running', tone: 'text-brand-600 dark:text-brand-300', stripe: 'border-l-brand-500' };
  else if (r.state === 'failed') sum = { text: 'failed', tone: TONE.no, stripe: 'border-l-error-500' };
  else if (r.state === 'cancelled') sum = { text: 'cancelled', tone: TONE.gray, stripe: 'border-l-gray-300 dark:border-l-gray-600', faded: true };
  else if (!view) sum = { text: '', tone: '', stripe: 'border-l-gray-300 dark:border-l-gray-600' };
  else if (waiting) sum = { text: `${waiting} wait${waiting === 1 ? 's' : ''} for ${mine ? 'you' : who(r.user)}`, tone: TONE.wait, stripe: 'border-l-warning-500' };
  else if (lines.length && n('outdated') === lines.length) sum = { text: 'replaced by a newer run', tone: TONE.gray, stripe: 'border-l-gray-300 dark:border-l-gray-600', faded: true };
  else if (lines.length && settled === lines.length) sum = { text: '✓ all settled', tone: TONE.ok, stripe: 'border-l-success-500' };
  else {
    const parts = [
      settled && `${settled} settled`,
      n('rejected') && `${n('rejected')} rejected`,
      n('outdated') && `${n('outdated')} taken over`,
      n('replaced') && `${n('replaced')} replaced`,
    ].filter(Boolean);
    sum = { text: parts.join(' · '), tone: settled ? TONE.ok : TONE.gray, stripe: settled ? 'border-l-success-500' : 'border-l-gray-300 dark:border-l-gray-600' };
  }

  return (
    <div className={['mb-2.5 rounded-2xl border border-l-4 border-gray-200 bg-white p-3 dark:border-gray-800 dark:bg-gray-900', sum.stripe, sum.faded ? 'opacity-60' : ''].join(' ')}>
      <div className="flex items-center gap-2 text-sm">
        {going && <MiniRing r={r} progress={progress} />}
        <div className="min-w-0">
          <b>{hhmm(r.queued_at)}</b> <span className="text-gray-500">· {who(r.user)}</span>
          {going && <div className="text-xs text-brand-600 dark:text-brand-400">{PHASE[r.state] ?? r.state}</div>}
        </div>
        <span className={['ml-auto text-xs font-semibold', sum.tone].join(' ')}>{sum.text}</span>
      </div>
      {r.state === 'failed' && (
        <div className="mt-1 text-xs text-error-600 dark:text-error-400">
          {FAILURE[r.failure_reason ?? ''] ?? r.failure_reason}
          {who_.length > 0 && `: ${who_.join(', ')}`}
        </div>
      )}
      {going && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {r.tail_device_ids.map((m) => (
            <span key={m} className="rounded-lg border border-gray-200 px-1.5 text-[11px] text-gray-500 dark:border-gray-700">
              {nameOf(m)}
            </span>
          ))}
        </div>
      )}
      {lines.length > 0 && (
        <div className="mt-2 divide-y divide-gray-100 border-t border-gray-100 dark:divide-gray-800 dark:border-gray-800">
          {lines.map((l) => (
            <div key={l.e.cable_end.id} className="grid grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-2 py-1.5 text-xs">
              <b className="truncate text-[13px]">{l.e.cable_end.name}</b>
              <span className="flex min-w-0 items-center gap-1.5 text-gray-500 dark:text-gray-400">
                <Wire kind={l.found.kind} settled={l.found.settled} />
                <span className={['truncate', l.found.kind === 'none' ? '' : 'font-semibold text-gray-800 dark:text-gray-100'].join(' ')}>{l.found.text}</span>
              </span>
              <span className={['text-right text-[11px] font-semibold whitespace-nowrap', TONE[l.now.tone]].join(' ')}>{l.now.text}</span>
            </div>
          ))}
        </div>
      )}
      <div className="mt-2 flex items-center gap-3 text-xs">
        {mine && waiting > 0 && (
          <Link to={`${base}/runs/${r.id}`} className="rounded-lg bg-brand-500 px-3 py-1 font-semibold text-white hover:bg-brand-600">
            Settle ›
          </Link>
        )}
        <span className="ml-auto flex gap-3">
          {mine && !going && (
            <button type="button" className="cursor-pointer text-brand-600 hover:underline disabled:opacity-50 dark:text-brand-400" disabled={starting !== null} title="Start a new run with the same tails" onClick={onAgain}>
              {starting === r.id ? 'Starting…' : 'Run again'}
            </button>
          )}
          {!(mine && waiting > 0) && (
            <Link to={`${base}/runs/${r.id}`} className="text-brand-600 hover:underline dark:text-brand-400">
              Open ›
            </Link>
          )}
        </span>
      </div>
    </div>
  );
}

/** The short line between a tail and what the run found: solid once settled, dashed while it waits, dotted for no head. */
function Wire({ kind, settled }: { kind: Line['found']['kind']; settled: boolean }) {
  const cls =
    kind === 'none'
      ? 'border-dotted border-gray-400'
      : settled
        ? 'border-solid border-success-500'
        : kind === 'pick'
          ? 'border-dashed border-warning-500'
          : 'border-dashed border-brand-400';
  return <span className={['w-5 shrink-0 border-t-2', cls].join(' ')} />;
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
