import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { appApi, appErrorText, type RunSummary } from '../../api/app';
import { sim } from '../../api/client';
import type { VerdictKind, VerdictSummary } from '../../api/types';
import { appBase, when, who } from '../../app/results';
import { stateTone } from '../../app/RunProgressView';
import { UserBar } from '../../app/UserBar';
import { VERDICTS, VerdictCounts } from '../../app/Verdicts';
import { Badge, Button, Card, ErrorBanner, Spinner, Toggle } from '../../components/ui';

const PAGE = 50;

/** GET /domains/{id}/runs: the site's runs, newest first, optionally only this user's. */
export default function RunsPage() {
  const { user = '', site = '' } = useParams();
  const api = useMemo(() => appApi(user), [user]);
  const [mine, setMine] = useState(true);
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [verdicts, setVerdicts] = useState<Record<string, VerdictSummary>>({});
  const [starting, setStarting] = useState<string | null>(null);
  const nav = useNavigate();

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

  useEffect(() => {
    void load();
  }, [load]);

  // The simulator's verdicts (not part of the app): the newest runs simulated devices recorded.
  useEffect(() => {
    sim
      .verdicts(site)
      .then((list) => setVerdicts(Object.fromEntries(list.map((v) => [v.run_id, v]))))
      .catch(() => setVerdicts({}));
  }, [site]);

  const base = appBase(user, site);
  const totals: Partial<Record<VerdictKind, number>> = {};
  for (const v of Object.values(verdicts)) for (const k of VERDICTS) totals[k] = (totals[k] ?? 0) + (v.counts?.[k] ?? 0);
  const judged = Object.values(verdicts).filter((v) => v.counts).length;

  // Run again: a new run of the same tails, by this page's user (only their own tails can run).
  const again = async (r: RunSummary) => {
    setStarting(r.id);
    try {
      const run = await api.startRun(site, r.tail_device_ids);
      nav(`${base}/runs/${run.id}`);
    } catch (e) {
      setError(appErrorText(e));
      setStarting(null);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <UserBar user={user} site={site} onRenewed={() => void load()} />
      <div className="flex flex-wrap items-center gap-3">
        <Link to={base} className="text-sm text-brand-600 hover:underline dark:text-brand-400">
          ← {site}
        </Link>
        <h1 className="text-xl font-semibold text-gray-900 dark:text-white">Runs</h1>
        <span className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
          <Toggle on={mine} onChange={setMine} label="Only mine" />
          Only mine
        </span>
        <Link to={`${base}/results`} className="ml-auto text-sm text-brand-600 hover:underline dark:text-brand-400">
          Results overview
        </Link>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {judged > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-gray-600 dark:text-gray-300" title="Worked out by the simulator; not part of the app">
            Simulator verdicts, {judged} run{judged === 1 ? '' : 's'}:
          </span>
          <VerdictCounts counts={totals} />
        </div>
      )}
      {!runs && !error && <Spinner />}
      {runs && (
        <Card>
          {runs.length === 0 ? (
            <p className="text-sm text-gray-500">No runs yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-gray-500 dark:text-gray-400">
                  <th className="pr-4 pb-1 font-medium">Submitted</th>
                  <th className="pr-4 pb-1 font-medium">By</th>
                  <th className="pr-4 pb-1 font-medium">State</th>
                  <th className="pr-4 pb-1 font-medium">Tails</th>
                  <th className="pr-4 pb-1 font-medium" title="Worked out by the simulator; not part of the app">
                    Simulator verdict
                  </th>
                  <th className="pb-1 font-medium">Run</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id} className="border-t border-gray-100 dark:border-gray-800">
                    <td className="py-1 pr-4">{when(r.queued_at)}</td>
                    <td className="py-1 pr-4">{who(r.user)}</td>
                    <td className="py-1 pr-4">
                      <Badge tone={stateTone(r.state)}>{r.state}</Badge> {r.failure_reason && <span className="text-xs text-error-600">{r.failure_reason}</span>}
                    </td>
                    <td className="py-1 pr-4 font-mono text-xs">{r.tail_device_ids.join(', ')}</td>
                    <td className="py-1 pr-4">{verdicts[r.id]?.counts ? <VerdictCounts counts={verdicts[r.id].counts!} /> : ''}</td>
                    <td className="py-1">
                      <Link to={`${base}/runs/${r.id}`} className="font-mono text-xs text-brand-600 hover:underline dark:text-brand-400">
                        {r.id.slice(-8)} →
                      </Link>
                      {r.user.id === user && (
                        <button
                          type="button"
                          className="ml-3 cursor-pointer text-xs text-brand-600 hover:underline disabled:opacity-50 dark:text-brand-400"
                          disabled={starting !== null}
                          title="Start a new run with the same tails"
                          onClick={() => void again(r)}
                        >
                          {starting === r.id ? 'Starting…' : 'Run again'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {more && (
            <Button className="mt-3" size="sm" variant="secondary" loading={busy} onClick={() => void load(runs[runs.length - 1].queued_at)}>
              Older runs
            </Button>
          )}
        </Card>
      )}
    </div>
  );
}
