import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { appErrorText, type EndResult, type ResultDetail, type RunView } from '../../api/app';
import { TailCard } from '../../app/TailCard';
import { VerdictCard } from '../../app/Verdicts';
import { appBase, who } from '../../app/results';
import { RunRing } from '../../app/RunRing';
import { useDomain } from '../../app/useDomain';
import { useTokenRenewed } from '../../app/UserBar';
import { Button, ErrorBanner, Spinner } from '../../components/ui';
import { useSim } from '../../context/SimContext';

/**
 * One run in the app (design §8). While it goes: a ring counting down the capture, the phases and
 * each device. When done, a card per tail to settle: a match drawn head ━ tail to confirm; heads
 * it cannot tell apart as buttons, to pick the one seen on site; no head, to confirm not
 * connected. Settled cards fade and go below. Only the run's owner can settle them.
 */
export default function RunPage() {
  const { user = '', site = '', runId = '' } = useParams();
  const navigate = useNavigate();
  const d = useDomain(user, site);
  const { me } = useSim();
  const [view, setView] = useState<RunView | null>(null);
  const [details, setDetails] = useState<Record<string, ResultDetail>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const live = d.run && d.run.run.id === runId ? d.run : null;
  const state = live?.run.state ?? view?.state;
  const base = appBase(user, site);

  const load = useCallback(async () => {
    try {
      const r = await d.api.run(site, runId);
      setView(r);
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
  useEffect(() => {
    void load();
  }, [load, live?.run.state]);

  const owner = view ? view.user.id === user : false;
  const tails = (view?.result?.ends ?? []).filter((e) => e.cable_end.side === 'tail');
  const open = tails.filter((e) => e.standing === 'waiting');
  const settled = tails.filter((e) => e.standing !== 'waiting');
  const matchedOpen = open.filter((e) => e.outcome === 'matched');
  const n = (o: EndResult['outcome']) => tails.filter((e) => e.outcome === o).length;

  /** Runs a settling action; a confirm that would clear someone's earlier result asks to replace it. */
  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(appErrorText(e));
      throw e;
    } finally {
      setBusy(null);
    }
  };
  const confirmAll = async () => {
    for (const e of matchedOpen) {
      try {
        await act('all', () => d.api.confirm(site, e.cable_end.id, { run_id: runId }));
      } catch {
        return;
      }
    }
  };
  const again = async () => {
    const mine = (d.state?.devices ?? []).filter((x) => x.side === 'tail' && x.user?.id === user).map((x) => x.device_id);
    try {
      await act('again', async () => {
        const r = await d.api.startRun(site, mine);
        d.setRun({ run: r, progress: null });
        navigate(`${base}/runs/${encodeURIComponent(r.id)}`);
      });
    } catch {
      // shown
    }
  };

  const going = state && !['done', 'failed', 'cancelled'].includes(state);
  useTokenRenewed(d.reconnect);
  return (
    <div className="mx-auto max-w-xl space-y-4 pb-40">
      <div className="flex items-center gap-3">
        <Link to={base} className="text-2xl leading-none text-brand-600 dark:text-brand-400" title="Back to the site">
          ‹
        </Link>
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-gray-900 dark:text-white">{going ? 'Mapping' : state === 'done' ? 'Results' : 'Run'}</h1>
          <div className="text-xs text-gray-500 dark:text-gray-400">
            run {runId.slice(-8)}
            {view ? ` · by ${who(view.user)}` : ''}
            {view?.finished_at ? ` · ${new Date(view.finished_at).toLocaleString()}` : ''}
          </div>
        </div>
        <span className="ml-auto flex gap-3 text-sm">
          <Link to={`${base}/runs`} className="text-brand-600 hover:underline dark:text-brand-400">
            All runs
          </Link>
          {me && (
            <a href={`${me.portal_url}/runs/${runId}`} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline dark:text-brand-400">
              Portal ↗
            </a>
          )}
        </span>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {!view && !error && <Spinner />}

      {going && (live || view) && (
        <>
          <RunRing run={live?.run ?? view!} progress={live?.progress ?? null} />
          {!live && <p className="text-center text-xs text-gray-500">Step by step progress goes only to the user who started the run.</p>}
          <p className="text-center text-xs text-gray-500">You can leave this page: the site shows when it is done.</p>
        </>
      )}

      {view?.state === 'failed' && (
        <div className="rounded-2xl border border-error-300 bg-error-50 p-4 text-sm dark:border-error-500/40 dark:bg-error-500/10">
          <b className="text-error-700 dark:text-error-400">The run failed: {view.failure_reason}</b>
          <pre className="mt-2 overflow-x-auto text-xs text-gray-600 dark:text-gray-300">{JSON.stringify(view.failure_detail, null, 2)}</pre>
        </div>
      )}

      {view?.result && (
        <>
          <div className="grid grid-cols-3 gap-2">
            <Count n={n('matched')} label="matched" tone="text-success-600 dark:text-success-400" />
            <Count n={n('inconclusive')} label="cannot tell" tone="text-warning-600 dark:text-warning-400" />
            <Count n={n('no_match')} label="no match" tone="" />
          </div>
          {!owner && <p className="text-center text-xs text-gray-500">Only {who(view.user)}, who ran it, can settle these.</p>}
          {open.length === 0 && tails.length > 0 && (
            <div className="rounded-xl bg-success-50 px-3 py-2 text-sm font-medium text-success-700 dark:bg-success-500/10 dark:text-success-400">
              ✓ All settled: the site shows the cables.
            </div>
          )}
          {[...open, ...settled].map((e) => (
            <TailCard
              key={e.cable_end.id}
              e={e}
              detail={details[e.cable_end.id]}
              owner={owner}
              site={site}
              runId={runId}
              cableEnds={d.state?.cable_ends ?? []}
              busy={busy}
              act={act}
              api={d.api}
              base={base}
            />
          ))}
          {tails.length === 0 && <p className="text-sm text-gray-500">This run has no tails.</p>}
        </>
      )}

      <VerdictCard domain={site} runId={runId} state={state} />

      {view && !going && owner && (
        <div className="fixed inset-x-0 bottom-10 z-20 border-t border-gray-200 bg-white/95 px-4 py-3 backdrop-blur dark:border-gray-800 dark:bg-gray-900/95">
          <div className="mx-auto flex max-w-xl gap-2">
            {matchedOpen.length > 0 ? (
              <Button className="flex-1 py-3 text-base" variant="primary" loading={busy === 'all'} onClick={() => void confirmAll()}>
                ✓ Confirm all matched ({matchedOpen.length})
              </Button>
            ) : (
              <Button className="flex-1 py-3 text-base" onClick={() => navigate(base)}>
                Back to the site
              </Button>
            )}
            <Button variant="secondary" className="py-3" loading={busy === 'again'} onClick={() => void again()} title="Run your tails again">
              Test again
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function Count({ n, label, tone }: { n: number; label: string; tone: string }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white py-2 text-center dark:border-gray-800 dark:bg-gray-900">
      <b className={`block text-2xl ${tone}`}>{n}</b>
      <span className="text-xs text-gray-500">{label}</span>
    </div>
  );
}
