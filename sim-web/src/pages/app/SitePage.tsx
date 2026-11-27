import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { appErrorText, type CableEnd, type DeviceView, type Issue, type ResultRow } from '../../api/app';
import { errorText, sim } from '../../api/client';
import type { Site } from '../../api/types';
import { appBase } from '../../app/results';
import { type Conn, useDomain } from '../../app/useDomain';
import { UserBar } from '../../app/UserBar';
import { Badge, Button, ErrorBanner } from '../../components/ui';

/**
 * A site in the app, as one app user (steps 2, 6 and 8): the site is a picture, heads on the left
 * and tails on the right, each with its device and current; lines for what runs found. A cable end
 * without a device is a dashed +: tap it to install one; tap an installed one to check or change
 * it. Run mapping at the bottom runs every tail of this user.
 */
export default function SitePage() {
  const { user = '', site = '' } = useParams();
  const navigate = useNavigate();
  const d = useDomain(user, site);
  const [siteRec, setSiteRec] = useState<Site | null>(null);
  const [results, setResults] = useState<ResultRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const base = appBase(user, site);

  useEffect(() => {
    sim.site(site).then(setSiteRec).catch((e) => setError(errorText(e)));
  }, [site]);
  const state = d.state;
  const ownRun = d.run && d.run.run.domain === site && d.run.run.user.id === user ? d.run : null;
  const runState = ownRun?.run.state;
  const runGoing = !!runState && !['done', 'failed', 'cancelled'].includes(runState);
  // The results: on opening, and when this user's run ends.
  const loadResults = useCallback(() => {
    d.api
      .results(site)
      .then((r) => setResults(r.ends))
      .catch(() => setResults([]));
  }, [d.api, site]);
  useEffect(() => {
    if (state && !runGoing) loadResults();
  }, [state === null, runGoing, loadResults]); // eslint-disable-line react-hooks/exhaustive-deps

  const mine = useMemo(() => (state?.devices ?? []).filter((x) => x.side === 'tail' && x.user?.id === user), [state, user]);
  const ends = useMemo(() => board(siteRec, state?.cable_ends ?? []), [siteRec, state]);
  const missing = ends.filter((e) => !e.end).length;

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await d.api.startRun(site, mine.map((x) => x.device_id));
      d.setRun({ run: r, progress: null });
      navigate(`${base}/runs/${encodeURIComponent(r.id)}`);
    } catch (e) {
      setError(appErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl pb-40">
      <UserBar user={user} onRenewed={d.reconnect} />
      <div className="mb-3 flex items-end gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold text-gray-900 dark:text-white">{state?.domain.name ?? siteRec?.name ?? site}</h1>
          <div className="text-xs text-gray-500 dark:text-gray-400">
            {site} · {ends.length} cable end{ends.length === 1 ? '' : 's'}
          </div>
        </div>
        <ConnBadge conn={d.conn} />
        <span className="ml-auto flex gap-3 text-sm">
          <Link to={`${base}/runs`} className="text-brand-600 hover:underline dark:text-brand-400">
            Runs
          </Link>
          <Link to={`${base}/results`} className="text-brand-600 hover:underline dark:text-brand-400">
            Results
          </Link>
        </span>
      </div>

      {error && (
        <div className="mb-3">
          <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>
        </div>
      )}
      <ConnProblem conn={d.conn} onReconnect={d.reconnect} />

      {ownRun && runState !== 'cancelled' && (
        <Link
          to={`${base}/runs/${encodeURIComponent(ownRun.run.id)}`}
          className="mb-3 flex items-center gap-2 rounded-xl border border-brand-300 bg-brand-50 px-4 py-2.5 text-sm hover:bg-brand-100 dark:border-brand-500/40 dark:bg-brand-500/10 dark:hover:bg-brand-500/20"
        >
          <b>Your run</b>
          <Badge tone={runState === 'done' ? 'success' : runState === 'failed' ? 'error' : 'brand'}>{runState}</Badge>
          <span className="ml-auto text-brand-600 dark:text-brand-400">{runState === 'done' ? 'Results →' : 'Open →'}</span>
        </Link>
      )}

      {siteRec === null ? null : ends.length === 0 ? (
        <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500 dark:border-gray-700">
          This site has no cable ends yet: lay them out in the simulator&apos;s workspace.
        </p>
      ) : (
        <SiteBoard
          ends={ends}
          devices={state?.devices ?? []}
          warnings={state?.warnings ?? []}
          results={results}
          user={user}
          onOpen={(e) =>
            navigate(e.end ? `${base}/install?mac=${encodeURIComponent(e.end.device_id)}` : `${base}/install?end=${encodeURIComponent(e.id)}`)
          }
        />
      )}
      <GeneralWarnings warnings={state?.warnings ?? []} />

      <div className="fixed inset-x-0 bottom-10 z-20 border-t border-gray-200 bg-white/95 px-4 py-3 backdrop-blur dark:border-gray-800 dark:bg-gray-900/95">
        <div className="mx-auto max-w-xl">
          <Button className="w-full py-3 text-base" disabled={!state || mine.length === 0 || runGoing} loading={busy} onClick={() => void run()}>
            ▶ Run mapping{mine.length ? ` · ${mine.length} tail${mine.length === 1 ? '' : 's'}` : ''}
          </Button>
          <div className="mt-1.5 text-center text-xs text-gray-500 dark:text-gray-400">
            {runGoing
              ? 'Your run is going: open it above.'
              : mine.length === 0
                ? 'Install a tail first: tap a dashed + on the right.'
                : missing
                  ? `${missing} cable end${missing === 1 ? '' : 's'} without a device: tap + to install`
                  : 'Every cable end has a device.'}
          </div>
        </div>
      </div>
    </div>
  );
}

