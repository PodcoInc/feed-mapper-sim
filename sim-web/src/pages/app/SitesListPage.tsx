import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AppError, appApi, appErrorText, type DeviceListItem, type ResultRow } from '../../api/app';
import { errorText, sim } from '../../api/client';
import type { Site } from '../../api/types';
import { endKey, notInstalled } from '../../app/installed';
import { toSettle, who } from '../../app/results';
import { tailKey, type TailKey } from '../../app/tailKey';
import { StatusSummary } from '../../app/StatusSummary';
import { useAppUser } from '../../app/UserBar';
import { useSimHint } from '../../app/simHints';
import { Card, ErrorBanner, Spinner } from '../../components/ui';

/** What the home shows of a site once its results are read (kept in sessionStorage, shown first next time). */
type Standing = {
  /** Every tail as the site's map counts it (tailKey), in the results' order. */
  tails: TailKey[];
  /** Cable ends on mapper-server as endKey (side:external_id): a terminal not among them is not installed yet. */
  installed: string[];
  toSettle: number;
  myUntested: number;
  running: string | null;
  queued: number;
};

/** At most this many sites are read at once. */
const IN_FLIGHT = 4;
// app-home2: the Standing before `installed` (counts only) is not read.
const cacheKey = (user: string, site: string) => `app-home3:${user}:${site}`;
const cached = (user: string, site: string): Standing | null => {
  try {
    const s = sessionStorage.getItem(cacheKey(user, site));
    return s ? (JSON.parse(s) as Standing) : null;
  } catch {
    return null;
  }
};

/**
 * The app's home: every site, each with where it stands. A bar with one segment per tail in its
 * status's colour (not installed: dashed), the counts in labelled chips, devices online, a run going
 * or queued, and the next step. Drawn first from the sites and one read of the devices; then each
 * site with a device reads its results and state (a few at a time), the last answer shown meanwhile.
 */
export default function SitesListPage() {
  const { user = '' } = useParams();
  const { appUser } = useAppUser(user);
  const [sites, setSites] = useState<Site[] | null>(null);
  const [devices, setDevices] = useState<DeviceListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The devices could not be read: nothing is said about what is installed until they are.
  const [devError, setDevError] = useState<unknown>(null);
  const api = useMemo(() => appApi(user), [user]);
  const [standing, setStanding] = useState<Record<string, Standing>>({});

  useEffect(() => {
    sim
      .sites(user)
      .then((list) => {
        setSites(list);
        // The last answers first, while they are read again.
        const old: Record<string, Standing> = {};
        for (const s of list) {
          const c = cached(user, s.external_id);
          if (c) old[s.external_id] = c;
        }
        setStanding(old);
      })
      .catch((e) => setError(errorText(e)));
    api
      .devices()
      .then((list) => {
        setDevError(null);
        setDevices(list);
      })
      .catch((e) => {
        setDevices(null);
        setDevError(e);
      });
  }, [api, user]);

  const devicesOf = (site: string) => (devices ?? []).filter((d) => d.domain === site);

  useEffect(() => {
    if (!sites || !devices) return;
    let stop = false;
    const todo = sites.filter((s) => devices.some((d) => d.domain === s.external_id)).map((s) => s.external_id);
    const one = async (site: string) => {
      try {
        const [d, results] = await Promise.all([api.domain(site), api.results(site)]);
        const tails = results.ends.filter((r: ResultRow) => r.cable_end.side === 'tail');
        const dev = new Set(d.cable_ends.filter((c) => c.side === 'tail').map((c) => c.external_id));
        const kept = new Set((d.cable_ends_without_device ?? []).filter((c) => c.side === 'tail').map((c) => c.external_id));
        const st: Standing = {
          // Each tail as the site's map counts it (tailKey): a kept end (no device now) by its result.
          tails: tails.map((r) => tailKey(r, { device: dev.has(r.cable_end.external_id), kept: kept.has(r.cable_end.external_id) })),
          // A cable end with no device now but its result kept counts as installed, as on the site's map.
          installed: [...d.cable_ends, ...(d.cable_ends_without_device ?? [])].map(endKey),
          toSettle: toSettle(results.ends, user),
          myUntested: tails.filter((r) => r.cable_end.user?.id === user && r.status === 'untested').length,
          running: d.active_run ? (d.active_run.user.id === user ? 'your run' : `${who(d.active_run.user)}'s run`) : null,
          queued: d.queue.length,
        };
        try {
          sessionStorage.setItem(cacheKey(user, site), JSON.stringify(st));
        } catch {
          // Full or off: only the cache is lost.
        }
        if (!stop) setStanding((m) => ({ ...m, [site]: st }));
      } catch {
        // Left as last shown.
      }
    };
    // A few at a time: each worker takes the next site.
    const worker = async () => {
      while (!stop && todo.length) await one(todo.shift()!);
    };
    void Promise.all(Array.from({ length: Math.min(IN_FLIGHT, todo.length) }, worker));
    return () => {
      stop = true;
    };
  }, [api, sites, devices, user]);

  // Those that need you first: a run going, then tails to settle; else as listed.
  const rank = (id: string) => (standing[id]?.running ? 0 : standing[id]?.toSettle ? 1 : 2);
  const shown = [...(sites ?? [])].sort((a, b) => rank(a.external_id) - rank(b.external_id));

  useSimHint('no-sites', sites?.length === 0 ? { text: 'No sites yet: make one in the simulator.', links: [{ label: 'Simulator → Sites ↗', href: '/sites' }] } : null);
  return (
    <div className="mx-auto max-w-md space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-gray-900 dark:text-white">Hello, {appUser?.name ?? user}</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400">Every site: where its tails stand, and what to do next</p>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {devError != null && (
        <ErrorBanner>
          {devError instanceof AppError && devError.status === 401 ? (
            <>
              Signed out: sign in again.{' '}
              <Link to="/app" className="font-semibold underline">
                Sign in ›
              </Link>
            </>
          ) : (
            appErrorText(devError)
          )}
        </ErrorBanner>
      )}
      {sites === null && !error && <Spinner />}
      {sites?.length === 0 && (
        <Card>
          <p className="text-sm text-gray-500">No sites yet.</p>
        </Card>
      )}
      <div className="space-y-2.5">
        {shown.map((s) => (
          <SiteRow key={s.external_id} user={user} site={s} st={standing[s.external_id]} devs={devices ? devicesOf(s.external_id) : null} />
        ))}
      </div>
    </div>
  );
}

