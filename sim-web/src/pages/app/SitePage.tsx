import { SettleWords, settleRowClass } from '../../components/ui/rules';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import type { CableEnd, DeviceView, EndWithoutDevice, Issue, ResultRow } from '../../api/app';
import { ApiError, errorText, sim } from '../../api/client';
import type { Site } from '../../api/types';
import { appBase, replacedLive, runStateLabel, settleRows, who } from '../../app/results';
import StartSheet, { ordinal } from './StartSheet';
import { InstallOverlay } from './InstallPage';
import { BottomBar } from '../../app/BottomBar';
import { markResultsSeen, resultsSeen } from '../../app/DeviceCard';
import { useSite } from '../../app/SiteLayout';
import type { Blocked, Conn } from '../../app/useDomain';
import { useTokenRenewed } from '../../app/UserBar';
import { SiteHeader } from '../../app/SiteHeader';
import { Badge, Button, ErrorBanner } from '../../components/ui';
import { statusOfEnd, type Status } from '../../app/StatusChip';
import { readingReason, sizeMismatchOf, sizeWords, wirePairs, wireRows } from '../../app/explain';
import { LivePill } from '../../app/LivePill';
import { StatusSummary, type SummaryKey } from '../../app/StatusSummary';
import { issueSentence } from '../../app/startCheck';
import { BlockedBox } from '../../app/Blocked';
import { CableEndCard, CableLines, CandidateLines, ColumnTitle, EdgeBadge, fillPairs, linkedChannels, measureBoard } from '../../app/CableEndCard';
import { goneKeyOfRow, LegendLink, type LineKey } from '../../app/lineStates';
import { TailSheet } from '../../app/TailSheet';
import { EndSheet } from '../../app/EndSheet';
import { SheetDock, sidePanelNow } from '../../app/SheetDock';
import { useSimHint } from '../../app/simHints';
import { BackLink, dayTime } from '../../components/ui/rules';
import { tailKey, type TailKey } from '../../app/tailKey';

/**
 * A site in the app, as one app user (steps 2, 6 and 8): the site is a picture, heads on the left
 * and tails on the right, each with its device and current; lines for what runs found. A tap on any
 * card opens its sheet (a tail's result, a head's tails); a device is put on or changed only from
 * + Install (one way in). Run mapping at the bottom runs every tail of this user.
 */
