import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { appErrorText, type RunView } from '../../api/app';
import { RunProgressView, stateTone } from '../../app/RunProgressView';
import { useDomain } from '../../app/useDomain';
import { UserBar } from '../../app/UserBar';
import { Badge, Card, ErrorBanner, Spinner } from '../../components/ui';
import { useSim } from '../../context/SimContext';

/**
 * One run: its progress while it goes (the run message), then what GET …/runs/{id} gives. The
 * result shown here is a plain list for now; the result page proper comes in S4.
 */
export default function RunPage() {
  const { user = '', site = '', runId = '' } = useParams();
  const d = useDomain(user, site);
  const { me } = useSim();
  const [view, setView] = useState<RunView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const live = d.run && d.run.run.id === runId ? d.run : null;
  const state = live?.run.state ?? view?.state;

  // Read it on opening and whenever the pushed state changes (done brings the result).
  useEffect(() => {
    d.api
      .run(site, runId)
      .then((r) => {
        setView(r);
        setError(null);
      })
      .catch((e) => setError(appErrorText(e)));
  }, [d.api, site, runId, live?.run.state]);

  const back = `/u/${encodeURIComponent(user)}/sites/${encodeURIComponent(site)}`;
  const portal = me ? `${me.portal_url}/runs/${runId}` : null;
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <UserBar user={user} site={site} onRenewed={d.reconnect} />
      <div className="flex flex-wrap items-center gap-3">
        <Link to={back} className="text-sm text-brand-600 hover:underline dark:text-brand-400">
          ← {site}
        </Link>
        <h1 className="text-xl font-semibold text-gray-900 dark:text-white">Run</h1>
        <span className="font-mono text-xs text-gray-500">{runId}</span>
        {state && <Badge tone={stateTone(state)}>{state}</Badge>}
        {portal && (
          <a href={portal} target="_blank" rel="noreferrer" className="ml-auto text-sm text-brand-600 hover:underline dark:text-brand-400">
            Open in the portal ↗
          </a>
        )}
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {!view && !error && <Spinner />}
      {(live || view) && (
        <Card header={<span className="font-medium">Progress</span>}>
          <RunProgressView run={live?.run ?? view!} progress={live?.progress ?? null} />
          {!live && view && !['done', 'failed', 'cancelled'].includes(view.state) && (
            <p className="mt-2 text-xs text-gray-500">Step by step progress is pushed only to the user who started the run.</p>
          )}
        </Card>
      )}
      {view?.result && (
        <Card header={<span className="font-medium">Result (what the server concluded)</span>}>
          <table className="text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500 dark:text-gray-400">
                <th className="pr-4 pb-1 font-medium">Cable end</th>
                <th className="pr-4 pb-1 font-medium">Outcome</th>
                <th className="pr-4 pb-1 font-medium">Matched</th>
                <th className="pr-4 pb-1 font-medium">Reason</th>
                <th className="pb-1 font-medium">Standing</th>
              </tr>
            </thead>
            <tbody>
              {view.result.ends
                .filter((e) => e.cable_end.side === 'tail')
                .map((e) => (
                  <tr key={e.cable_end.id}>
                    <td className="pr-4 pb-1">
                      <b>{e.cable_end.name}</b> <span className="text-xs text-gray-500">{e.cable_end.user?.name ?? ''}</span>
                    </td>
                    <td className="pr-4 pb-1">
                      <Badge tone={e.outcome === 'matched' ? 'success' : e.outcome === 'no_match' ? 'gray' : 'warning'}>{e.outcome}</Badge>
                    </td>
                    <td className="pr-4 pb-1">{e.matched_end?.name ?? '—'}</td>
                    <td className="pr-4 pb-1">{e.reason ?? ''}</td>
                    <td className="pb-1">{e.standing ?? ''}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
