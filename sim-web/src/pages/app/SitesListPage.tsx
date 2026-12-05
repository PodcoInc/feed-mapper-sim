import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { appApi, type DeviceListItem, type ResultRow } from '../../api/app';
import { errorText, sim } from '../../api/client';
import type { Site } from '../../api/types';
import { toSettle, who } from '../../app/results';
import { STATUS, STATUS_ORDER, StatusChip, statusOfEnd, type Status } from '../../app/StatusChip';
import { useAppUser } from '../../app/UserBar';
import { Card, ErrorBanner, Spinner } from '../../components/ui';

/** What the home shows of a site once its results are read (kept in sessionStorage, shown first next time). */
type Standing = {
  /** Every tail's status, in the results' order. */
  tails: Status[];
  /** Cable ends on mapper-server (the sim's terminals less these are not installed yet). */
  ends: number;
  tailEnds: number;
  toSettle: number;
  myUntested: number;
  running: string | null;
  queued: number;
};

/** At most this many sites are read at once. */
const IN_FLIGHT = 4;
const cacheKey = (user: string, site: string) => `app-home:${user}:${site}`;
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
      .then(setDevices)
      .catch(() => setDevices([]));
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
        const st: Standing = {
          tails: tails.map((r) => statusOfEnd(r.status, r.how, r.reason)),
          ends: d.cable_ends.length,
          tailEnds: d.cable_ends.filter((c) => c.side === 'tail').length,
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

  return (
    <div className="mx-auto max-w-md space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-gray-900 dark:text-white">Hello, {appUser?.name ?? user}</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400">Every site: where its tails stand, and what to do next</p>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {sites === null && !error && <Spinner />}
      {sites?.length === 0 && (
        <Card>
          <p className="text-sm text-gray-500">No sites yet: create one in Simulator → Sites.</p>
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
  const notInstalled = st ? Math.max(0, site.terminals.length - st.ends) : null;
  const tailsOut = st ? Math.max(0, tailTerminals - st.tailEnds) : tailTerminals;
  const online = devs?.filter((d) => d.online).length ?? 0;
  const counts = new Map<Status, number>();
  for (const t of st?.tails ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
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
            : notInstalled
              ? `Install ${notInstalled} cable end${notInstalled === 1 ? '' : 's'}, then run mapping`
              : 'Nothing to do for you';
  return (
    <Link
      to={`/app/u/${encodeURIComponent(user)}/sites/${encodeURIComponent(site.external_id)}`}
      className="block rounded-xl border border-gray-200 bg-white px-4 py-3 hover:border-brand-400 dark:border-gray-800 dark:bg-gray-900"
    >
      <div className="flex items-baseline gap-2">
        <span className="truncate font-semibold text-gray-900 dark:text-white">{site.name}</span>
        {site.name !== site.external_id && <span className="font-mono text-xs text-gray-500">{site.external_id}</span>}
        {st?.running && (
          <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-xs font-medium text-brand-600 dark:text-brand-300">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-brand-500" />
            Running · {st.running}
          </span>
        )}
      </div>
      <div className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
        {tailTerminals} tail{tailTerminals === 1 ? '' : 's'}
        {/* As the map's summary says it: settled (matched, or confirmed not connected) of all tails. */}
        {total > 0 && (
          <>
            {' · '}mapped <b className="text-gray-800 dark:text-gray-100">{(counts.get('matched') ?? 0) + (counts.get('not_connected') ?? 0)}</b> / {total}
          </>
        )}
        {devs && ` · devices online ${online} / ${devs.length}`}
        {st && st.queued > 0 && ` · ${st.queued} run${st.queued === 1 ? '' : 's'} queued`}
      </div>
      {total > 0 && (
        // One segment per tail, in its status's colour; not installed ones dashed.
        <div className="mt-2 flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>
          {STATUS_ORDER.flatMap((k) => Array.from({ length: counts.get(k) ?? 0 }, (_, i) => <i key={`${k}${i}`} className="block flex-1" style={{ background: STATUS[k].color }} />))}
          {Array.from({ length: tailsOut }, (_, i) => (
            <i key={`out${i}`} className="block flex-1 rounded-sm border border-dashed border-gray-400 bg-white dark:bg-gray-900" />
          ))}
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-1">
        {STATUS_ORDER.filter((k) => counts.get(k)).map((k) => (
          <StatusChip key={k} status={k} detail={String(counts.get(k))} className="!px-2 text-[11px]" />
        ))}
        {tailsOut > 0 && (
          <span className="inline-flex items-center rounded-full border border-dashed border-gray-400 px-2 py-0.5 text-[11px] font-medium text-gray-700 dark:text-gray-300">
            Not installed · {tailsOut}
          </span>
        )}
      </div>
      {next && (
        <div className="mt-2 text-xs text-gray-700 dark:text-gray-200">
          Next: <b>{next}</b>
        </div>
      )}
    </Link>
  );
}