/** A cable end on the board: a terminal of the site, and the app's cable end there (if installed). */
interface BoardEnd {
  id: string;
  name: string;
  side: 'head' | 'tail';
  channels: number;
  end: CableEnd | null;
}

/** The site's terminals, each with its cable end if a device is on it; cable ends typed in the app (no terminal) too. */
function board(site: Site | null, cableEnds: CableEnd[]): BoardEnd[] {
  const byExt = new Map(cableEnds.map((c) => [c.external_id, c]));
  const out: BoardEnd[] = (site?.terminals ?? []).map((t) => ({ id: t.id, name: t.name || t.id, side: t.side, channels: t.channels, end: byExt.get(t.id) ?? null }));
  for (const c of cableEnds) if (!out.some((e) => e.id === c.external_id)) out.push({ id: c.external_id, name: c.name, side: c.side, channels: c.channels.length, end: c });
  return out.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
}

function SiteBoard({
  ends,
  devices,
  warnings,
  results,
  user,
  onOpen,
}: {
  ends: BoardEnd[];
  devices: DeviceView[];
  warnings: Issue[];
  results: ResultRow[];
  user: string;
  onOpen: (e: BoardEnd) => void;
}) {
  const heads = ends.filter((e) => e.side === 'head');
  const tails = ends.filter((e) => e.side === 'tail');
  const rowOf = new Map(results.map((r) => [r.cable_end.external_id, r]));
  // A line for each tail a run joined to a head: green once confirmed, dashed while it waits.
  const lines = tails.flatMap((t) => {
    const r = rowOf.get(t.id);
    if (!r?.matched_end || (r.status !== 'matched' && r.status !== 'suggested' && r.status !== 'conflict')) return [];
    return [{ head: r.matched_end.external_id, tail: t.id, ok: r.status === 'matched' }];
  });
  const boardRef = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<{ w: number; h: number; at: Map<string, DOMRect> }>({ w: 0, h: 0, at: new Map() });
  const measure = useCallback(() => {
    const b = boardRef.current;
    if (!b) return;
    const r0 = b.getBoundingClientRect();
    const at = new Map<string, DOMRect>();
    b.querySelectorAll<HTMLElement>('[data-end]').forEach((el) => {
      const r = el.getBoundingClientRect();
      at.set(el.dataset.end!, new DOMRect(r.left - r0.left, r.top - r0.top, r.width, r.height));
    });
    setGeo({ w: r0.width, h: r0.height, at });
  }, []);
  useLayoutEffect(measure, [measure, ends, results, devices]);
  useEffect(() => {
    const b = boardRef.current;
    if (!b) return;
    const ro = new ResizeObserver(measure);
    ro.observe(b);
    return () => ro.disconnect();
  }, [measure]);

  const block = (e: BoardEnd) => {
    const dev = e.end ? devices.find((x) => x.device_id === e.end!.device_id) : undefined;
    const issues = warnings.filter((w) => w.device_id && w.device_id === e.end?.device_id);
    const r = e.side === 'tail' ? rowOf.get(e.id) : undefined;
    const amps = (e.end?.channels ?? []).map((c) => dev?.channels.find((x) => x.channel === c.channel)?.rms_a ?? null);
    if (!e.end)
      return (
        <button
          key={e.id}
          type="button"
          data-end={e.id}
          onClick={() => onOpen(e)}
          className={[
            'mb-2.5 block w-full cursor-pointer rounded-xl border-[1.5px] border-dashed px-3 py-2 text-left hover:bg-brand-50 dark:hover:bg-brand-500/10',
            e.side === 'head' ? 'border-gray-300 dark:border-gray-600' : 'border-warning-400',
          ].join(' ')}
        >
          <div className="flex items-center justify-between">
            <b className="text-sm">{e.name}</b>
            <span className="text-xl leading-none font-semibold text-brand-500">+</span>
          </div>
          <div className="text-[11px] text-gray-500 dark:text-gray-400">no device · tap to install</div>
        </button>
      );
    const other = e.side === 'tail' && e.end.user && e.end.user.id !== user;
    return (
      <button
        key={e.id}
        type="button"
        data-end={e.id}
        onClick={() => onOpen(e)}
        title={issues.map((w) => `${w.kind}${w.channels ? ` ch${w.channels.join(',')}` : ''}`).join('\n') || undefined}
        className={[
          'mb-2.5 block w-full cursor-pointer rounded-xl bg-white px-3 py-2 text-left hover:shadow-md dark:bg-gray-900',
          e.side === 'head' ? 'border border-l-[5px] border-gray-300 border-l-brand-500 dark:border-gray-700' : 'border-[1.5px] border-warning-500',
        ].join(' ')}
      >
        <div className="flex items-center gap-1.5">
          <b className="truncate text-sm">{e.name}</b>
          {issues.length > 0 && <span className="text-warning-500">⚠</span>}
          <span className="ml-auto font-mono text-xs">{amps.map((a) => (a === null ? '—' : `${a.toFixed(1)} A`)).join(' · ')}</span>
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-gray-500 dark:text-gray-400">
          <span className={['h-1.5 w-1.5 rounded-full', dev?.online ? 'bg-success-500' : 'bg-gray-400'].join(' ')} />
          <span className="truncate">
            {dev?.online ? 'online' : 'offline'}
            {e.side === 'tail' ? (other ? ` · ${e.end.user?.name ?? e.end.user?.id}'s` : ' · yours') : ''}
          </span>
          {r && (r.status === 'inconclusive' || r.status === 'no_match') && (
            <span className={['ml-auto rounded-full px-1.5 font-semibold', r.status === 'inconclusive' ? 'bg-warning-500/15 text-warning-600 dark:text-warning-400' : 'bg-gray-500/15'].join(' ')}>
              {r.status === 'inconclusive' ? 'cannot tell' : r.how ? 'not connected' : 'no match'}
            </span>
          )}
        </div>
      </button>
    );
  };

  return (
    <div>
      <div ref={boardRef} className="relative grid grid-cols-[1fr_44px_1fr]">
        <svg className="pointer-events-none absolute inset-0 overflow-visible" width={geo.w} height={geo.h}>
          {lines.map((l) => {
            const h = geo.at.get(l.head);
            const t = geo.at.get(l.tail);
            if (!h || !t) return null;
            const y1 = h.top + h.height / 2;
            const y2 = t.top + t.height / 2;
            return (
              <path
                key={`${l.head}-${l.tail}`}
                d={`M${h.right},${y1} C${h.right + 30},${y1} ${t.left - 30},${y2} ${t.left},${y2}`}
                fill="none"
                stroke={l.ok ? 'var(--color-success-500)' : 'var(--color-warning-500)'}
                strokeWidth={2.5}
                strokeDasharray={l.ok ? undefined : '4 4'}
              />
            );
          })}
        </svg>
        <div>
          <div className="mb-2 text-[11px] font-semibold tracking-wide text-gray-500 uppercase dark:text-gray-400">Heads</div>
          {heads.map(block)}
        </div>
        <div />
        <div>
          <div className="mb-2 text-[11px] font-semibold tracking-wide text-gray-500 uppercase dark:text-gray-400">Tails</div>
          {tails.map(block)}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-4 text-xs text-gray-500 dark:text-gray-400">
        <span>
          <span className="text-success-500">━</span> confirmed
        </span>
        <span>
          <span className="text-warning-500">┅</span> to check
        </span>
        <span>+ no device yet</span>
      </div>
    </div>
  );
}

