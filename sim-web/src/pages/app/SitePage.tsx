import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { appErrorText, type CableEnd, type DeviceView, type Issue, type ResultRow } from '../../api/app';
import { errorText, sim } from '../../api/client';
import type { Site } from '../../api/types';
import { chColor } from '../../app/channels';
import { appBase } from '../../app/results';
import { endBox, idleBox } from '../../app/cableEnd';
import { type Conn, useDomain } from '../../app/useDomain';
import { UserBar } from '../../app/UserBar';
import { HeadIcon, TailIcon } from '../site/Workspace';
import { Badge, Button, ErrorBanner, Toggle } from '../../components/ui';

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
  const [show, setShow] = useState<'all' | 'in' | 'out'>('all');
  // Simulator: the real head ↔ tail wiring of the workspace drawn too (off: the app does not know it).
  const [wiring, setWiring] = useState(false);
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
  const headsIn = ends.filter((e) => e.end && e.side === 'head').length;
  const tailsIn = ends.filter((e) => e.end && e.side === 'tail').length;
  // Heads and tails on the same line of the workspace: what a run should find.
  const actual = useMemo(() => {
    const t = siteRec?.terminals ?? [];
    const lines = (x: (typeof t)[number]) => new Set(x.slots.map((s) => s.instance).filter(Boolean));
    return t
      .filter((h) => h.side === 'head')
      .flatMap((h) => t.filter((x) => x.side === 'tail' && [...lines(x)].some((i) => lines(h).has(i))).map((x) => ({ head: h.id, tail: x.id })));
  }, [siteRec]);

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
        <>
          <div className="mb-3 flex items-center gap-3 rounded-xl bg-white px-3.5 py-2.5 shadow-sm dark:bg-gray-800/70">
            <span className="shrink-0">
              <b className="text-lg">{ends.length - missing}</b>
              <span className="text-xs text-gray-500 dark:text-gray-400"> / {ends.length} installed</span>
            </span>
            <span className="flex h-2 flex-1 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700" title={`${headsIn} heads and ${tailsIn} tails have a device`}>
              <span className="bg-brand-500" style={{ width: `${(headsIn / ends.length) * 100}%` }} />
              <span className="bg-warning-500" style={{ width: `${(tailsIn / ends.length) * 100}%` }} />
            </span>
          </div>
          <div className="mb-3 flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', 'All'],
                ['in', `Installed · ${ends.length - missing}`],
                ['out', `Not installed · ${missing}`],
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                onClick={() => setShow(k)}
                className={[
                  'cursor-pointer rounded-full border px-3 py-1 text-xs',
                  show === k ? 'border-brand-500 bg-brand-500 text-white' : 'border-gray-300 hover:border-brand-400 dark:border-gray-600',
                ].join(' ')}
              >
                {l}
              </button>
            ))}
            <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400" title="The real wiring of the site's workspace: the app does not know it">
              <Badge tone="violet">Simulator</Badge>
              Actual wiring
              <Toggle on={wiring} onChange={setWiring} label="Actual wiring" />
            </label>
          </div>
        <SiteBoard
          ends={ends.filter((e) => show === 'all' || (show === 'in' ? !!e.end : !e.end))}
          actual={wiring ? actual : []}
          devices={state?.devices ?? []}
          warnings={state?.warnings ?? []}
          results={results}
          user={user}
          onOpen={(e) =>
            navigate(e.end ? `${base}/install?mac=${encodeURIComponent(e.end.device_id)}` : `${base}/install?end=${encodeURIComponent(e.id)}`)
          }
        />
        </>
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
                ? 'Install a tail first: tap + Install on one on the right.'
                : missing
                  ? `${missing} cable end${missing === 1 ? '' : 's'} without a device`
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
  actual,
  devices,
  warnings,
  results,
  user,
  onOpen,
}: {
  ends: BoardEnd[];
  /** Simulator: the real wiring, head → tail, drawn under the results. */
  actual: { head: string; tail: string }[];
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
  useLayoutEffect(measure, [measure, ends, results, devices, actual]);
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
    const head = e.side === 'head';
    if (!e.end)
      return (
        <button
          key={e.id}
          type="button"
          data-end={e.id}
          onClick={() => onOpen(e)}
          className={`mb-2.5 block w-full cursor-pointer px-3 py-2 text-left shadow-sm hover:shadow-md ${idleBox(e.side)}`}
        >
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-semibold text-gray-500 dark:text-gray-400">{e.name}</span>
            <span className="ml-auto shrink-0 rounded-full border-[1.5px] border-brand-500 px-2 text-[11px] font-semibold text-brand-600 dark:text-brand-400">+ Install</span>
          </div>
          <div className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">no device yet</div>
        </button>
      );
    const other = e.side === 'tail' && e.end.user && e.end.user.id !== user;
    // As the site's workspace draws a terminal: a coloured title bar, then the device and its readings.
    return (
      <button
        key={e.id}
        type="button"
        data-end={e.id}
        onClick={() => onOpen(e)}
        title={issues.map((w) => `${w.kind}${w.channels ? ` ch${w.channels.join(',')}` : ''}`).join('\n') || undefined}
        className={[
          'mb-2.5 block w-full cursor-pointer overflow-hidden text-left shadow-sm hover:shadow-md',
          endBox(e.side),
        ].join(' ')}
      >
        <div className="flex items-center gap-1.5 px-2.5 pt-1.5">
          {head ? <HeadIcon /> : <TailIcon />}
          <b className="truncate text-sm">{e.name}</b>
          {issues.length > 0 && <span className="text-warning-500">⚠</span>}
          {r && (r.status === 'inconclusive' || r.status === 'no_match') && (
            <span className={['shrink-0 rounded-full px-1.5 text-[10px] font-semibold', r.status === 'inconclusive' ? 'bg-warning-500/20 text-warning-600 dark:text-warning-400' : 'bg-gray-500/20'].join(' ')}>
              {r.status === 'inconclusive' ? 'cannot tell' : r.how ? 'not connected' : 'no match'}
            </span>
          )}
          {/* The mark: this cable end has a device, and whether the device is online. */}
          <span
            className={[
              'ml-auto flex max-w-[60%] shrink-0 items-center gap-1 truncate rounded-full px-2 text-[11px] font-semibold',
              dev?.online ? 'bg-success-600 text-white' : 'bg-gray-400 text-white dark:bg-gray-600',
            ].join(' ')}
            title={`Device ${dev?.name ?? ''} ${e.end.device_id}: ${dev?.online ? 'online' : 'offline'}`}
          >
            <span className={['h-1.5 w-1.5 shrink-0 rounded-full', dev?.online ? 'bg-white' : 'border border-white'].join(' ')} />
            <span className="truncate">{dev?.name ?? e.end.device_id.slice(-5)}</span>
            {!dev?.online && <span className="font-normal">· offline</span>}
          </span>
        </div>
        <div className="px-2.5 pt-0.5 pb-1.5">
          {e.side === 'tail' && <div className="text-[11px] text-gray-600 dark:text-gray-300">{other ? `${e.end.user?.name ?? e.end.user?.id}'s tail` : 'your tail'}</div>}
          <div className="mt-0.5 flex flex-wrap gap-x-2.5 font-mono text-xs">
            {e.end.channels.map((c) => {
              const a = dev?.channels.find((x) => x.channel === c.channel)?.rms_a ?? null;
              return (
                <span key={c.channel} style={{ color: chColor(c.channel) }}>
                  ch{c.channel} <span className="text-gray-800 dark:text-gray-100">{a === null ? '—' : `${a.toFixed(1)} A`}</span>
                </span>
              );
            })}
          </div>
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
          {actual.map((l) => {
            const h = geo.at.get(l.head);
            const t = geo.at.get(l.tail);
            if (!h || !t) return null;
            const y1 = h.top + h.height / 2;
            const y2 = t.top + t.height / 2;
            return <path key={`a-${l.head}-${l.tail}`} d={`M${h.right},${y1} C${h.right + 30},${y1} ${t.left - 30},${y2} ${t.left},${y2}`} fill="none" stroke="#a48afb" strokeWidth={1.8} strokeDasharray="5 4" />;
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
        {actual.length > 0 && (
          <span>
            <span style={{ color: '#a48afb' }}>╌</span> actual wiring (simulator)
          </span>
        )}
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
