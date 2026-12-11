import { foundOf, RunRow, type RunTally } from '../../components/ui/RunRow';
import { SettleWords, settleRowClass } from '../../components/ui/rules';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { type RunProgress, type RunSummary, type RunView } from '../../api/app';
import { appBase, runShort, when, who } from '../../app/results';
import { deviceWords } from '../../app/ExplainBox';
import { PHASE_COLOR } from '../../app/phases';
import { explainFailure } from '../../app/explain';
import { SiteHeader } from '../../app/SiteHeader';
import { useSite } from '../../app/SiteLayout';
import { appErrorNode } from '../../app/ErrorText';
import { useNow, useTokenRenewed } from '../../app/UserBar';
import { Button, ErrorBanner, Spinner, Toggle } from '../../components/ui';

const PAGE = 50;

/**
 * History (G), from the map's History ›: GET /domains/{id}/runs, the site's runs, newest first,
 * optionally only this user's, as cards by day with a tally of where their tails stand. A tap opens
 * a done run's results (D), else its progress page.
 */
export default function RunsPage() {
  const { user = '', site = '' } = useParams();
  const d = useSite();
  const api = d.api;
  const [views, setViews] = useState<Record<string, RunView>>({});
  const [mine, setMine] = useState(false);
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [more, setMore] = useState(false);
  // A plain sentence, the code under Details (appErrorNode), or a sentence of the page's own.
  const [error, setError] = useState<ReactNode>(null);
  const [busy, setBusy] = useState(false);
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
        setError(appErrorNode(e));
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


  const base = appBase(user, site);

  const nameOf = (mac: string) => d.state?.cable_ends.find((c) => c.device_id === mac)?.name ?? d.state?.devices.find((x) => x.device_id === mac)?.name ?? mac.slice(-5);
  const deviceOf = deviceWords(d.state);
  const days: [string, RunSummary[]][] = [];
  // A run going or waiting its turn on top, under "Now"; then the rest by day.
  const going = (r: RunSummary) => !['done', 'failed', 'cancelled'].includes(r.state);
  const ordered = [...(runs ?? []).filter(going), ...(runs ?? []).filter((r) => !going(r))];
  for (const r of ordered) {
    const k = going(r) ? 'Now' : dayLabel(r.queued_at);
    const last = days[days.length - 1];
    if (last && last[0] === k) last[1].push(r);
    else days.push([k, [r]]);
  }

  useTokenRenewed(load);
  return (
    <div className="mx-auto max-w-xl pb-16">
      <SiteHeader user={user} site={site} title="History" back={{ to: base, label: 'Map' }} history={false} refresh={liveState} />
      {/* The same control as Results: a switch, "Only mine". */}
      <div className="mb-2 flex items-center">
        <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
          Only mine
          <Toggle on={mine} onChange={setMine} label="Only my runs" />
        </label>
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
              mine={r.user.id === user}
              base={base}
              nameOf={nameOf}
              deviceOf={deviceOf}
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

/** The day a run is listed under: today, yesterday, else its date as the times are written (YYYY-MM-DD). */
function dayLabel(t: string): string {
  const d = new Date(t);
  const today = new Date();
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return when(t).slice(0, 10);
}

/** A run under way in the portal's words. */
const PHASE: Partial<Record<RunSummary['state'], string>> = {
  queued: 'Queued',
  preparing: 'Preparing',
  capturing: 'Capturing',
  uploading: 'Uploading',
  matching: 'Matching',
};
const STEPS: RunSummary['state'][] = ['queued', 'preparing', 'capturing', 'uploading', 'matching', 'done'];

const TONE = {
  ok: 'text-success-600 dark:text-success-400',
  wait: 'text-warning-600 dark:text-warning-400',
  no: 'text-error-600 dark:text-error-400',
  gray: 'font-normal text-gray-500 dark:text-gray-300',
};

/**
 * One run, a record (2026-12-11): when and who, and what it found for its tails (the stripe on its
 * left says it too: green a head found, orange could not tell, grey no head). Nothing of what came
 * after (settled, not right, cleared, a newer run): that is the site's. The one exception: your own
 * run's answers still waiting, "→ Settle N tails".
 */
function RunCard({
  r,
  progress,
  view,
  mine,
  base,
  nameOf,
  deviceOf,
}: {
  r: RunSummary;
  progress: RunProgress | null;
  view?: RunView;
  mine: boolean;
  base: string;
  nameOf: (mac: string) => string;
  /** A device as words for a sentence ("the device on DB-1"). */
  deviceOf: (mac: string) => string;
}) {
  const going = !['done', 'failed', 'cancelled'].includes(r.state);
  const tails = (view?.result?.ends ?? []).filter((e) => e.cable_end.side === 'tail');
  // Your own run's answers still waiting for you: the one thing said of what stands.
  const waiting = mine ? tails.filter((e) => e.standing === 'waiting').length : 0;
  // What the run found, as the run lines say it everywhere (RunTails).
  const tally: RunTally | null = tails.length
    ? { found: { head: 0, phases: 0, unclear: 0, none: 0, ...Object.fromEntries((['head', 'phases', 'unclear', 'none'] as const).map((k) => [k, tails.filter((e) => foundOf(e.outcome, e.reason) === k).length])) } }
    : null;

  let sum: { text: string; tone: string; stripe: string; faded?: boolean };
  // Waiting its turn is not running: said apart, with its place in the queue.
  if (r.state === 'queued')
    sum = { text: `In the queue${r.queue_position ? ` · ${r.queue_position}` : ''}`, tone: 'text-brand-600 dark:text-brand-300', stripe: 'border-l-brand-500 dark:border-l-brand-500' };
  else if (going) sum = { text: 'Running', tone: 'text-brand-600 dark:text-brand-300', stripe: 'border-l-brand-500 dark:border-l-brand-500' };
  else if (r.state === 'failed') sum = { text: 'Failed', tone: TONE.no, stripe: 'border-l-error-500 dark:border-l-error-500' };
  else if (r.state === 'cancelled') sum = { text: 'Cancelled', tone: TONE.gray, stripe: 'border-l-gray-300 dark:border-l-gray-500', faded: true };
  // Done: the stripe says what it found (a head found first, then phases unclear or could not tell, else no head); no words beside it.
  else if (tally?.found.head) sum = { text: '', tone: '', stripe: 'border-l-success-500 dark:border-l-success-500' };
  else if (tally?.found.phases || tally?.found.unclear) sum = { text: '', tone: '', stripe: 'border-l-warning-500 dark:border-l-warning-500' };
  else sum = { text: '', tone: '', stripe: 'border-l-gray-300 dark:border-l-gray-500' };

  return (
    <RunRow
      layout="compact"
      // Done: that run's results (D); going, failed or cancelled: its progress page, which says so.
      run={{
        id: r.id,
        shortId: runShort(r.id),
        queued_at: r.queued_at,
        user: who(r.user),
        tally,
        failure: r.state === 'failed' ? explainFailure(r.failure_reason, r.failure_detail as Record<string, unknown> | null, deviceOf).title : null,
        to: `${base}/runs/${encodeURIComponent(r.id)}`,
      }}
      className={[sum.stripe, sum.faded ? 'bg-gray-100 dark:bg-gray-800/50' : 'bg-white dark:bg-gray-800'].join(' ')}
      lead={going ? <MiniRing r={r} progress={progress} /> : undefined}
      right={
        waiting > 0 ? null : (
          <span className={sum.tone}>
            {going ? (PHASE[r.state] ?? r.state) : sum.text}
          </span>
        )
      }
      below={
        <>
          {/* Yours to settle from this run: the one look of "to settle" (rule 10). */}
          {waiting > 0 && (
            <span className={`mt-2 ${settleRowClass}`}>
              <SettleWords n={waiting} />
            </span>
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
        </>
      }
    />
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
      <circle cx="18" cy="18" r="14" fill="none" strokeWidth="4" strokeLinecap="round" style={{ stroke: PHASE_COLOR[r.state] }} strokeDasharray={L} strokeDashoffset={L * (1 - frac)} />
      {left !== null && (
        <text x="18" y="22" textAnchor="middle" fontSize="10" className="rotate-90 fill-gray-800 dark:fill-white" style={{ transformOrigin: '18px 18px' }}>
          {left}s
        </text>
      )}
    </svg>
  );
}
