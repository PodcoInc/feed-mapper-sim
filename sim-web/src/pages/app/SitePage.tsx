import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AppError, type CableEnd, type DeviceView, type Issue, type ResultRow } from '../../api/app';
import { ApiError, errorText, sim } from '../../api/client';
import type { Site } from '../../api/types';
import { appBase, runStateLabel, who } from '../../app/results';
import { useSite } from '../../app/SiteLayout';
import { appErrorNode } from '../../app/ErrorText';
import type { Blocked, Conn } from '../../app/useDomain';
import { useTokenRenewed } from '../../app/UserBar';
import { SiteHeader } from '../../app/SiteHeader';
import { Badge, Button, ErrorBanner } from '../../components/ui';
import { statusOfEnd } from '../../app/StatusChip';
import { issueSentence, notReadySentences, startCheck } from '../../app/startCheck';
import { BlockedBox } from '../../app/Blocked';
import { CableEndCard, CableLines, ColumnTitle, fillPairs, linkedChannels, measureBoard } from '../../app/CableEndCard';
import { LegendLink } from '../../app/lineStates';

/**
 * A site in the app, as one app user (steps 2, 6 and 8): the site is a picture, heads on the left
 * and tails on the right, each with its device and current; lines for what runs found. A cable end
 * without a device is a dashed +: tap it to install one; tap an installed one to check or change
 * it. Run mapping at the bottom runs every tail of this user.
 */
