import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { appApi } from '../api/app';
import { sim } from '../api/client';
import type { Site } from '../api/types';
import { BlockedBanner } from './Blocked';
import { useSite } from './SiteLayout';
import { appBase, toSettle } from './results';

export type SiteTab = 'map' | 'runs' | 'results';

/**
 * The top of a site's pages in the app: back to the sites, the site's name, and Map · Runs ·
 * Results. Results carries how many of your tails are to settle (`toSettle`).
 */
export function SiteHeader({
  user,
  site,
  tab,
  badge,
  refresh,
  banner = true,
}: {
  user: string;
  site: string;
  tab: SiteTab;
  badge?: ReactNode;
  refresh?: unknown;
  /** Off when the page says it in its own box instead (BlockedBox). */
  banner?: boolean;
}) {
  const api = useMemo(() => appApi(user), [user]);
  const [rec, setRec] = useState<Site | null>(null);
  const [waiting, setWaiting] = useState(0);
  const { blocked } = useSite();
  useEffect(() => {
    // Again when the server answers again.
    if (blocked) return;
    sim
      .site(site)
      .then(setRec)
      .catch(() => undefined);
  }, [site, blocked]);
  useEffect(() => {
    api
      .results(site, { user })
      .then((r) => setWaiting(toSettle(r.ends, user)))
      .catch(() => setWaiting(0));
  }, [api, site, refresh]);

  const base = appBase(user, site);
  const tabs: [SiteTab, string, string][] = [
    ['map', 'Map', base],
    ['runs', 'Runs', `${base}/runs`],
    ['results', 'Results', `${base}/results`],
  ];
  return (
    <div className="mb-3">
      <Link to={`/app/u/${encodeURIComponent(user)}/sites`} className="text-sm text-brand-600 hover:underline dark:text-brand-400">
        ‹ Sites
      </Link>
      <div className="flex items-center gap-2">
        <h1 className="truncate text-xl font-semibold text-gray-900 dark:text-white">{rec?.name ?? site}</h1>
        {badge}
      </div>
      <div className="font-mono text-xs text-gray-500 dark:text-gray-400">
        {site}
        {rec ? ` · ${rec.terminals.length} cable end${rec.terminals.length === 1 ? '' : 's'}` : ''}
      </div>
      <div className="mt-2.5 flex rounded-xl border border-gray-200 bg-gray-50 p-[3px] dark:border-gray-800 dark:bg-gray-900">
        {tabs.map(([k, label, to]) => (
          <Link
            key={k}
            to={to}
            className={[
              'flex-1 rounded-[9px] py-1.5 text-center text-sm',
              tab === k ? 'bg-white font-semibold text-gray-900 shadow-sm dark:bg-gray-800 dark:text-white' : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200',
            ].join(' ')}
          >
            {label}
            {k === 'results' && waiting > 0 && (
              <span className="ml-1.5 inline-flex items-center gap-1 text-xs font-semibold text-warning-600 dark:text-warning-400" title={`${waiting} of your tails to settle`}>
                <span className="h-1.5 w-1.5 rounded-full bg-warning-500" />
                {waiting}
              </span>
            )}
          </Link>
        ))}
      </div>
      {/* Signed out or no server: said on every site page, above what is still on screen. */}
      {banner && (
        <div className="mt-3 empty:hidden">
          <BlockedBanner user={user} />
        </div>
      )}
    </div>
  );
}