export default function SitePage() {
  const { user = '', site = '' } = useParams();
  const d = useSite();
  const [siteRec, setSiteRec] = useState<Site | null>(null);
  // The site is not there (deleted, or a wrong address): nothing but that, and the way back.
  const [gone, setGone] = useState(false);
  const [results, setResults] = useState<ResultRow[]>([]);
  // A plain sentence, the code under Details (appErrorNode), or a sentence of the page's own.
  const [error, setError] = useState<ReactNode>(null);
  // What the board shows (a filter: a status chip) and the tail whose sheet is open: in the
  // address, so Back closes the sheet and a link can open either.
  const [params, setParams] = useSearchParams();
  const show = (params.get('show') ?? 'all') as Show;
  const sheetTail = params.get('tail');
  // A card with no tail sheet (a head, or a tail never installed): its own sheet, by its external id.
  const sheetCard = sheetTail ? null : params.get('card');
  const sheetRun = params.get('run') ?? undefined;
  // Over the map: Measure (B) and a cable end's install steps, in the address too.
  const measuring = params.get('measure') === '1';
  const installing = !!(params.get('end') || params.get('mac'));
  const setOver = (k: string, v: string | null) =>
    setParams((p) => {
      const n = new URLSearchParams(p);
      for (const x of ['measure', 'dev', 'end', 'mac', 'tail', 'run', 'card']) n.delete(x);
      if (v) n.set(k, v);
      return n;
    });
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
      n.delete('card');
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

  // Runs ahead of a new one (anyone's, going or waiting), and someone else's going or waiting, in words.
  const ahead = (state?.active_run ? 1 : 0) + (state?.queue.length ?? 0);
  const othersActive = state?.active_run && state.active_run.user.id !== user ? state.active_run : null;
  const othersQueued = (state?.queue ?? []).filter((q) => q.user.id !== user);
  const otherRun = othersActive
    ? `${who(othersActive.user)} is measuring now${othersQueued.length ? `, ${othersQueued.length} more waiting` : ''}`
    : othersQueued.length
      ? `${who(othersQueued[0].user)}'s run waits to start${othersQueued.length > 1 ? `, ${othersQueued.length - 1} more after it` : ''}`
      : null;
  const mine = useMemo(() => (state?.devices ?? []).filter((x) => x.side === 'tail' && x.user?.id === user), [state, user]);
  const ends = useMemo(() => board(siteRec, state?.cable_ends ?? [], state?.cable_ends_without_device ?? []), [siteRec, state]);
  // No state to draw (signed out, no server, not read yet): the page shows a box, not the board.
  const boxed = siteRec !== null && (!!d.blocked || (!state && d.conn.kind !== 'not_found'));
  // The simulator's part of an empty site: where cable ends are laid out (the panel's, not the app's).
  useSimHint(
    'site-empty',
    siteRec !== null && !boxed && ends.length === 0
      ? { text: 'This site has no cable ends yet: lay them out in the site\'s workspace.', links: [{ label: 'Simulator → this site\'s workspace ↗', href: `/sites/${encodeURIComponent(site)}` }] }
      : null,
  );
  // Each tail's look on the board (its status, what is drawn, a note), and each head's reading.
  const rowOf = useMemo(() => new Map(results.map((r) => [r.cable_end.external_id, r])), [results]);
  const looks = useMemo(() => new Map(ends.filter((e) => e.side === 'tail').map((e) => [e.id, lookOf(e, rowOf.get(e.id))])), [ends, rowOf]);
  const settle = useMemo(() => settleRows(results, user), [results, user]);
  // The site at a glance: every tail (everyone's) by where it stands; a row filters the board.
  const tailEnds = ends.filter((e) => e.side === 'tail');
  // As the Sites list counts it (tailKey): no device now but a result kept is counted by its result.
  const kindOf = (e: BoardEnd): Show => tailKey(rowOf.get(e.id), { device: !!e.end, kept: !!e.kept });
  const counts = new Map<Show, number>();
  for (const e of tailEnds) counts.set(kindOf(e), (counts.get(kindOf(e)) ?? 0) + 1);
  // Whose each tail is: by its result (kept after its device is taken off), else its configuration's.
  const ownerOf = (e: BoardEnd) => rowOf.get(e.id)?.cable_end.user ?? e.end?.user ?? null;
  const myTails = tailEnds.filter((e) => ownerOf(e)?.id === user);
  // Mine (?mine=1): only your tails and the heads they are drawn to, their lines kept; the summary stays the site's.
  const mineOn = params.get('mine') === '1' && myTails.length > 0;
  const setMine = (on: boolean) =>
    setParams((p) => {
      const n = new URLSearchParams(p);
      if (on) n.set('mine', '1');
      else n.delete('mine');
      return n;
    });
  // Which tails show (Mine, a status chip); a head shows with the tails drawn to it, or all of them
  // when nothing is filtered (the rows put each tail beside its head).
  const tailShows = (e: BoardEnd): boolean => (!mineOn || ownerOf(e)?.id === user) && (show === 'all' || kindOf(e) === show);
  const filtered = mineOn || show !== 'all';
  const linkedHeads = new Set(
    tailEnds.filter(tailShows).flatMap((e) => {
      const dr = looks.get(e.id)?.draw;
      return dr?.kind === 'cable' ? [dr.head] : dr?.kind === 'cands' ? dr.heads : [];
    }),
  );
  const shows = (e: BoardEnd): boolean => (e.side === 'tail' ? tailShows(e) : !filtered || linkedHeads.has(e.id));
  // Find a cable end by its name or id (any case): its row scrolled to and its card ringed (as one just
  // installed); one hidden by Mine or a status chip shows everything again first.
  const [find, setFind] = useState('');
  const [findMiss, setFindMiss] = useState<string | null>(null);
  const doFind = () => {
    const q = find.trim().toLowerCase();
    if (!q) return;
    const hit = ends.find((e) => e.id.toLowerCase() === q || e.name.toLowerCase() === q);
    if (!hit) {
      setFindMiss(find.trim());
      return;
    }
    setFindMiss(null);
    if (!shows(hit))
      setParams((p) => {
        const n = new URLSearchParams(p);
        n.delete('show');
        n.delete('mine');
        return n;
      });
    setFlash(null);
    setTimeout(() => setFlash(hit.id), 0);
  };
  // Settle, one tail after another: the next of yours to settle after this one, in the board's order.
  const nextAfter = (id: string | null) => {
    const ext = results.find((r) => r.cable_end.id === id)?.cable_end.external_id ?? '';
    return settle.find((r) => r.cable_end.id !== id && r.cable_end.external_id.localeCompare(ext, undefined, { numeric: true }) > 0) ?? null;
  };
  const next = sheetTail ? nextAfter(sheetTail) : null;
  const cardEnd = sheetCard ? (ends.find((e) => e.id === sheetCard) ?? null) : null;

  // A desktop's side panel: the card it opened is scrolled into sight when the panel or the page hides it.
  const openedExt = sheetTail ? (ends.find((e) => e.end?.id === sheetTail || e.kept?.id === sheetTail)?.id ?? null) : (cardEnd?.id ?? null);
  useEffect(() => {
    if (!openedExt) return;
    const t = setTimeout(() => {
      if (!sidePanelNow()) return;
      const el = document.querySelector<HTMLElement>(`[data-end="${CSS.escape(openedExt)}"]`);
      const box = document.querySelector<HTMLElement>('[data-app-scroll]');
      if (!el || !box) return;
      const r = el.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      if (r.top < b.top + 56 || r.bottom > b.bottom) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 300);
    return () => clearTimeout(t);
    // Again whenever the results change: the rows re-flow (and the card's place with them).
  }, [openedExt, results]);

  useTokenRenewed(d.reconnect);
  if (gone)
    return (
      <div className="mx-auto max-w-xl space-y-3">
        <BackLink to={`/app/u/${encodeURIComponent(user)}/sites`} label="Sites" />
        <div className="rounded-xl border border-gray-200 bg-white p-4 text-sm dark:border-gray-800 dark:bg-gray-900">
          <p className="font-medium text-gray-900 dark:text-white">No such site: {site}</p>
          <p className="mt-1 text-gray-600 dark:text-gray-300">It may have been deleted. Choose a site from the list.</p>
        </div>
      </div>
    );

  return (
    // A phone's column; on a wider frame (the layout's container) the whole width, with side room.
    // A desktop's open sheet is a panel on the right (by the frame, as SheetDock): the map makes room for it on that side.
    <div className={`mx-auto max-w-xl pb-40 @2xl:max-w-none @2xl:pl-2 @7xl:pl-6 ${sheetTail || cardEnd ? '@2xl:pr-2 @6xl/frame:pr-[496px]' : '@2xl:pr-2 @7xl:pr-6'}`}>
      <SiteHeader user={user} site={site} tab="map" badge={<ConnBadge conn={d.conn} blocked={d.blocked} />} refresh={results} banner={!boxed} mine={myTails.length} />

      {error && !d.blocked && (
        <div className="mb-3">
          <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>
        </div>
      )}
      {/* Signed out is said by the banner or the box; this is for the other reasons it closed. */}
      {d.blocked !== 'signed_out' && <ConnProblem conn={d.conn} onReconnect={d.reconnect} />}

      {/* Your run while it goes (or why it failed); once done, the bottom bar's Results ready says it. */}
      {ownRun && (runGoing || runState === 'failed') && (
        <Link
          to={`${base}/runs/${encodeURIComponent(ownRun.run.id)}`}
          className="mb-3 flex items-center gap-2 rounded-xl border border-brand-300 bg-brand-50 px-4 py-2.5 text-sm hover:bg-brand-100 dark:border-brand-500/40 dark:bg-brand-500/10 dark:hover:bg-brand-500/20"
        >
          <b>Your run</b>
          <Badge tone={runState === 'failed' ? 'error' : 'brand'}>{runStateLabel(runState ?? '')}</Badge>
          <span className="ml-auto text-brand-600 dark:text-brand-400">Open →</span>
        </Link>
      )}

      {siteRec === null ? null : boxed ? (
        // No state to show (signed out, no server, not read yet): no board that would look empty.
        <BlockedBox user={user} loading={!d.blocked} />
      ) : ends.length === 0 ? (
        <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500 dark:border-gray-700">
          This site has no cable ends yet.
        </p>
      ) : (
        <>
          <SiteSummary show={show} setShow={setShow} counts={counts} />
          {mineOn && (
            <div className="mb-2.5 rounded-lg border border-brand-200 bg-brand-50 px-2.5 py-1 text-[11.5px] font-semibold text-brand-700 dark:border-brand-500/35 dark:bg-brand-500/15 dark:text-brand-300">
              Only your tails ({myTails.length}) and their heads ·{' '}
              <button type="button" onClick={() => setMine(false)} className="cursor-pointer underline">
                Show all
              </button>
            </div>
          )}
          <form
            className="mb-2.5 flex items-center gap-2"
            onSubmit={(ev) => {
              ev.preventDefault();
              doFind();
            }}
          >
            <input
              value={find}
              onChange={(ev) => {
                setFind(ev.target.value);
                setFindMiss(null);
              }}
              placeholder="Find a cable end, e.g. T-41"
              aria-label="Find a cable end by its name"
              className="min-w-0 flex-1 rounded-xl border-[1.5px] border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900 placeholder:text-gray-400 focus:border-brand-500 focus:outline-none dark:border-gray-600 dark:bg-gray-900 dark:text-white"
            />
            <button type="submit" className="shrink-0 cursor-pointer rounded-xl border-[1.5px] border-brand-500 bg-white px-3 py-1.5 text-sm font-semibold text-brand-600 hover:bg-brand-50 dark:bg-gray-900 dark:text-brand-300">
              Find
            </button>
          </form>
          {findMiss && (
            <p className="-mt-1 mb-2.5 text-[12.5px] text-gray-600 dark:text-gray-300">
              No cable end named “{findMiss}” on this site.
            </p>
          )}
        <SiteBoard
          ends={ends.filter(shows)}
          looks={looks}
          rowOf={rowOf}
          selected={sheetTail}
          selectedCard={sheetCard}
          flash={flash}
          onTail={(id) => openTail(id)}
          onCard={(id) => setOver('card', id)}
          devices={state?.devices ?? []}
          warnings={state?.warnings ?? []}
          watching={(state?.devices ?? []).filter((x) => x.watched).map((x) => x.device_id)}
          user={user}
          narrow={!!sheetTail || !!cardEnd}
          // Your tails here (none: no chip): the board shows only them while on.
          tailsRight={
            myTails.length > 0 && (
              <button
                type="button"
                onClick={() => setMine(!mineOn)}
                aria-pressed={mineOn}
                title={mineOn ? 'Showing only your tails: tap to show all' : 'Show only your tails and their heads'}
                className={[
                  'cursor-pointer rounded-full border-[1.5px] px-2 py-px text-[10.5px] font-semibold tracking-normal whitespace-nowrap',
                  mineOn
                    ? 'border-brand-600 bg-brand-600 text-white dark:border-brand-500 dark:bg-brand-500'
                    : 'border-brand-500 bg-white text-brand-600 dark:border-brand-400 dark:bg-transparent dark:text-brand-300',
                ].join(' ')}
              >
                {mineOn ? '✓ ' : ''}Mine · {myTails.length}
              </button>
            )
          }
        />
        </>
      )}
      <GeneralWarnings warnings={state?.warnings ?? []} />

      {/* No sheet over the Signed out / cannot reach box: nothing to show in it (full-3 #7). */}
      {sheetTail && !boxed && (
        // The tail's sheet over the map's bottom: the map stays as it is behind it, no dim backdrop.
        // `app-bar`: the page's bottom bar while it is open, so floating buttons sit above it, not on its buttons.
        <SheetDock onClose={() => openTail(null)}>
          <TailSheet
            site={site}
            tailId={sheetTail}
            runId={sheetRun}
            onClose={() => openTail(null)}
            onNext={next ? () => openTail(next.cable_end.id) : undefined}
            nextLabel={next ? `Next tail: ${next.cable_end.name}` : undefined}
            onChanged={loadResults}
          />
        </SheetDock>
      )}
      {cardEnd && !boxed && (
        <SheetDock onClose={() => setOver('card', null)}>
          <EndSheet
            name={cardEnd.name}
            side={cardEnd.side}
            id={cardEnd.end?.id ?? cardEnd.kept?.id ?? null}
            row={rowOf.get(cardEnd.id)}
            rows={results}
            end={cardEnd.end}
            kept={!!cardEnd.kept}
            keptAt={cardEnd.kept?.device_left_at ? dayTime(cardEnd.kept.device_left_at) : null}
            user={user}
            onOpenTail={(id) => openTail(id)}
            onClose={() => setOver('card', null)}
          />
        </SheetDock>
      )}
      {measuring && !sheetTail && <StartSheet onClose={() => setOver('measure', null)} />}
      {installing && !sheetTail && <InstallOverlay />}
      <BottomBar
        hidden={!!sheetTail || !!cardEnd || measuring || installing}
        top={
          <>
            {ownRun && runState === 'done' && !resultsSeen(ownRun.run.id) && (
              // Your run ended while you were here (or elsewhere on the site): its results, one tap away.
              <Link
                to={`${base}/runs/${encodeURIComponent(ownRun.run.id)}`}
                onClick={() => markResultsSeen(ownRun.run.id)}
                className="mb-2 flex items-center rounded-xl bg-success-600 px-3.5 py-3 text-base font-semibold text-white hover:bg-success-700"
              >
                ✓ Your run is done
                <span className="ml-auto">Results ready ›</span>
              </Link>
            )}
            {settle.length > 0 && (
              // Yours to settle, across every run: the list (H), one after another from there.
              <Link to={`${base}/settle`} className={`mb-2 ${settleRowClass}`}>
                <SettleWords n={settle.length} />
              </Link>
            )}
            {!runGoing && otherRun && (
              // Someone else measures (or waits to): Measure still works, it queues behind them.
              <div className="mb-1.5 flex items-center justify-center gap-1.5 text-xs font-medium text-brand-700 dark:text-brand-300">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-brand-500" />
                {otherRun}
              </div>
            )}
          </>
        }
        // The two flows, always in the same place: install a device, or measure (again).
        secondary={{ label: '＋ Install', to: `${base}/install` }}
        primary={
          runGoing && ownRun
            ? { label: runState === 'queued' ? 'Queued ›' : 'Measuring ›', to: `${base}/runs/${encodeURIComponent(ownRun.run.id)}` }
            : {
                label: `▶ Measure${mine.length ? ` · ${mine.length}` : ''}${ahead > 0 ? ` · queue ${ordinal(ahead + 1)}` : ''}`,
                onClick: () => setOver('measure', '1'),
                // No tail of theirs here: nothing to measure (its sheet could only say so), so it
                // looks and is disabled, with the reason under it (Q-07).
                disabled: !!state && mine.length === 0,
              }
        }
        // No tail of yours at all, or yours have no device on them now (their results kept).
        note={
          mine.length === 0 && !runGoing && state
            ? myTails.length > 0
              ? 'Put a device on one of your tails first: then the test can start.'
              : 'Install a tail first: then the test can start.'
            : undefined
        }
      />
    </div>
  );
}

/** A cable end on the board: a terminal of the site, and the app's cable end there (if installed). */
/** An end's number of wires: its cable's phases, else its terminal's channels. */
const phasesOf = (e: BoardEnd) => e.end?.phases ?? e.kept?.phases ?? e.channels;

interface BoardEnd {
  id: string;
  name: string;
  side: 'head' | 'tail';
  channels: number;
  end: CableEnd | null;
  /** No device on it now, but known (its device was taken off): its result stays. */
  kept?: EndWithoutDevice | null;
}

/**
 * The site's terminals, each with its cable end if a device is on it, or the known end whose device
 * was taken off (`kept`: it and its result stay, cable-end-persist); cable ends typed in the app (no
 * terminal) too.
 */
function board(site: Site | null, cableEnds: CableEnd[], withoutDevice: EndWithoutDevice[]): BoardEnd[] {
  const byExt = new Map(cableEnds.map((c) => [c.external_id, c]));
  const keptByExt = new Map(withoutDevice.map((c) => [c.external_id, c]));
  const out: BoardEnd[] = (site?.terminals ?? []).map((t) => {
    const end = byExt.get(t.id) ?? null;
    return { id: t.id, name: t.name || t.id, side: t.side, channels: t.channels, end, kept: end ? null : (keptByExt.get(t.id) ?? null) };
  });
  for (const c of cableEnds) if (!out.some((e) => e.id === c.external_id)) out.push({ id: c.external_id, name: c.name, side: c.side, channels: c.channels.length, end: c });
  for (const c of withoutDevice) if (!out.some((e) => e.id === c.external_id)) out.push({ id: c.external_id, name: c.name, side: c.side, channels: c.phases ?? 1, end: null, kept: c });
  return out.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
}

/** What the board shows: everything, or the tails of one state (cannot tell and phases unclear together: ≈). */
type Show = 'all' | TailKey;

/** Why a run could not use an end's recording, in a word or two (a head's chip, a tail's note). */
const NO_READING: Record<string, string> = { no_current: 'No current', clipped: 'Above CT range', capture_missing: 'No recording' };

/** What the board draws for a tail. */
type Draw =
  | { kind: 'cable'; head: string; status: Status; pairs: number[][] | null; person?: boolean }
  | { kind: 'cands'; heads: string[]; k: 'cannot_tell' | 'phases_unclear' }
  | { kind: 'edge'; k: LineKey; stub: boolean };

/** A tail as the board shows it: its chip (a status, or where its result went), what is drawn, a note, a grey card. */
interface Look {
  status: Status | null;
  gone: LineKey | null;
  /** Replaced, but drawn by its status (its suggestion still stands): the "Replaced later" tag beside the chip. */
  later?: LineKey | null;
  /** After the status, why (P3): "no current", "recording missing", "2 heads look the same". */
  detail?: string;
  draw: Draw | null;
  note?: ReactNode;
  grey: boolean;
  /** Its device was taken off; its result stays (the card's dashed "no device now" slot). */
  noDevice?: boolean;
}

/**
 * A tail's look, from its row of the results (what stands for it now), with the shared line rule:
 * a head found is a solid line in the channels' colours (green ✓ matched, blue ? to confirm, red !
 * conflict); phases unclear on one head an orange dashed line card to card; cannot tell a stub, the
 * heads named on the card (their dashed lines only while the tail is selected); no head a grey ✕ by
 * the card; not connected and not tested grey cards.
 */
function lookOf(e: BoardEnd, r: ResultRow | undefined): Look {
  // No device on it now: a known end with a result is drawn by it (line and chip), the dashed slot
  // saying so; with none, as an end never installed.
  if (!e.end && !(e.kept && r && r.status !== 'untested')) return { status: null, gone: null, draw: null, grey: false };
  if (!e.end) return { ...lookOfRow(e, r), noDevice: true, grey: false };
  return lookOfRow(e, r);
}

function lookOfRow(e: BoardEnd, r: ResultRow | undefined): Look {
  if (!r || r.status === 'untested') return { status: 'not_tested', gone: null, draw: null, grey: true };
  const gone = goneKeyOfRow(r);
  if (gone) return { status: null, gone, draw: null, grey: false };
  // Replaced, its suggestion still standing (P2): as its status, with the tag.
  if (replacedLive(r)) return { ...lookOf(e, { ...r, replaced: false }), later: 'replaced' };
  const status = statusOfEnd(r.status, r.how, r.reason);
  // Settled, and its owner's newer run recorded it since (still to settle): said on the card (full-3 #3).
  // The server's newer_agrees: false, a newer run with another answer; true, the same (no news); absent
  // (an older server): any newer run not settled yet.
  const na = (r as ResultRow & { newer_agrees?: boolean | null }).newer_agrees;
  const newer = (na === undefined ? !!r.how && !!r.run_id && !!r.from_run_id && r.run_id !== r.from_run_id : na === false) ? '↻ Newer run to settle' : undefined;
  // Settled by a person's choice (decided), not by confirming a run's answer: said on the chip, marked on the line (A2).
  const decided = r.how === 'decided' && (status === 'matched' || status === 'not_connected') ? 'decided' : undefined;
  const cands = r.candidates.map((c) => c.external_id);
  const names = r.candidates.map((c) => c.name).join(' / ');
  switch (status) {
    case 'matched':
    case 'to_confirm':
    case 'conflict':
      return r.matched_end
        ? { status, detail: decided, gone: null, draw: { kind: 'cable', head: r.matched_end.external_id, status, pairs: wirePairs(r), person: !!decided }, note: newer, grey: false }
        : { status, detail: decided, gone: null, draw: null, note: newer, grey: false };
    case 'phases_unclear':
      // On one head: that cable, orange dashed (which phase goes where is not known). On several: as cannot tell.
      return cands.length === 1
        ? { status, gone: null, draw: { kind: 'cable', head: cands[0], status, pairs: null }, grey: false }
        : { status, gone: null, draw: { kind: 'cands', heads: cands, k: 'phases_unclear' }, note: cands.length ? `${names} ?` : undefined, grey: false };
    case 'cannot_tell':
      // With no head to draw (no usable reading): no stub, as if a line were still to come. The chip says
      // only the status; the card's note line says why (the candidates, or the reading's reason), and the
      // sheet's chip says it in full.
      return cands.length
        ? { status, gone: null, draw: { kind: 'cands', heads: cands, k: 'cannot_tell' }, note: `${names} ?`, grey: false }
        : { status, gone: null, draw: null, note: readingReason(r.reason)?.short, grey: false };
    case 'no_head': {
      // S-1: a head with its shape was off only on size: named on the chip; still no line.
      const sm = sizeMismatchOf(r.size_mismatch);
      const size = sm ? sizeWords(r.cable_end.name, e.channels || 1, sm, { score: false }) : null;
      return { status, detail: size?.short, gone: null, draw: { kind: 'edge', k: 'no_head', stub: false }, grey: false };
    }
    case 'not_connected':
      return { status, detail: decided, gone: null, draw: null, note: newer, grey: true };
    default:
      // Not tested: the chip says only the status, the note line why (the sheet's chip says it in full).
      return { status, gone: null, draw: null, note: readingReason(r.reason)?.short, grey: status === 'not_tested' };
  }
}

/** The board's filter as the summary names it (uninstalled: not_installed), and back. */
const keyOfShow = (k: Show): SummaryKey | null => (k === 'all' ? null : k === 'uninstalled' ? 'not_installed' : k);
const showOfKey = (k: SummaryKey | null): Show => (k == null ? 'all' : k === 'not_installed' ? 'uninstalled' : k);

/**
 * The whole site at a glance, everyone's tails: the shared summary (big N / M mapped, a bar, a chip
 * per state). A tap on a chip shows only those on the board; again, all of them.
 */
function SiteSummary({ show, setShow, counts }: { show: Show; setShow: (k: Show) => void; counts: Map<Show, number> }) {
  const c: Partial<Record<SummaryKey, number>> = {};
  for (const [k, v] of counts) {
    const key = keyOfShow(k);
    if (key) c[key] = v;
  }
  return (
    <div className="mb-3 rounded-2xl border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-900">
      <StatusSummary
        counts={c}
        shown={keyOfShow(show)}
        onShow={(k) => setShow(showOfKey(k))}
        rule
        right={
          show !== 'all' ? (
            <button type="button" onClick={() => setShow('all')} className="cursor-pointer text-[12.5px] font-semibold text-brand-600 dark:text-brand-400">
              Show all
            </button>
          ) : (
            <LegendLink by="wire" />
          )
        }
      />
    </div>
  );
}

/** Where a tail stands in its head's rows: the line first (matched, to confirm, conflict), then those it could be on. */
const ROW_ORDER: Partial<Record<Status, number>> = { matched: 0, to_confirm: 1, conflict: 2, phases_unclear: 3, cannot_tell: 4 };

/**
 * The board's rows (2026-12-11): heads in name order, each with its tails beside it. A tail sits by the
 * head its line goes to (matched, to confirm, conflict, phases unclear on one head), else by the first
 * head it could be on (cannot tell, phases unclear between several); a second tail on one head takes the
 * next row, the head's side left empty. A head with no tail of its own that a tail could be on sits
 * right under that tail's row. Other heads with no tail and tails with no head go after them, each side
 * in name order ("Not on a line").
 */
export function rowsOf(heads: BoardEnd[], tails: BoardEnd[], looks: Map<string, Look>): { rows: { head: BoardEnd | null; tail: BoardEnd | null }[]; restHeads: BoardEnd[]; restTails: BoardEnd[] } {
  const byHead = new Map<string, { t: BoardEnd; k: number }[]>(heads.map((h) => [h.id, []]));
  const rest: BoardEnd[] = [];
  for (const t of tails) {
    const l = looks.get(t.id);
    const d = l?.draw;
    const h = d?.kind === 'cable' ? d.head : d?.kind === 'cands' ? d.heads.find((x) => byHead.has(x)) : undefined;
    if (h && byHead.has(h)) byHead.get(h)!.push({ t, k: ROW_ORDER[l?.status ?? 'cannot_tell'] ?? 5 });
    else rest.push(t);
  }
  const rows: { head: BoardEnd | null; tail: BoardEnd | null }[] = [];
  const alone = new Map(heads.filter((h) => !byHead.get(h.id)!.length).map((h) => [h.id, h]));
  // A head with no tail of its own that a tail could be on (its other candidates): right under that
  // tail's row, so the dashed lines to it stay short (QA-50 T-11 → H-12).
  const under = (t: BoardEnd) => {
    const d = looks.get(t.id)?.draw;
    for (const id of d?.kind === 'cands' ? d.heads : []) {
      const h = alone.get(id);
      if (!h) continue;
      alone.delete(id);
      rows.push({ head: h, tail: null });
    }
  };
  for (const h of heads) {
    const ts = byHead.get(h.id)!.sort((a, b) => a.k - b.k);
    ts.forEach(({ t }, i) => {
      rows.push({ head: i === 0 ? h : null, tail: t });
      under(t);
    });
  }
  const restHeads = heads.filter((h) => alone.has(h.id));
  return { rows, restHeads, restTails: rest };
}

function SiteBoard({
  ends,
  looks,
  rowOf,
  selected,
  selectedCard,
  flash,
  onTail,
  devices,
  warnings,
  watching,
  user,
  onCard,
  tailsRight,
  narrow = false,
}: {
  ends: BoardEnd[];
  looks: Map<string, Look>;
  /** The results by external id: heads too (a head the last run could not compare). */
  rowOf: Map<string, ResultRow>;
  /** The tail whose sheet is open (its cable end id). */
  selected: string | null;
  /** The card whose own sheet is open (a head, or a tail never installed: its external id). */
  selectedCard: string | null;
  /** A cable end just installed (its external id): ringed and scrolled into view. */
  flash: string | null;
  /** Open a tested tail's sheet. */
  onTail: (id: string) => void;
  devices: DeviceView[];
  warnings: Issue[];
  /** Devices someone watches (`watched`). */
  watching: string[];
  user: string;
  /** Open the sheet of a card with no tail sheet: a head, or a tail never installed (its external id). */
  onCard: (id: string) => void;
  /** At the right of the Tails title: the Mine chip. */
  tailsRight?: ReactNode;
  /** A sheet is open: on a desktop it is a panel on the right, so the line gap shrinks and both columns stay in sight. */
  narrow?: boolean;
}) {
  const heads = ends.filter((e) => e.side === 'head');
  const tails = ends.filter((e) => e.side === 'tail');
  const headIds = new Set(heads.map((h) => h.id));
  const cables = tails.flatMap((t) => {
    const d = looks.get(t.id)?.draw;
    if (d?.kind !== 'cable' || !headIds.has(d.head)) return [];
    const h = heads.find((x) => x.id === d.head);
    return [{ head: d.head, tail: t.id, tailId: t.end?.id ?? t.kept?.id ?? null, status: d.status, person: !!d.person, pairs: d.status === 'phases_unclear' ? null : fillPairs(d.pairs, h ? phasesOf(h) : 0, phasesOf(t)) }];
  });
  // By the cable's wires (L1…), as the result keeps them: they outlive the devices.
  const linked = linkedChannels(cables);
  const wiresOf = (e: BoardEnd) => wireRows(phasesOf(e), linked.get(e.id) ?? []);
  const sel = tails.find((t) => (t.end ?? t.kept)?.id === selected);
  // Each tail beside its head (rowsOf): the head the line goes to, else the first it could be on.
  const { rows: boardRows, restHeads, restTails } = useMemo(() => rowsOf(heads, tails, looks), [heads, tails, looks]);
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
  useLayoutEffect(measure, [measure, ends, looks, devices, selected, selectedCard]);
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
    // Every card opens its sheet: a tail the app knows its tail sheet; a head, or a tail never installed, its
    // own (EndSheet). A device is changed only from the site page's + Install (one way in).
    const endId = e.end?.id ?? e.kept?.id ?? null;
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
        later={l?.later ?? null}
        statusDetail={l?.detail}
        note={l?.note}
        faded={!!l?.grey}
        // Its sheet is open: by its cable end, with a device on it or kept with none (QA-50 T-41).
        selected={(!!endId && endId === selected) || e.id === selectedCard || e.id === flash}
        ringed={ringed.has(e.id)}
        noReading={hr && hr.status === 'inconclusive' ? (NO_READING[hr.reason ?? ''] ?? null) : null}
        issues={warnings.filter((w) => w.device_id && w.device_id === e.end?.device_id)}
        live={!!e.end && watching.includes(e.end.device_id)}
        linked={linked.get(e.id)}
        wires={wiresOf(e)}
        phases={e.end?.phases ?? e.kept?.phases ?? null}
        // No "+ Install" on the cards: a device goes on with the site page's + Install (the one way in).
        // Its device was taken off, it stays (a head too: its wires keep their lines; QA-50 #8).
        kept={(e.side === 'head' ? !!e.kept : l?.noDevice) ? { at: e.kept?.device_left_at ? dayTime(e.kept.device_left_at) : null } : undefined}
        owner={e.side === 'tail' ? (rowOf.get(e.id)?.cable_end.user ?? e.end?.user ?? null) : undefined}
        onClick={e.side === 'tail' && endId ? () => onTail(endId) : () => onCard(e.id)}
      />
    );
  };

  return (
    <div>
      {/* A phone: two columns and a 48 px gap. Wider: cards up to 420 px, the gap for the lines grows
          with the screen (so they spread out), the whole centred. With the desktop's side panel open: a
          smaller gap, so both columns keep their cards (≥ 240 px) left of the panel. */}
      <div
        ref={boardRef}
        className={[
          'relative grid grid-cols-[minmax(0,1fr)_48px_minmax(0,1fr)] items-start @2xl:grid-cols-[minmax(0,420px)_clamp(90px,25cqw,420px)_minmax(0,420px)] @2xl:justify-center',
          narrow ? '@6xl/frame:grid-cols-[minmax(240px,420px)_clamp(48px,10cqw,160px)_minmax(240px,420px)]' : '',
        ].join(' ')}
      >
        <svg className="pointer-events-none absolute inset-0 overflow-visible" width={geo.w} height={geo.h}>
          {cables.map((l) => (
            <CableLines
              key={`${l.head}-${l.tail}`}
              at={geo.at}
              head={l.head}
              tail={l.tail}
              pairs={l.pairs}
              status={l.status}
              person={l.person}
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
        <ColumnTitle>Heads</ColumnTitle>
        <div />
        <ColumnTitle right={tailsRight}>Tails</ColumnTitle>
        {/* One row a cable: the head left, its tail right; a second tail on one head (a conflict, a
            candidate) under it, nothing where the head would be. */}
        {boardRows.map((r, i) => (
          <Fragment key={`${r.head?.id ?? ''}:${r.tail?.id ?? ''}:${i}`}>
            {/* A second tail on one head: plain space here (its line from the head above says where it belongs). */}
            {r.head ? block(r.head) : <div />}
            <div />
            {/* A candidate-only head (under the tail it could be on) has no tail of its own: nothing here. */}
            {r.tail ? block(r.tail) : <div />}
          </Fragment>
        ))}
        {(restHeads.length > 0 || restTails.length > 0) && (
          <>
            {/* Not on a line: each side in name order, not side by side (they have nothing to do with each other). */}
            <p className="col-span-3 mt-2 mb-2.5 rounded-lg bg-gray-100 px-2.5 py-1.5 text-[11.5px] font-semibold text-gray-600 dark:bg-gray-800 dark:text-gray-300">
              Not on a line · heads with no tail · tails with no head
            </p>
            <div>{restHeads.map(block)}</div>
            <div />
            <div>{restTails.map(block)}</div>
          </>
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
  if (conn.kind === 'open') return <LivePill />;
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
    token_expired: 'Signed out: sign in again.',
    sim_no_token: 'Signed out: sign in again.',
    user_mismatch: 'Signed in as another user: sign in again.',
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