export default function SitePage() {
  const { user = '', site = '' } = useParams();
  const navigate = useNavigate();
  const d = useSite();
  const [siteRec, setSiteRec] = useState<Site | null>(null);
  // The site is not there (deleted, or a wrong address): nothing but that, and the way back.
  const [gone, setGone] = useState(false);
  const [results, setResults] = useState<ResultRow[]>([]);
  // A plain sentence, the code under Details (appErrorNode), or a sentence of the page's own.
  const [error, setError] = useState<ReactNode>(null);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState<'all' | 'in' | 'out'>('all');
  const base = appBase(user, site);

  useEffect(() => {
    // Again when the server answers again (it may have failed while it did not).
    if (d.blocked) return;
    sim
      .site(site)
      .then((r) => {
        setSiteRec(r);
        setGone(false);
        setError(null);
      })
      .catch((e) => {
        if (e instanceof ApiError && e.status === 404) setGone(true);
        else setError(errorText(e));
      });
  }, [site, d.blocked]);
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
  // No state to draw (signed out, no server, not read yet): the page shows a box, not the board.
  const boxed = siteRec !== null && (!!d.blocked || (!state && d.conn.kind !== 'not_found'));
  // Whether the test can start, as the server will check it: before the tap, not after.
  const check = useMemo(() => startCheck(state, user), [state, user]);
  const headsIn = ends.filter((e) => e.end && e.side === 'head').length;
  const tailsIn = ends.filter((e) => e.end && e.side === 'tail').length;

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await d.api.startRun(site, mine.map((x) => x.device_id));
      d.setRun({ run: r, progress: null });
      navigate(`${base}/runs/${encodeURIComponent(r.id)}`);
    } catch (e) {
      setError(e instanceof AppError && e.body.code === 'not_ready' && e.body.readiness ? notReadySentences(e.body.readiness, state).join(' ') : appErrorNode(e));
    } finally {
      setBusy(false);
    }
  };

  useTokenRenewed(d.reconnect);
  if (gone)
    return (
      <div className="mx-auto max-w-xl space-y-3">
        <Link to={`/app/u/${encodeURIComponent(user)}/sites`} className="text-sm text-brand-600 hover:underline dark:text-brand-400">
          ‹ Sites
        </Link>
        <div className="rounded-xl border border-gray-200 bg-white p-4 text-sm dark:border-gray-800 dark:bg-gray-900">
          <p className="font-medium text-gray-900 dark:text-white">No such site: {site}</p>
          <p className="mt-1 text-gray-600 dark:text-gray-300">It may have been deleted. Choose a site from the list.</p>
        </div>
      </div>
    );
  return (
    <div className="mx-auto max-w-xl pb-40">
      <SiteHeader user={user} site={site} tab="map" badge={<ConnBadge conn={d.conn} blocked={d.blocked} />} refresh={results} banner={!boxed} />

      {error && !d.blocked && (
        <div className="mb-3">
          <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>
        </div>
      )}
      {/* Signed out is said by the banner or the box; this is for the other reasons it closed. */}
      {d.blocked !== 'signed_out' && <ConnProblem conn={d.conn} onReconnect={d.reconnect} />}

      {ownRun && runState !== 'cancelled' && (
        <Link
          to={`${base}/runs/${encodeURIComponent(ownRun.run.id)}`}
          className="mb-3 flex items-center gap-2 rounded-xl border border-brand-300 bg-brand-50 px-4 py-2.5 text-sm hover:bg-brand-100 dark:border-brand-500/40 dark:bg-brand-500/10 dark:hover:bg-brand-500/20"
        >
          <b>Your run</b>
          <Badge tone={runState === 'done' ? 'success' : runState === 'failed' ? 'error' : 'brand'}>{runStateLabel(runState ?? '')}</Badge>
          <span className="ml-auto text-brand-600 dark:text-brand-400">{runState === 'done' ? 'Results →' : 'Open →'}</span>
        </Link>
      )}

      {siteRec === null ? null : boxed ? (
        // No state to show (signed out, no server, not read yet): no board that would look empty.
        <BlockedBox user={user} loading={!d.blocked} />
      ) : ends.length === 0 ? (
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
          </div>
        <SiteBoard
          ends={ends.filter((e) => show === 'all' || (show === 'in' ? !!e.end : !e.end))}
          devices={state?.devices ?? []}
          warnings={state?.warnings ?? []}
          watching={(state?.devices ?? []).filter((x) => x.watched).map((x) => x.device_id)}
          results={results}
          user={user}
          onOpen={(e) =>
            navigate(e.end ? `${base}/install?mac=${encodeURIComponent(e.end.device_id)}` : `${base}/install?end=${encodeURIComponent(e.id)}`)
          }
        />
        </>
      )}
      <GeneralWarnings warnings={state?.warnings ?? []} />

      <div className="app-bar fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white/95 px-4 py-3 backdrop-blur dark:border-gray-800 dark:bg-gray-900/95">
        <div className="mx-auto max-w-xl">
          <Button className="w-full py-3 text-base" disabled={!state || !!d.blocked || mine.length === 0 || runGoing || check.blocked.length > 0} loading={busy} onClick={() => void run()}>
            ▶ Run mapping{mine.length ? ` · ${mine.length} tail${mine.length === 1 ? '' : 's'}` : ''}
          </Button>
          {d.blocked || !state ? (
            <div className="mt-1.5 text-center text-xs text-gray-500 dark:text-gray-400">
              {d.blocked === 'signed_out' ? 'Signed out: the test cannot start.' : d.blocked ? 'No server: the test cannot start.' : 'Reading the site…'}
            </div>
          ) : !runGoing && mine.length > 0 && check.blocked.length > 0 ? (
            // What stops the test, named, and what to do.
            <div className="mt-1.5 space-y-0.5 rounded-lg bg-error-50 px-2.5 py-1.5 text-xs text-error-700 dark:bg-error-500/15 dark:text-error-300">
              {check.blocked.map((t) => (
                <p key={t}>{t}</p>
              ))}
            </div>
          ) : (
            <div className="mt-1.5 text-center text-xs text-gray-500 dark:text-gray-400">
              {runGoing
                ? runState === 'queued' && d.state?.active_run
                  ? `Your run waits for ${who(d.state.active_run.user)}'s run to end.`
                  : 'Your run is going: open it above.'
                : mine.length === 0
                  ? 'Install a tail first: tap + Install on one on the right.'
                  : missing
                    ? `${missing} cable end${missing === 1 ? '' : 's'} without a device. The test can start.`
                    : 'Every cable end has a device. The test can start.'}
            </div>
          )}
          {!runGoing && mine.length > 0 && check.warnings.length > 0 && (
            // Worth knowing, but the test can still start.
            <div className="mt-1.5 space-y-0.5 rounded-lg bg-warning-50 px-2.5 py-1.5 text-xs text-warning-700 dark:bg-warning-500/15 dark:text-warning-400">
              {check.warnings.slice(0, 2).map((t) => (
                <p key={t}>{t}</p>
              ))}
              {check.warnings.length > 2 && <p>and {check.warnings.length - 2} more</p>}
            </div>
          )}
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
  watching,
  results,
  user,
  onOpen,
}: {
  ends: BoardEnd[];
  devices: DeviceView[];
  warnings: Issue[];
  /** Devices someone watches (`watched`). */
  watching: string[];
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
    const h = heads.find((x) => x.id === r.matched_end!.external_id);
    return [{ head: r.matched_end.external_id, tail: t.id, status: statusOfEnd(r.status, r.how, r.reason), pairs: fillPairs(r.channel_pairs, h?.end?.channels, t.end?.channels) }];
  });
  const linked = linkedChannels(lines);
  const boardRef = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<{ w: number; h: number; at: Map<string, DOMRect> }>({ w: 0, h: 0, at: new Map() });
  const measure = useCallback(() => {
    const b = boardRef.current;
    if (!b) return;
    const r0 = b.getBoundingClientRect();
    setGeo({ w: r0.width, h: r0.height, at: measureBoard(b) });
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
    const r = e.side === 'tail' ? rowOf.get(e.id) : undefined;
    return (
      <CableEndCard
        key={e.id}
        id={e.id}
        side={e.side}
        name={e.name}
        end={e.end ?? undefined}
        device={e.end ? devices.find((x) => x.device_id === e.end!.device_id) : undefined}
        user={user}
        // A tail with no line to a head: its status (cannot tell, no head, not connected).
        status={r && (r.status === 'inconclusive' || r.status === 'no_match') ? statusOfEnd(r.status, r.how, r.reason) : null}
        // Marked not right by its owner: "✕ Not right", as on every page.
        gone={r && r.rejected && r.status === 'no_match' && !r.how ? 'not_right' : null}
        issues={warnings.filter((w) => w.device_id && w.device_id === e.end?.device_id)}
        live={!!e.end && watching.includes(e.end.device_id)}
        linked={linked.get(e.id)}
        action={
          <span className="rounded-full border-[1.5px] border-brand-500 px-2 text-[11px] font-semibold text-brand-600 dark:text-brand-400">+ Install</span>
        }
        onClick={() => onOpen(e)}
      />
    );
  };

  return (
    <div>
      {/* What the lines mean: the legend a tap away, at the board's top right. */}
      <div className="mb-1 flex justify-end">
        <LegendLink />
      </div>
      <div ref={boardRef} className="relative grid grid-cols-[minmax(0,1fr)_48px_minmax(0,1fr)]">
        <svg className="pointer-events-none absolute inset-0 overflow-visible" width={geo.w} height={geo.h}>
          {lines.map((l) => (
            <CableLines key={`${l.head}-${l.tail}`} at={geo.at} head={l.head} tail={l.tail} pairs={l.pairs} status={l.status} />
          ))}
        </svg>
        <div>
          <ColumnTitle>Heads</ColumnTitle>
          {heads.map(block)}
        </div>
        <div />
        <div>
          <ColumnTitle>Tails</ColumnTitle>
          {tails.map(block)}
        </div>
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
        // In words, as the Run button's line says them; the code on hover.
        <Badge key={i} tone="warning" title={w.kind}>
          {issueSentence(w, (id) => id)}
        </Badge>
      ))}
    </div>
  );
}

function ConnBadge({ conn, blocked }: { conn: Conn; blocked: Blocked }) {
  // The same as the banner says: not "live" while the site cannot be read.
  if (blocked === 'unreachable') return <Badge tone="warning">no server</Badge>;
  if (blocked === 'signed_out') return <Badge tone="error">signed out</Badge>;
  if (conn.kind === 'open') return <Badge tone="success">live</Badge>;
  if (conn.kind === 'connecting') return <Badge tone="gray">connecting…</Badge>;
  if (conn.kind === 'not_found') return <Badge tone="gray">no devices yet</Badge>;
  if (conn.kind === 'retrying') return <Badge tone="warning">reconnecting…</Badge>;
  // The code on hover only: the words say what it means.
  const out = conn.code === 4401 || conn.reason === 'sim_no_token' || conn.reason === 'token_expired';
  return (
    <Badge tone="error" title={`closed ${conn.code} ${conn.reason}`}>
      {out ? 'signed out' : 'closed'}
    </Badge>
  );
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
            {what[conn.reason] ?? 'The connection was closed.'}
          </span>
          <Button size="xs" variant="secondary" onClick={onReconnect}>
            Reconnect
          </Button>
        </span>
      </ErrorBanner>
    </div>
  );
}


