import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useSite } from '../../app/SiteLayout';
import { Spinner } from '../../components/ui';
import RunProgress from './RunProgress';
import RunResultsPage from './RunResultsPage';

/**
 * One run at one address: its progress, then its results in the same place (no jump when it ends).
 * A failed or cancelled run stays on the progress side.
 */
export default function RunScreen() {
  const { site = '', runId = '' } = useParams();
  const d = useSite();
  // As first read (opened from a link or the history), and when the progress side saw it end.
  const [state, setState] = useState<string | null>(null);
  useEffect(() => {
    setState(null);
    d.api
      .run(site, runId)
      .then((r) => setState(r.state))
      .catch(() => setState('unknown'));
  }, [d.api, site, runId]);
  const live = d.run && d.run.run.id === runId ? d.run.run.state : null;
  const now = live === 'done' ? 'done' : (state ?? live);
  if (now === null) return <Spinner />;
  return now === 'done' ? <RunResultsPage key={`${runId}-done`} /> : <RunProgress key={runId} onDone={() => setState('done')} />;
}
