import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { DeviceProgress, RunSummary, RunView } from '../../api/app';
import { appErrorNode } from '../../app/ErrorText';
import { deviceWords, Explain } from '../../app/ExplainBox';
import { explainFailure, runProblem } from '../../app/explain';
import { appBase, who } from '../../app/results';
import { SiteHeader } from '../../app/SiteHeader';
import { useSite } from '../../app/SiteLayout';
import { useNow, useTokenRenewed } from '../../app/UserBar';
import { Button, ErrorBanner } from '../../components/ui';
import { CardColumns, DeviceCard, markResultsSeen, type CardLook } from '../../app/DeviceCard';
import { endNames, ordinal } from './StartSheet';

const STEPS: { state: RunSummary['state']; label: string }[] = [
  { state: 'preparing', label: 'Prepare' },
  { state: 'capturing', label: 'Record' },
  { state: 'uploading', label: 'Upload' },
  { state: 'matching', label: 'Match' },
];
const ORDER: RunSummary['state'][] = ['queued', 'preparing', 'capturing', 'uploading', 'matching', 'done'];

/** A run that has ended: nothing more comes for it. */
const ENDED = ['done', 'failed', 'cancelled'];

/** A device's card while the run goes: a problem first, then the ones still going, then the uploaded. */
function cardOf(p: DeviceProgress, state?: RunSummary['state']): { look: CardLook; text: string; rank: number } {
  if (p.problem || [p.prepare, p.capture, p.upload].includes('failed')) return { look: 'error', text: p.problem ? runProblem(p.problem) : 'failed', rank: 0 };
  if (p.upload === 'done') return { look: 'done', text: 'uploaded ✓', rank: 2 };
  if (p.upload === 'uploading' || p.upload === 'retrying') return { look: 'run', text: `${p.upload === 'retrying' ? 'uploading again' : 'uploading'} ${p.upload_pct}%`, rank: 1 };
  if (p.capture === 'recording') return { look: 'run', text: 'recording', rank: 1 };
  if (p.capture === 'done') return { look: 'run', text: 'recorded, to upload', rank: 1 };
  // Prepared: recording once the run records (its own start comes a moment later).
  if (p.prepare === 'ok') return { look: state === 'capturing' ? 'run' : 'plain', text: state === 'capturing' ? 'recording' : 'ready', rank: 1 };
  return { look: 'plain', text: p.prepare === 'retrying' ? 'preparing, again' : 'preparing', rank: 1 };
}

/**
 * Measuring (C): the four steps (prepare → record → upload → match, the recording's seconds this
 * run's own), then a named card per recorded device (every head too) with its own state: problems
 * first, then the ones still going, the uploaded ones folded into one line on a long run. Queued
 * behind another user's run: only that it goes and this run's place (another user's run steps are
 * not sent to this app). Done: on to this run's results at once. The socket says when it ends; the
 * run is also read again every 2 s while it uploads or matches, and when the window comes back, in
 * case that message was missed (a reconnect while matching).
 */