function SiteRow({ user, site, st, devs }: { user: string; site: Site; st: Standing | undefined; devs: DeviceListItem[] | null }) {
  const tailTerminals = site.terminals.filter((t) => t.side === 'tail').length;
  // Known only from the site's own cable ends, or when it has no device at all (then none is
  // installed); while they are unknown (devices not read, or not read yet) nothing is drawn as not installed.
  const installed = st ? new Set(st.installed) : devs?.length === 0 ? new Set<string>() : null;
  const endsOut = installed ? notInstalled(site.terminals, installed) : null;
  const tailsOut = installed ? notInstalled(site.terminals.filter((t) => t.side === 'tail'), installed) : 0;
  const online = devs?.filter((d) => d.online).length ?? 0;
  // As the site's map: a kept end not tested counts as not installed (tailKey), with the terminals with no cable end.
  const counts = new Map<string, number>();
  for (const t of st?.tails ?? []) counts.set(t === 'uninstalled' ? 'not_installed' : t, (counts.get(t === 'uninstalled' ? 'not_installed' : t) ?? 0) + 1);
  const total = (st?.tails.length ?? 0) + tailsOut;
  const next = !devs
    ? null
    : devs.length === 0
      ? 'Install the devices'
      : !st
        ? null
        : st.toSettle > 0
          ? `Settle ${st.toSettle} tail${st.toSettle === 1 ? '' : 's'}`
          : st.myUntested > 0
            ? `Run mapping (${st.myUntested} of your tails not tested)`
            : endsOut
              ? `Install ${endsOut} cable end${endsOut === 1 ? '' : 's'}, then run mapping`
              : NOTHING;
  // Drawn only when what is installed is known (devices read, and the site's standing or no device):
  // never a site drawn as not installed, or its Next, from a guess.
  const known = devs != null && installed != null;
  return (
    <Link
      to={`/app/u/${encodeURIComponent(user)}/sites/${encodeURIComponent(site.external_id)}`}
      className="block rounded-xl border border-gray-200 bg-white px-4 py-3 hover:border-brand-400 dark:border-gray-800 dark:bg-gray-900"
    >
      <div className="flex items-baseline gap-2">
        <span className="truncate font-semibold text-gray-900 dark:text-white">{site.name}</span>
        {site.name !== site.external_id && <span className="font-mono text-xs text-gray-500">{site.external_id}</span>}
        {st?.running && (
          <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-brand-600 dark:text-brand-300">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-brand-500" />
            Running · {st.running}
          </span>
        )}
      </div>
      {/* One line of facts; the progress is said once, below. */}
      <div className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
        {tailTerminals} tail{tailTerminals === 1 ? '' : 's'}
        {devs && (
          <>
            {' · '}
            <span className={['mr-1 mb-px inline-block h-1.5 w-1.5 rounded-full align-middle', online ? 'bg-success-500' : 'bg-gray-400'].join(' ')} />
            devices online {online} / {devs.length}
          </>
        )}
        {st && st.queued > 0 && ` · ${st.queued} run${st.queued === 1 ? '' : 's'} queued`}
      </div>
      {known && total > 0 && (
        <div className="mt-2.5">
          <StatusSummary counts={{ ...Object.fromEntries(counts), not_installed: (counts.get('not_installed') ?? 0) + tailsOut }} size="sm" />
        </div>
      )}
      {known && next && (
        // The card is the link; this row says where it leads.
        <div
          className={[
            'mt-2.5 flex items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] font-semibold',
            next === NOTHING
              ? 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300'
              : 'border border-brand-100 bg-brand-50 text-brand-700 dark:border-brand-500/35 dark:bg-brand-500/15 dark:text-brand-300',
          ].join(' ')}
        >
          <span>{next === NOTHING ? '✓' : '→'}</span>
          <span className="min-w-0 flex-1">{next}</span>
          {next !== NOTHING && <span className="text-lg leading-none">›</span>}
        </div>
      )}
    </Link>
  );
}

const NOTHING = 'Nothing to do for you';
