import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorText, sim } from '../../api/client';
import { misplacedText, type Site, type VerdictKind, type VerdictSummary } from '../../api/types';
import { appBase, runStateLabel, when } from '../../app/results';
import { TONE_TEXT, VERDICT, VerdictCounts } from '../../app/Verdicts';
import { failureName } from '../../app/explain';
import { Badge, Card, ErrorBanner, Spinner } from '../../components/ui';
import { useSim } from '../../context/SimContext';

/** The totals shown as cards, in the verdict table's words and colours. */
const CARDS: VerdictKind[] = ['wrong', 'missed', 'undecided', 'correct'];

/**
 * The site's runs with the simulator's verdicts (the app's run list has none): totals as the
 * portal's number cards, a run with a wrong answer in red. Open a run in the app as the user who
 * started it.
 */
export function SiteRuns({ site }: { site: Site }) {
  const { me } = useSim();
  const [list, setList] = useState<VerdictSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const load = () =>
      sim
        .verdicts(site.external_id)
        .then((l) => {
          setList(l);
          setError(null);
        })
        .catch((e) => setError(errorText(e)));
    void load();
    const t = window.setInterval(() => void load(), 10000);
    return () => window.clearInterval(t);
  }, [site.external_id]);

  const totals: Partial<Record<VerdictKind, number>> = {};
  for (const v of list ?? []) for (const [k, n] of Object.entries(v.counts ?? {})) totals[k as VerdictKind] = (totals[k as VerdictKind] ?? 0) + n;

  return (
    <div className="space-y-4">
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {CARDS.map((k) => (
          <div key={k} className="rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900">
            <div className="text-xs text-gray-500 dark:text-gray-400">{VERDICT[k].label}</div>
            <div className={['mt-1 text-2xl font-semibold', (totals[k] ?? 0) > 0 ? TONE_TEXT[VERDICT[k].tone] : 'text-gray-800 dark:text-white/90'].join(' ')}>{totals[k] ?? 0}</div>
          </div>
        ))}
      </div>
      <Card>
        {list === null ? (
          <Spinner />
        ) : list.length === 0 ? (
          <p className="text-sm text-gray-500">No runs with simulated devices on this site yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500 dark:text-gray-400">
                <th className="pr-4 pb-1 font-medium">Submitted</th>
                <th className="pr-4 pb-1 font-medium">By</th>
                <th className="pr-4 pb-1 font-medium">State</th>
                <th className="pr-4 pb-1 font-medium">Tails</th>
                <th className="pr-4 pb-1 font-medium">Verdict</th>
                <th className="pb-1" />
              </tr>
            </thead>
            <tbody>
              {list.map((v) => (
                <tr
                  key={v.run_id}
                  className={['border-t border-gray-100 align-top dark:border-gray-800', (v.counts?.wrong ?? 0) > 0 ? 'bg-error-50 dark:bg-error-500/15' : ''].join(' ')}
                >
                  <td className="py-2 pr-4 whitespace-nowrap">{when(v.queued_at)}</td>
                  <td className="py-2 pr-4">{v.user.name ?? v.user.id}</td>
                  <td className="py-2 pr-4">
                    <Badge tone={v.state === 'done' ? 'success' : v.state === 'failed' ? 'error' : 'gray'}>{runStateLabel(v.state)}</Badge>
                    {v.failure_reason && (
                      // Why, in words (as the app and the portal say it); the code on hover.
                      <span className="ml-1.5 text-xs text-error-600 dark:text-error-400" title={v.failure_reason}>
                        {failureName(v.failure_reason)}
                      </span>
                    )}
                  </td>
                  <td className="py-2 pr-4 font-mono text-xs">{v.tail_device_ids.length}</td>
                  <td className="py-2 pr-4">
                    {v.counts ? <VerdictCounts counts={v.counts} /> : <span className="text-xs text-gray-500" title={v.unjudged}>{v.error ?? 'Not judged'}</span>}
                    {(v.installed_wrong?.length ?? 0) > 0 && (
                      // The verdict follows the real clamp; this says the install itself is wrong.
                      <span
                        className="ml-1.5 rounded-full bg-warning-50 px-2 py-0.5 text-xs font-medium text-warning-700 dark:bg-warning-500/15 dark:text-warning-300"
                        title={v.installed_wrong!.map(misplacedText).join('\n')}
                      >
                        {v.installed_wrong!.length} installed wrong
                      </span>
                    )}
                  </td>
                  <td className="py-2 text-xs whitespace-nowrap">
                    <Link className="text-brand-600 hover:underline dark:text-brand-400" to={`${appBase(v.user.id, site.external_id)}/runs/${encodeURIComponent(v.run_id)}`}>
                      Open as {v.user.name ?? v.user.id} →
                    </Link>
                    {me && (
                      <a className="ml-3 text-brand-600 hover:underline dark:text-brand-400" href={`${me.portal_url}/runs/${v.run_id}`} target="_blank" rel="noreferrer">
                        Portal ↗
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
