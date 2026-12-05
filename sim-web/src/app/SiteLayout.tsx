import { Navigate, Outlet, useOutletContext, useParams } from 'react-router-dom';
import { appBase } from './results';
import { useDomain } from './useDomain';

export type Site = ReturnType<typeof useDomain>;

/**
 * A site in the app: one WebSocket for all its pages (map, install, runs, results, a tail), kept
 * open while you move between them, closed when you leave the site.
 */
export function SiteLayout() {
  const { user = '', site = '' } = useParams();
  const d = useDomain(user, site);
  return <Outlet context={d} />;
}

/** The site's live state and API, from its SiteLayout. */
export function useSite(): Site {
  return useOutletContext<Site>();
}

/**
 * An old or short address of a site's page, sent on: `run` to that run's page (its progress and
 * results are one page now), else to the map with `search` (e.g. Measure, which opens over the map).
 */
export function ToSite({ run, search = '' }: { run?: boolean; search?: string }) {
  const { user = '', site = '', runId = '' } = useParams();
  const base = appBase(user, site);
  return <Navigate to={run ? `${base}/runs/${encodeURIComponent(runId)}` : `${base}${search}`} replace />;
}