/** Warnings not about one device (no heads, no tails…). */
function GeneralWarnings({ warnings }: { warnings: Issue[] }) {
  const general = warnings.filter((w) => !w.device_id);
  if (general.length === 0) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-1.5">
      {general.map((w, i) => (
        <Badge key={i} tone="warning">
          {w.kind}
        </Badge>
      ))}
    </div>
  );
}

function ConnBadge({ conn }: { conn: Conn }) {
  if (conn.kind === 'open') return <Badge tone="success">live</Badge>;
  if (conn.kind === 'connecting') return <Badge tone="gray">connecting…</Badge>;
  if (conn.kind === 'not_found') return <Badge tone="gray">no devices yet</Badge>;
  if (conn.kind === 'retrying') return <Badge tone="warning">reconnecting…</Badge>;
  return <Badge tone="error">closed {conn.code}</Badge>;
}

function ConnProblem({ conn, onReconnect }: { conn: Conn; onReconnect: () => void }) {
  if (conn.kind !== 'stopped') return null;
  const what: Record<string, string> = {
    token_expired: 'The token expired. Get a new token, then reconnect.',
    sim_no_token: 'This user has no token. Get one, then reconnect.',
    user_mismatch: 'The token is for another user.',
  };
  return (
    <div className="mb-3">
      <ErrorBanner>
        <span className="flex flex-wrap items-center gap-3">
          <span>
            {what[conn.reason] ?? 'The connection was closed.'} <span className="font-mono text-xs">close {conn.code} {conn.reason}</span>
          </span>
          <Button size="xs" variant="secondary" onClick={onReconnect}>
            Reconnect
          </Button>
        </span>
      </ErrorBanner>
    </div>
  );
}
