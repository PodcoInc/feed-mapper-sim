import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AppError, type CableEnd, type DeviceView, type Issue, type ResultRow } from '../../api/app';
import { ApiError, errorText, sim } from '../../api/client';
import type { Site } from '../../api/types';
import { appBase, runStateLabel, settleRows, who } from '../../app/results';
import { useSite } from '../../app/SiteLayout';
import { appErrorNode } from '../../app/ErrorText';
import type { Blocked, Conn } from '../../app/useDomain';
import { useTokenRenewed } from '../../app/UserBar';
import { SiteHeader } from '../../app/SiteHeader';
import { Badge, Button, ErrorBanner } from '../../components/ui';
import { STATUS, STATUS_ORDER, StatusChip, statusOfEnd, type Status } from '../../app/StatusChip';
import { issueSentence, notReadySentences, startCheck } from '../../app/startCheck';
import { BlockedBox } from '../../app/Blocked';
import { CableEndCard, CableLines, CandidateLines, ColumnTitle, EdgeBadge, fillPairs, linkedChannels, measureBoard } from '../../app/CableEndCard';
import { goneKeyOfRow, LegendLink, LINE, type LineKey } from '../../app/lineStates';
import { TailSheet } from '../../app/TailSheet';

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
  // What the board shows (a filter, from a tile or a chip) and the tail whose sheet is open: in the
  // address, so Back closes the sheet and a link can open either.
  const [params, setParams] = useSearchParams();
  const show = (params.get('show') ?? 'all') as Show;
  const sheetTail = params.get('tail');
  const sheetRun = params.get('run') ?? undefined;
  const setShow = (k: Show) =>
    setParams((p) => {
      const n = new URLSearchParams(p);
      if (k === 'all') n.delete('show');
      else n.set('show', k);
      return n;
    });
  const openTail = (id: string | null) =>
    setParams((p) => {
      const n = new URLSearchParams(p);
      n.delete('run');
      if (id) n.set('tail', id);
      else n.delete('tail');
      return n;
    });
  const base = appBase(user, site);
  // The cable end just installed (the install page's Done): ringed for a few seconds and scrolled to.
  // Taken out of the address at once, so a reload or Back does not ring it again.
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    const id = params.get('installed');
    if (!id) return;
    setFlash(id);
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        n.delete('installed');
        return n;
      },
      { replace: true },
    );
  }, [params, setParams]);
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 3000);
    return () => clearTimeout(t);
  }, [flash]);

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
  // Each tail's look on the board (its status, what is drawn, a note), and each head's reading.
  const rowOf = useMemo(() => new Map(results.map((r) => [r.cable_end.external_id, r])), [results]);
  const looks = useMemo(() => new Map(ends.filter((e) => e.side === 'tail').map((e) => [e.id, lookOf(e, rowOf.get(e.id))])), [ends, rowOf]);
  const settle = useMemo(() => settleRows(results, user), [results, user]);
  const settleIds = new Set(settle.map((r) => r.cable_end.external_id));
  const outEnds = ends.filter((e) => !e.end);
  const firstOut = outEnds.find((e) => e.side === 'tail');
  // The filter chips: how many tails each would show (only those with any).
  const counts = new Map<Show, number>();
  for (const l of looks.values()) {
    const k: Show | null = l.gone ?? l.status;
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const shows = (e: BoardEnd): boolean => {
    if (show === 'out') return !e.end;
    if (show === 'all') return true;
    // A filter on tails: the heads stay, so the lines still have their two ends.
    if (e.side === 'head') return !!e.end;
    if (show === 'settle') return settleIds.has(e.id);
    const l = looks.get(e.id);
    return !!l && (l.gone ?? l.status) === show;
  };
  // Settle, one tail after another: the next of yours to settle after this one, in the board's order.
  const nextAfter = (id: string | null) => {
    const ext = results.find((r) => r.cable_end.id === id)?.cable_end.external_id ?? '';
    return settle.find((r) => r.cable_end.id !== id && r.cable_end.external_id.localeCompare(ext, undefined, { numeric: true }) > 0) ?? null;
  };
  const next = sheetTail ? nextAfter(sheetTail) : null;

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
          <FilterChips show={show} setShow={setShow} counts={counts} settle={settle.length} out={outEnds.length} all={ends.length} />
        <SiteBoard
          ends={ends.filter(shows)}
          looks={looks}
          rowOf={rowOf}
          selected={sheetTail}
          flash={flash}
          onTail={(id) => openTail(id)}
          devices={state?.devices ?? []}
          warnings={state?.warnings ?? []}
          watching={(state?.devices ?? []).filter((x) => x.watched).map((x) => x.device_id)}
          user={user}
          onOpen={(e) =>
            navigate(e.end ? `${base}/install?mac=${encodeURIComponent(e.end.device_id)}` : `${base}/install?end=${encodeURIComponent(e.id)}`)
          }
        />
        </>
      )}
      <GeneralWarnings warnings={state?.warnings ?? []} />

      {sheetTail && (
        // The tail's sheet over the map's bottom: the map stays as it is behind it, no dim backdrop.
        // `app-bar`: the page's bottom bar while it is open, so floating buttons sit above it, not on its buttons.
        <div className="app-bar fixed inset-x-0 bottom-0 z-30 mx-auto w-full max-w-xl">
          <TailSheet
            site={site}
            tailId={sheetTail}
            runId={sheetRun}
            onClose={() => openTail(null)}
            onNext={next ? () => openTail(next.cable_end.id) : undefined}
            nextLabel={next ? `Next: ${next.cable_end.name}` : undefined}
            onChanged={loadResults}
          />
        </div>
      )}
      <div className={['fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white px-4 py-3 dark:border-gray-800 dark:bg-gray-900', sheetTail ? 'hidden' : 'app-bar'].join(' ')}>
        <div className="mx-auto max-w-xl">
          {(() => {
            const runLabel = `▶ Run mapping${mine.length ? ` · ${mine.length} tail${mine.length === 1 ? '' : 's'}` : ''}`;
            const canRun = !!state && !d.blocked && mine.length > 0 && !runGoing && check.blocked.length === 0;
            const install = firstOut ? () => navigate(`${base}/install?end=${encodeURIComponent(firstOut.id)}`) : null;
            // The next step is the big button: install your first tail, settle what a run left, or run.
            const step: 'install' | 'settle' | 'run' = runGoing ? 'run' : mine.length === 0 && install ? 'install' : settle.length > 0 ? 'settle' : 'run';
            const second = (label: string, onClick: () => void, disabled = false) => (
              <button
                type="button"
                disabled={disabled}
                onClick={onClick}
                className="mt-1.5 w-full cursor-pointer rounded-lg py-1 text-center text-sm font-semibold text-brand-600 hover:bg-brand-50 disabled:cursor-default disabled:text-gray-400 dark:text-brand-400 dark:hover:bg-brand-500/10"
              >
                {label}
              </button>
            );
            if (step === 'install')
              return (
                <Button className="w-full py-3 text-base" onClick={install!}>
                  ＋ Install {firstOut!.name}
                </Button>
              );
            if (step === 'settle')
              return (
                <>
                  <Button className="w-full py-3 text-base" onClick={() => openTail(settle[0].cable_end.id)}>
                    Settle {settle.length} ›
                  </Button>
                  {second(`or ▶ run mapping again${mine.length ? ` · ${mine.length} tail${mine.length === 1 ? '' : 's'}` : ''}`, () => void run(), !canRun || busy)}
                </>
              );
            return (
              <>
                <Button className="w-full py-3 text-base" disabled={!canRun} loading={busy} onClick={() => void run()}>
                  {runLabel}
                </Button>
                {install && !runGoing && second(`or ＋ install ${firstOut!.name}`, install)}
              </>
            );
          })()}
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
                  ? 'Install a tail first: then the test can start.'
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

