import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { appApi, type RunSummary } from '../api/app';
import { sim } from '../api/client';
import type { Site } from '../api/types';
import { CopyButton } from '../components/ui/CopyButton';
import { BlockedBanner } from './Blocked';
import { DeviceIcon } from './DeviceIcon';
import { allEnds } from './installed';
import { useSite } from './SiteLayout';
import { appBase, who } from './results';
import { BackLink, shortWhen } from '../components/ui/rules';

/** The shared rule (components/ui/rules): within the hour "5 min ago", this year "12-07 12:08", before the date. */
export { shortWhen };

/** Kept for the pages that still pass it; the header has no tabs any more. */
export type SiteTab = 'map' | 'runs' | 'results';

/**
 * The top of a site's pages in the app, two patterns: the map (‹ Sites, the site's name, one line of
 * where it stands: its cable ends, your tails, the last run) and every other page (‹ Map, the page's
 * name); History › at the right on both, unless the page is History.
 */
export function SiteHeader({
  user,
  site,
  badge,
  refresh,
  banner = true,
  back,
  title,
  history = true,
  mine: mineGiven,
}: {
  user: string;
  site: string;
  tab?: SiteTab;
  badge?: ReactNode;
  refresh?: unknown;
  /** Off when the page says it in its own box instead (BlockedBox). */
  banner?: boolean;
  /** Where ‹ goes, and its word: the sites unless given. */
  back?: { to: string; label: string };
  /** A page's own title instead of the site's summary (e.g. "Measure"). */
  title?: string;
  /** The History › link (off on History itself). */
  history?: boolean;
  /** Your tails, when the page knows them by their results (no device on them too); else by the devices' cable ends. */
  mine?: number;
}) {
  const api = useMemo(() => appApi(user), [user]);
  const [rec, setRec] = useState<Site | null>(null);
  const [last, setLast] = useState<RunSummary | null | undefined>(undefined);
  const { blocked, state, run } = useSite();
  useEffect(() => {
    // Again when the server answers again.
    if (blocked) return;
    sim
      .site(site)
      .then(setRec)
      .catch(() => undefined);
  }, [site, blocked]);
  const runState = run?.run.state;
  useEffect(() => {
    if (title) return;
    api
      .runs(site, { limit: 1 })
      .then((r) => setLast(r[0] ?? null))
      .catch(() => setLast(undefined));
  }, [api, site, refresh, runState, title]);

  const base = appBase(user, site);
  const devs = state?.devices ?? [];
  const online = devs.filter((x) => x.online).length;
  const watched = devs.filter((x) => x.watched).length;
  const ends = state?.cable_ends ?? [];
  const mine = mineGiven ?? ends.filter((c) => c.side === 'tail' && c.user?.id === user).length;
  // Every cable end once: the site's terminals and its cable ends, matched by side and id.
  const total = allEnds(rec?.terminals ?? [], ends);
  const summary = [
    state ? `config v${state.config_version}` : null,
    `${total} cable end${total === 1 ? '' : 's'}`,
    `your tails ${mine}`,
    last ? `last run ${shortWhen(last.queued_at)} (${last.user.id === user ? 'you' : who(last.user)})` : last === null ? 'no run yet' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="mb-3">
      {/* Two patterns only. Back: always a small ‹ at the top left, saying where it goes. Then the
          page's name, large, and one link at the right (History ›); the map adds the site's line. */}
      <BackLink to={back?.to ?? `/app/u/${encodeURIComponent(user)}/sites`} label={back?.label ?? 'Sites'} />
      <div className="mt-0.5 flex items-center gap-2">
        <h1 className="min-w-0 truncate text-xl font-semibold text-gray-900 dark:text-white" title={title ?? rec?.name ?? site}>
          {title ?? rec?.name ?? site}
        </h1>
        {badge}
        {history && (
          <Link to={`${base}/runs`} className="ml-auto shrink-0 text-sm font-semibold text-brand-600 hover:underline dark:text-brand-400">
            History ›
          </Link>
        )}
      </div>
      {/* The id line, as on the portal's and the simulator's header: the site's id (copy), its config, its ends. */}
      {!title && (
        <div className="mt-0.5 text-xs leading-5 text-gray-500 dark:text-gray-400">
          <span className="font-mono">{site}</span>
          <CopyButton text={site} label="Copy the site's id" className="-my-1 !h-5 !w-5 align-middle" /> · {summary}
        </div>
      )}
      {/* The site's devices: how many are online (amber with some offline, red with none), how many
          watched; the whole line opens the Devices page. */}
      {!title && devs.length > 0 && (
        <Link
          to={`${base}/devices`}
          className="mt-1.5 flex h-9 items-center gap-2 rounded-lg border border-gray-200 bg-white px-2.5 text-[12.5px] text-gray-700 hover:border-brand-400 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200"
        >
          <DeviceIcon side="any" dot={online === devs.length ? 'online' : online === 0 ? 'offline' : 'low'} size="sm" />
          <span className="min-w-0 truncate">
            {online === devs.length ? `${devs.length} device${devs.length === 1 ? '' : 's'} online` : `${online} / ${devs.length} devices online`}
            {online < devs.length && (
              <b className={online === 0 ? 'text-error-600 dark:text-error-400' : 'text-warning-600 dark:text-warning-400'}>
                {' · '}
                {online === 0 ? 'all offline' : `${devs.length - online} offline`}
              </b>
            )}
            {watched > 0 && ` · ${watched} watched`}
          </span>
          <span className="ml-auto text-[15px] font-bold text-brand-600 dark:text-brand-400">›</span>
        </Link>
      )}
      {/* Signed out or no server: said on every site page, above what is still on screen. */}
      {banner && (
        <div className="mt-3 empty:hidden">
          <BlockedBanner user={user} />
        </div>
      )}
    </div>
  );
}
