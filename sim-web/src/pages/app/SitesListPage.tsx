import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { appApi } from '../../api/app';
import { errorText, sim } from '../../api/client';
import type { Site } from '../../api/types';
import { useAppUser } from '../../app/UserBar';
import { Card, ErrorBanner, Spinner } from '../../components/ui';

/** Where a site stands for this user: cable ends with a device, tails to settle, a run going. */
type Standing = { installed: number; total: number; toSettle: number; running: string | null };

/**
 * The app after signing in: choose the site you are working at. Each site says where it stands
 * (a run going, your tails to settle, how many cable ends have a device); those that need you first.
 */
export default function SitesListPage() {
  const { user = '' } = useParams();
  const { appUser } = useAppUser(user);
  const [sites, setSites] = useState<Site[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const api = useMemo(() => appApi(user), [user]);
  const [standing, setStanding] = useState<Record<string, Standing>>({});
  useEffect(() => {
    for (const site of sites ?? [])
      Promise.all([api.domain(site.external_id), api.runs(site.external_id, { user, limit: 5 })])
        .then(async ([d, runs]) => {
          // Your newest finished run: its tails that wait for you (a newer run outdates the older ones).
          const last = runs.find((r) => r.state === 'done');
          const view = last ? await api.run(site.external_id, last.id).catch(() => null) : null;
          const st: Standing = {
            installed: d.cable_ends.length,
            total: site.terminals.length,
            toSettle: (view?.result?.ends ?? []).filter((e) => e.cable_end.side === 'tail' && e.standing === 'waiting').length,
            running: d.active_run ? (d.active_run.user.id === user ? 'your run' : `${d.active_run.user.name ?? d.active_run.user.id}'s run`) : null,
          };
          setStanding((m) => ({ ...m, [site.external_id]: st }));
        })
        .catch(() => undefined);
  }, [api, sites, user]);
  // Those that need you first: a run going, then tails to settle; else as listed.
  const rank = (id: string) => (standing[id]?.running ? 0 : standing[id]?.toSettle ? 1 : 2);
  const shown = [...(sites ?? [])].sort((a, b) => rank(a.external_id) - rank(b.external_id));
  useEffect(() => {
    sim
      .sites(user)
      .then(setSites)
      .catch((e) => setError(errorText(e)));
  }, [user]);
  return (
    <div className="mx-auto max-w-md space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-gray-900 dark:text-white">Hello, {appUser?.name ?? user}</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400">Choose the site you are working at</p>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {sites === null && !error && <Spinner />}
      {sites?.length === 0 && (
        <Card>
          <p className="text-sm text-gray-500">
            You are not a member of any site. Add {user} to a site in the simulator (Sites → a site → Settings), then sign in again.
          </p>
        </Card>
      )}
      <div className="space-y-2">
        {shown.map((s) => {
          const st = standing[s.external_id];
          return (
            <Link
              key={s.external_id}
              to={`/app/u/${encodeURIComponent(user)}/sites/${encodeURIComponent(s.external_id)}`}
              className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3 hover:border-brand-400 dark:border-gray-800 dark:bg-gray-900"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className="truncate font-medium text-gray-900 dark:text-white">{s.name}</span>
                  <span className="font-mono text-xs text-gray-500">{s.external_id}</span>
                </div>
                {st && (
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
                    {st.running && (
                      <span className="inline-flex items-center gap-1 font-medium text-brand-600 dark:text-brand-300">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-brand-500" />
                        Running · {st.running}
                      </span>
                    )}
                    {st.toSettle > 0 && (
                      <span className="inline-flex items-center gap-1 font-medium text-warning-600 dark:text-warning-400">
                        <span className="h-1.5 w-1.5 rounded-full bg-warning-500" />
                        {st.toSettle} to settle
                      </span>
                    )}
                    <span>
                      {st.installed} / {st.total} cable end{st.total === 1 ? '' : 's'} installed
                    </span>
                  </div>
                )}
              </div>
              <span className="text-gray-400">›</span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