/** What the board shows: everything, the tails of one state (or to settle), or the cable ends without a device. */
type Show = 'all' | 'settle' | 'out' | Status | LineKey;

/** Why a run could not use an end's recording, in a word or two (a head's chip, a tail's note). */
const NO_READING: Record<string, string> = { no_current: 'No current', clipped: 'Above CT range', capture_missing: 'No recording' };

/** What the board draws for a tail. */
type Draw =
  | { kind: 'cable'; head: string; status: Status; pairs: number[][] | null }
  | { kind: 'cands'; heads: string[]; k: 'cannot_tell' | 'phases_unclear' }
  | { kind: 'edge'; k: LineKey; stub: boolean };

/** A tail as the board shows it: its chip (a status, or where its result went), what is drawn, a note, a grey card. */
interface Look {
  status: Status | null;
  gone: LineKey | null;
  draw: Draw | null;
  note?: ReactNode;
  grey: boolean;
}

/**
 * A tail's look, from its row of the results (what stands for it now), with the shared line rule:
 * a head found is a solid line in the channels' colours (green ✓ matched, blue ? to confirm, red !
 * conflict); phases unclear on one head an orange dashed line card to card; cannot tell a stub, the
 * heads named on the card (their dashed lines only while the tail is selected); no head a grey ✕ by
 * the card; not connected and not tested grey cards.
 */
