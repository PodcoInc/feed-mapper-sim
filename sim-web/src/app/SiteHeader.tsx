import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { appApi, type RunSummary } from '../api/app';
import { sim } from '../api/client';
import type { Site } from '../api/types';
import { BlockedBanner } from './Blocked';
import { allEnds } from './installed';
import { useSite } from './SiteLayout';
import { ago, appBase, when, who } from './results';

/** A time in a line: how long ago within a day, else its date and time without the year (12-04 00:58). */
export const shortWhen = (iso: string) => (Date.now() - Date.parse(iso) < 86_400_000 ? ago(iso) : when(iso).slice(5, 16));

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
  const ends = state?.cable_ends ?? [];
  const mine = ends.filter((c) => c.side === 'tail' && c.user?.id === user).length;
  // Every cable end once: the site's terminals and its cable ends, matched by side and id.
  const total = allEnds(rec?.terminals ?? [], ends);
  const summary = [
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
      <Link
        to={back?.to ?? `/app/u/${encodeURIComponent(user)}/sites`}
        className="text-sm font-semibold text-brand-600 hover:underline dark:text-brand-400"
      >
        ‹ {back?.label ?? 'Sites'}
      </Link>
      <div className="mt-0.5 flex items-center gap-2">
        <h1 className="min-w-0 truncate text-xl font-semibold text-gray-900 dark:text-white">{title ?? rec?.name ?? site}</h1>
        {badge}
        {history && (
          <Link to={`${base}/runs`} className="ml-auto shrink-0 text-sm font-semibold text-brand-600 hover:underline dark:text-brand-400">
            History ›
          </Link>
        )}
      </div>
      {!title && <div className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{summary}</div>}
      {/* Signed out or no server: said on every site page, above what is still on screen. */}
      {banner && (
        <div className="mt-3 empty:hidden">
          <BlockedBanner user={user} />
        </div>
      )}
    </div>
  );
}