export default function RunProgress() {
  const { user = '', site = '', runId = '' } = useParams();
  const navigate = useNavigate();
  const d = useSite();
  const base = appBase(user, site);
  const [view, setView] = useState<RunView | null>(null);
  const [error, setError] = useState<ReactNode>(null);
  const [busy, setBusy] = useState(false);
  const live = d.run && d.run.run.id === runId ? d.run : null;
  // A read that saw it end wins over a socket that has not said so.
  const run: RunSummary | null = view && ENDED.includes(view.state) ? view : (live?.run ?? view);
  const progress = live?.progress ?? null;
  const now = useNow(250);

  // Read once (opened from a link, or the socket has not sent it yet); the socket keeps it current.
  const { api, setRun } = d;
  const load = useCallback(() => {
    api
      .run(site, runId)
      .then((r) => {
        setView(r);
        // Ended: the site's other pages (the map's bar) learn it too.
        if (ENDED.includes(r.state)) setRun((cur) => (cur && cur.run.id === r.id && cur.run.state !== r.state ? { run: r, progress: cur.progress } : cur));
      })
      .catch((e) => setError(appErrorNode(e)));
  }, [api, setRun, site, runId]);
  useEffect(load, [load]);
  useTokenRenewed(load);
  const waiting = !!run && ['uploading', 'matching'].includes(run.state);
  useEffect(() => {
    if (!waiting) return;
    const t = window.setInterval(load, 2000);
    return () => window.clearInterval(t);
  }, [waiting, load]);
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === 'visible') load();
    };
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => {
      window.removeEventListener('focus', back);
      document.removeEventListener('visibilitychange', back);
    };
  }, [load]);
  useEffect(() => {
    if (run?.state !== 'done') return;
    markResultsSeen(runId);
    navigate(`${base}/runs/${encodeURIComponent(runId)}/results`, { replace: true });
  }, [run?.state, base, runId, navigate]);

  const at = run ? ORDER.indexOf(run.state) : -1;
  const devs = progress?.devices ?? [];
  const cards = devs.map((x) => ({ x, c: cardOf(x, run?.state) })).sort((a, b) => a.c.rank - b.c.rank || endNames(d.state, a.x.device_id).localeCompare(endNames(d.state, b.x.device_id), undefined, { numeric: true }));
  const heads = cards.filter((k) => k.x.side === 'head');
  const tails = cards.filter((k) => k.x.side === 'tail');
  // A long run: the first cards still going show, the uploaded ones fold into a line.
  const long = devs.length > 12;
  const card = ({ x, c }: (typeof cards)[number]) => (
    <DeviceCard key={x.device_id} id={x.device_id} side={x.side} names={endNames(d.state, x.device_id)} dev={d.state?.devices.find((v) => v.device_id === x.device_id)} look={c.look} tag={{ text: c.text }} />
  );
  const uploaded = devs.filter((x) => x.upload === 'done').length;
  const recording = devs.filter((x) => x.upload !== 'done' && (x.capture === 'recording' || x.capture === 'done' || x.upload === 'uploading')).length;
  const seconds = Math.round((progress?.capture?.duration_ms ?? run?.duration_ms ?? 0) / 1000);
  const cap = progress?.capture;
  const left = cap && run?.state === 'capturing' ? Math.max(0, Math.ceil((Date.parse(cap.started_at) + cap.duration_ms - now) / 1000)) : null;
  const tailEnds = (d.state?.cable_ends ?? []).filter((c) => run?.tail_device_ids.includes(c.device_id)).length;
  const active = d.state?.active_run;
  const behind = run?.state === 'queued' && active && active.run_id !== runId ? active : null;
  const place = progress?.position ?? run?.queue_position ?? null;

  const cancel = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await d.api.cancelQueued(site, runId);
      setView(r);
      navigate(base, { replace: true });
    } catch (e) {
      setError(appErrorNode(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl pb-40">
      <SiteHeader user={user} site={site} title={run?.state === 'failed' ? 'Run failed' : run?.state === 'cancelled' ? 'Run cancelled' : 'Measuring'} back={{ to: base, label: 'Map' }} history={false} />
      {error && (
        <div className="mb-3">
          <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>
        </div>
      )}
      {run && run.state === 'failed' ? (
        <div className="rounded-xl border border-error-300 bg-error-50 p-3 dark:border-error-500/50 dark:bg-error-500/10">
          <Explain x={explainFailure(run.failure_reason, run.failure_detail as Record<string, unknown> | null, deviceWords(d.state))} code={run.failure_reason} detail={run.failure_detail} />
        </div>
      ) : run && run.state === 'cancelled' ? (
        <p className="text-sm text-gray-600 dark:text-gray-300">This run was cancelled.</p>
      ) : behind ? (
        // Another user's run goes first: its steps are not this app's to see.
        <div className="rounded-xl border border-warning-400 bg-warning-50 p-4 text-center dark:border-warning-500/50 dark:bg-warning-500/10">
          <b className="text-base text-gray-900 dark:text-white">
            {behind.user.id === user ? 'Your other run' : `${who(behind.user)}'s run`} is going · you are {ordinal((place ?? 1) + 1)}
          </b>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">Yours starts when it ends. You do not need to stay on this page.</p>
        </div>
      ) : (
        <>
          {/* The four steps: done ones ticked, the one going now ringed. */}
          <div className="mb-3 flex items-start">
            {STEPS.map((s, i) => {
              const k = ORDER.indexOf(s.state);
              const done = at > k;
              const going = at === k;
              return (
                <div key={s.state} className="relative flex flex-1 flex-col items-center">
                  {i > 0 && <span className={['absolute top-3.5 right-1/2 h-[3px] w-full', at >= k ? 'bg-success-500' : 'bg-gray-200 dark:bg-gray-700'].join(' ')} />}
                  <span
                    className={[
                      'relative z-10 flex h-7 w-7 items-center justify-center rounded-full border-2 text-xs font-bold',
                      done ? 'border-success-500 bg-success-500 text-white' : going ? 'border-brand-500 bg-white text-brand-600 ring-4 ring-brand-100 dark:bg-gray-900 dark:ring-brand-500/20' : 'border-gray-300 bg-white text-gray-400 dark:border-gray-600 dark:bg-gray-900',
                    ].join(' ')}
                  >
                    {done ? '✓' : i + 1}
                    {/* The step going now turns, so a long one (matching) does not look stuck. */}
                    {going && <span className="absolute -inset-[5px] animate-spin rounded-full border-[3px] border-transparent border-t-brand-500 border-r-brand-500" />}
                  </span>
                  <span className={['mt-1 text-xs', going ? 'font-semibold text-brand-600 dark:text-brand-400' : done ? 'text-gray-700 dark:text-gray-200' : 'text-gray-400'].join(' ')}>
                    {s.state === 'capturing' && seconds ? `${s.label} ${seconds} s` : s.label}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="mb-3 text-center">
            <b className="text-lg text-gray-900 dark:text-white">
              {run?.state === 'queued' ? 'Queued' : `Measuring ${tailEnds} tail${tailEnds === 1 ? '' : 's'}`}
            </b>
            <div className="text-sm text-gray-500 tabular-nums dark:text-gray-400">
              {left !== null ? `${left} s left to record` : run?.state === 'uploading' && devs.length ? `${uploaded} of ${devs.length} uploaded` : run?.state === 'matching' ? (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-brand-200 border-t-brand-600 dark:border-brand-500/30 dark:border-t-brand-400" />
                  Matching the recordings…
                </span>
              ) : ' '}
            </div>
          </div>
          <div className="rounded-xl border border-gray-200 bg-white p-3 dark:border-gray-800 dark:bg-gray-900">
            <div className="mb-2 flex flex-wrap items-baseline gap-x-2">
              <b className="text-sm text-gray-900 dark:text-white">Record and upload</b>
              <span className="text-xs text-gray-500 tabular-nums dark:text-gray-400">
                {uploaded} of {devs.length} uploaded{recording ? ` · ${recording} recording or uploading` : ''}
              </span>
            </div>
            {devs.length === 0 ? (
              <p className="text-xs text-gray-500 dark:text-gray-400">Waiting for the devices…</p>
            ) : (
              <CardColumns
                keep={[heads.filter((k) => k.c.rank === 0).length, tails.filter((k) => k.c.rank === 0).length]}
                first={long ? 4 : 1000}
                totals={[heads.length, tails.length]}
                empty="all uploaded"
                heads={(long ? heads.filter((k) => k.c.rank < 2) : heads).map(card)}
                tails={(long ? tails.filter((k) => k.c.rank < 2) : tails).map(card)}
                more={
                  long && uploaded > 0 ? (
                    <div className="mt-2 rounded-lg border border-success-400 bg-success-50 px-3 py-1.5 text-sm font-semibold text-success-700 dark:border-success-500/40 dark:bg-success-500/10 dark:text-success-400">
                      {uploaded} uploaded ✓
                    </div>
                  ) : null
                }
              />
            )}
          </div>
          <p className="mt-3 text-sm text-gray-600 dark:text-gray-300">
            {/* The CTs matter only until the recording ends (prepare, record). */}
            {at >= ORDER.indexOf('uploading')
              ? 'The recordings are in: moving a CT no longer changes this run. The results open here when it is done.'
              : 'Don\u2019t move or unclamp the CTs while it records. Load changes are fine: they help tell cables apart. The results open here when it is done.'}
          </p>
        </>
      )}
      <div className="app-bar fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white px-4 py-3 dark:border-gray-800 dark:bg-gray-900">
        <div className="mx-auto flex max-w-xl gap-2">
          {run?.state === 'queued' ? (
            // Only a run still in the queue can be called off.
            <Button variant="secondary" className="w-full py-3 text-base" loading={busy} onClick={() => void cancel()}>
              Cancel this run
            </Button>
          ) : run && ['failed', 'cancelled'].includes(run.state) ? (
            <>
              <Link to={base} className="flex flex-1 items-center justify-center rounded-xl border-[1.5px] border-brand-500 py-3 font-semibold text-brand-600 dark:text-brand-400">
                See the map
              </Link>
              <Link to={`${base}/measure`} className="flex flex-1 items-center justify-center rounded-xl bg-brand-600 py-3 font-semibold text-white hover:bg-brand-700">
                ▶ Measure again
              </Link>
            </>
          ) : (
            <Link to={base} className="flex w-full items-center justify-center rounded-xl border-[1.5px] border-gray-300 py-3 font-semibold text-gray-700 dark:border-gray-600 dark:text-gray-200">
              Wait on the map (the results open when done)
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