function lookOf(e: BoardEnd, r: ResultRow | undefined): Look {
  if (!e.end) return { status: null, gone: null, draw: null, grey: false };
  if (!r || r.status === 'untested') return { status: 'not_tested', gone: null, draw: null, grey: true };
  const gone = goneKeyOfRow(r);
  if (gone) return { status: null, gone, draw: null, grey: false };
  const status = statusOfEnd(r.status, r.how, r.reason);
  const cands = r.candidates.map((c) => c.external_id);
  const names = r.candidates.map((c) => c.name).join(' / ');
  switch (status) {
    case 'matched':
    case 'to_confirm':
    case 'conflict':
      return r.matched_end
        ? { status, gone: null, draw: { kind: 'cable', head: r.matched_end.external_id, status, pairs: r.channel_pairs }, grey: false }
        : { status, gone: null, draw: null, grey: false };
    case 'phases_unclear':
      // On one head: that cable, orange dashed (which phase goes where is not known). On several: as cannot tell.
      return cands.length === 1
        ? { status, gone: null, draw: { kind: 'cable', head: cands[0], status, pairs: null }, grey: false }
        : { status, gone: null, draw: { kind: 'cands', heads: cands, k: 'phases_unclear' }, note: cands.length ? `${names} ?` : undefined, grey: false };
    case 'cannot_tell':
      return cands.length
        ? { status, gone: null, draw: { kind: 'cands', heads: cands, k: 'cannot_tell' }, note: `${names} ?`, grey: false }
        : { status, gone: null, draw: { kind: 'edge', k: 'cannot_tell', stub: true }, note: NO_READING[r.reason ?? ''] ?? undefined, grey: false };
    case 'no_head':
      return { status, gone: null, draw: { kind: 'edge', k: 'no_head', stub: false }, grey: false };
    case 'not_connected':
      return { status, gone: null, draw: null, grey: true };
    default:
      return { status, gone: null, draw: null, grey: status === 'not_tested' };
  }
}

/**
 * The board's filters, as chips with their words and counts: All, yours to settle, each state that
 * has tails, and the cable ends without a device. One at a time; the chosen one is outlined.
 */
function FilterChips({
  show,
  setShow,
  counts,
  settle,
  out,
  all,
}: {
  show: Show;
  setShow: (k: Show) => void;
  counts: Map<Show, number>;
  settle: number;
  out: number;
  all: number;
}) {
  const chip = (k: Show, body: ReactNode, title?: string) => (
    <button
      key={k}
      type="button"
      title={title}
      aria-pressed={show === k}
      onClick={() => setShow(show === k && k !== 'all' ? 'all' : k)}
      className={['cursor-pointer rounded-full', show === k ? 'ring-2 ring-brand-500 ring-offset-1 dark:ring-offset-gray-900' : ''].join(' ')}
    >
      {body}
    </button>
  );
  const plain = (text: string, extra = '') => (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${extra}`}>{text}</span>
  );
  const gone: LineKey[] = ['not_right', 'replaced', 'cleared'];
  return (
    <div className="mb-3 flex flex-wrap items-center gap-1.5">
      {chip('all', plain(`All · ${all}`, 'border-gray-300 bg-white text-gray-700 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200'))}
      {settle > 0 &&
        chip('settle', plain(`Yours to settle · ${settle}`, 'border-warning-400 bg-warning-50 font-semibold text-warning-700 dark:border-warning-500/60 dark:bg-warning-500/10 dark:text-warning-300'), 'Your tails a run tested that are not settled yet')}
      {STATUS_ORDER.filter((k) => counts.get(k)).map((k) => chip(k, <StatusChip status={k} detail={counts.get(k)} />, STATUS[k].label))}
      {gone.filter((k) => counts.get(k)).map((k) =>
        chip(k, plain(`${LINE[k].glyph} ${LINE[k].label} · ${counts.get(k)}`, 'border-gray-300 bg-gray-50 text-gray-700 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200'), LINE[k].meaning),
      )}
      {out > 0 && chip('out', plain(`Not installed · ${out}`, 'border-dashed border-gray-400 bg-white text-gray-700 dark:bg-gray-800 dark:text-gray-200'), 'Cable ends without a device')}
    </div>
  );
}

function SiteBoard({
  ends,
  looks,
  rowOf,
  selected,
  flash,
  onTail,
  devices,
  warnings,
  watching,
  user,
  onOpen,
}: {
  ends: BoardEnd[];
  looks: Map<string, Look>;
  /** The results by external id: heads too (a head the last run could not compare). */
  rowOf: Map<string, ResultRow>;
  /** The tail whose sheet is open (its cable end id). */
  selected: string | null;
  /** A cable end just installed (its external id): ringed and scrolled into view. */
  flash: string | null;
  /** Open a tested tail's sheet. */
  onTail: (id: string) => void;
  devices: DeviceView[];
  warnings: Issue[];
  /** Devices someone watches (`watched`). */
  watching: string[];
  user: string;
  /** Install (no device) or check / change its device. */
  onOpen: (e: BoardEnd) => void;
}) {
  const heads = ends.filter((e) => e.side === 'head');
  const tails = ends.filter((e) => e.side === 'tail');
  const headIds = new Set(heads.map((h) => h.id));
  const cables = tails.flatMap((t) => {
    const d = looks.get(t.id)?.draw;
    if (d?.kind !== 'cable' || !headIds.has(d.head)) return [];
    const h = heads.find((x) => x.id === d.head);
    return [{ head: d.head, tail: t.id, tailId: t.end?.id ?? null, status: d.status, pairs: d.status === 'phases_unclear' ? null : fillPairs(d.pairs, h?.end?.channels, t.end?.channels) }];
  });
  const linked = linkedChannels(cables);
  const sel = tails.find((t) => t.end && t.end.id === selected);
  const selDraw = sel ? looks.get(sel.id)?.draw : undefined;
  const ringed = new Set(selDraw?.kind === 'cands' ? selDraw.heads : []);
  const boardRef = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<{ w: number; h: number; at: Map<string, DOMRect> }>({ w: 0, h: 0, at: new Map() });
  const measure = useCallback(() => {
    const b = boardRef.current;
    if (!b) return;
    const r0 = b.getBoundingClientRect();
    setGeo({ w: r0.width, h: r0.height, at: measureBoard(b) });
  }, []);
  useLayoutEffect(measure, [measure, ends, looks, devices, selected]);
  // The end just installed into view, once its card is on the board (the site may still be loading).
  const flashed = useRef<string | null>(null);
  useEffect(() => {
    if (!flash || flashed.current === flash) return;
    const el = boardRef.current?.querySelector<HTMLElement>(`[data-end="${CSS.escape(flash)}"]`);
    if (!el) return;
    flashed.current = flash;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [flash, ends]);
  useEffect(() => {
    const b = boardRef.current;
    if (!b) return;
    const ro = new ResizeObserver(measure);
    ro.observe(b);
    return () => ro.disconnect();
  }, [measure]);

  const block = (e: BoardEnd) => {
    const l = e.side === 'tail' ? looks.get(e.id) : undefined;
    const hr = e.side === 'head' ? rowOf.get(e.id) : undefined;
    // A tail a run tested opens its sheet; a head, or a tail not tested, its device (install page).
    const tested = !!e.end && !!l && l.status !== 'not_tested';
    return (
      <CableEndCard
        key={e.id}
        id={e.id}
        side={e.side}
        name={e.name}
        end={e.end ?? undefined}
        device={e.end ? devices.find((x) => x.device_id === e.end!.device_id) : undefined}
        user={user}
        status={l?.status ?? null}
        gone={l?.gone ?? null}
        note={l?.note}
        faded={!!l?.grey}
        selected={(!!e.end && e.end.id === selected) || e.id === flash}
        ringed={ringed.has(e.id)}
        noReading={hr && hr.status === 'inconclusive' ? (NO_READING[hr.reason ?? ''] ?? null) : null}
        issues={warnings.filter((w) => w.device_id && w.device_id === e.end?.device_id)}
        live={!!e.end && watching.includes(e.end.device_id)}
        linked={linked.get(e.id)}
        action={
          <span className="rounded-full border-[1.5px] border-brand-500 px-2 text-[11px] font-semibold text-brand-600 dark:text-brand-400">+ Install</span>
        }
        onClick={() => (tested ? onTail(e.end!.id) : onOpen(e))}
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
          {cables.map((l) => (
            <CableLines
              key={`${l.head}-${l.tail}`}
              at={geo.at}
              head={l.head}
              tail={l.tail}
              pairs={l.pairs}
              status={l.status}
              onTap={l.tailId ? () => onTail(l.tailId!) : undefined}
            />
          ))}
          {tails.map((t) => {
            const d = looks.get(t.id)?.draw;
            const tap = t.end ? () => onTail(t.end!.id) : undefined;
            if (d?.kind === 'edge') return <EdgeBadge key={t.id} at={geo.at} tail={t.id} k={d.k} stub={d.stub} onTap={tap} />;
            if (d?.kind === 'cands') {
              // The heads it could be on: lines only while it is selected; else a stub and their names on the card.
              const on = t === sel;
              return on ? (
                <g key={t.id}>
                  <CandidateLines at={geo.at} heads={d.heads.filter((h) => headIds.has(h))} tail={t.id} />
                  <EdgeBadge at={geo.at} tail={t.id} k={d.k} onTap={tap} />
                </g>
              ) : (
                <EdgeBadge key={t.id} at={geo.at} tail={t.id} k={d.k} stub onTap={tap} />
              );
            }
            return null;
          })}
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


