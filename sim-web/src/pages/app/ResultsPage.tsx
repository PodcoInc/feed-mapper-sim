import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { appApi, type CableEnd, type DeviceView, type EndStatus, type ResultRow } from '../../api/app';
import { CableEndCard, CableLines, ColumnTitle, EndPill, EndWire, fillPairs, linkedChannels, measureBoard, OwnerTag } from '../../app/CableEndCard';
import { ChannelPairs } from '../../app/ChannelPairs';
import { useSite } from '../../app/SiteLayout';
import { appErrorNode } from '../../app/ErrorText';
import { Explain } from '../../app/ExplainBox';
import { explainReason } from '../../app/explain';
import { appBase, runShort, when, who } from '../../app/results';
import { SiteHeader } from '../../app/SiteHeader';
import { STATUS, STATUS_ORDER, StatusChip, statusOfEnd, type Status } from '../../app/StatusChip';
import { useTokenRenewed } from '../../app/UserBar';
import { GoneChip, goneKeyOfRow, LegendLink } from '../../app/lineStates';
import { ErrorBanner, Spinner, Toggle } from '../../components/ui';

/** The kinds of result a tail can have: the 8 words of every page, in their order. */
const GROUPS: { status: Status; label: string; color: string }[] = STATUS_ORDER.map((st) => ({ status: st, label: STATUS[st].label, color: STATUS[st].color }));
/** A row's status word, as every page says it. */
const statusOf = (r: ResultRow): Status => statusOfEnd(r.status, r.how, r.reason);
/** Not right, replaced or cleared, with nothing of its own standing: grey, where it went (card and row alike). */
const goneOf = (r: ResultRow) => ((r.rejected && r.status === 'no_match' && !r.how) || r.status === 'untested' ? goneKeyOfRow(r) : null);
const LINE: Partial<Record<EndStatus, { color: string; dash?: string }>> = {
  matched: { color: STATUS.matched.color },
  suggested: { color: STATUS.to_confirm.color, dash: '5 4' },
  conflict: { color: STATUS.conflict.color },
};

/**
 * GET /domains/{id}/results as a picture: heads on the left, tails on the right, a line for each
 * tail joined to a head, coloured by how it stands. The bar on top counts the tails by result and
 * filters them. Tap a tail: its result, what can be done with it, and its history, from below.
 */
export default function ResultsPage() {
  const { user = '', site = '' } = useParams();
  const api = useMemo(() => appApi(user), [user]);
  const [mine, setMine] = useState(false);
  const [list, setList] = useState<ResultRow[] | null>(null);
  const [cableEnds, setCableEnds] = useState<CableEnd[]>([]);
  // A plain sentence, the code under Details (appErrorNode), or a sentence of the page's own.
  const [error, setError] = useState<ReactNode>(null);
  const [only, setOnly] = useState<Status | null>(null);
  // The tail picked on the board or in the list: its block opened and lit.
  const [picked, setPicked] = useState<string | null>(null);
  // The site's live state (devices online, their currents), from its layout.
  const site_ = useSite();

  const load = useCallback(async () => {
    try {
      setList((await api.results(site, { user: mine ? user : undefined })).ends);
      setError(null);
    } catch (e) {
      setError(appErrorNode(e));
    }
  }, [api, site, user, mine]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    api
      .domain(site)
      .then((s) => setCableEnds(s.cable_ends))
      .catch(() => setCableEnds([]));
  }, [api, site]);

  const byId = (a: ResultRow, b: ResultRow) => a.cable_end.external_id.localeCompare(b.cable_end.external_id, undefined, { numeric: true });
  const heads = (list ?? []).filter((r) => r.cable_end.side === 'head').sort(byId);
  const allTails = (list ?? []).filter((r) => r.cable_end.side === 'tail').sort(byId);
  const tails = allTails.filter((r) => !only || statusOf(r) === only);
  const count = (s: Status) => allTails.filter((r) => statusOf(r) === s).length;

  useTokenRenewed(load);
  return (
    <div className="mx-auto max-w-xl pb-16">
      <SiteHeader user={user} site={site} tab="results" refresh={list} />
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {!list && !error && <Spinner />}
      {list && (
        <>
          <div className="mb-3 rounded-xl bg-white px-3.5 py-2.5 shadow-sm dark:bg-gray-800/70">
            <div className="flex items-center gap-2">
              <b className="text-lg">{count('matched')}</b>
              <span className="text-xs text-gray-500 dark:text-gray-400">
                / {allTails.length} tail{allTails.length === 1 ? '' : 's'} matched
              </span>
              <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
                Only mine
                <Toggle on={mine} onChange={setMine} label="Only my tails (and their heads)" />
              </label>
            </div>
            {allTails.length > 0 && (
              <div className="my-2 flex h-2 gap-0.5 overflow-hidden rounded-full">
                {GROUPS.filter((g) => count(g.status) > 0).map((g) => (
                  // One group picked: the others turn grey.
                  <span
                    key={g.status}
                    className={only && only !== g.status ? 'bg-gray-300 dark:bg-gray-600' : ''}
                    style={{ flex: count(g.status), background: only && only !== g.status ? undefined : g.color }}
                  />
                ))}
              </div>
            )}
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
              {GROUPS.filter((g) => count(g.status) > 0).map((g) => (
                <button
                  key={g.status}
                  type="button"
                  onClick={() => setOnly(only === g.status ? null : g.status)}
                  className={['flex cursor-pointer items-center gap-1', only === g.status ? 'font-semibold text-gray-900 dark:text-white' : 'text-gray-500 dark:text-gray-400'].join(' ')}
                  title={only === g.status ? 'Show every tail' : `Only ${g.label.toLowerCase()}`}
                >
                  <span className="h-2 w-2 rounded-sm" style={{ background: g.color }} />
                  {g.label} {count(g.status)}
                </button>
              ))}
              {only && (
                <button type="button" className="cursor-pointer text-brand-600 hover:underline dark:text-brand-400" onClick={() => setOnly(null)}>
                  show all
                </button>
              )}
            </div>
          </div>
          {heads.length + allTails.length === 0 ? (
            <p className="py-6 text-center text-sm text-gray-500">No cable ends have a device yet.</p>
          ) : (
            <>
              <Board
                heads={heads}
                tails={tails}
                cableEnds={site_.state?.cable_ends ?? cableEnds}
                devices={site_.state?.devices ?? []}
                user={user}
                selected={picked}
                onOpen={(id) => {
                  // To its block in the list below, opened.
                  setPicked(id);
                  document.getElementById(`res-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }}
              />
              <ResultList tails={tails} user={user} base={appBase(user, site)} picked={picked} onPick={setPicked} />
            </>
          )}
        </>
      )}
    </div>
  );
}




/** The heads and the tails, and a line per tail joined to a head (measured from the cards). */
function Board({
  heads,
  tails,
  cableEnds,
  devices,
  user,
  selected,
  onOpen,
}: {
  heads: ResultRow[];
  tails: ResultRow[];
  cableEnds: CableEnd[];
  devices: DeviceView[];
  user: string;
  selected: string | null;
  onOpen: (id: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<{ w: number; h: number; at: Map<string, DOMRect> }>({ w: 0, h: 0, at: new Map() });
  const measure = useCallback(() => {
    const b = ref.current;
    if (!b) return;
    const r0 = b.getBoundingClientRect();
    setGeo({ w: r0.width, h: r0.height, at: measureBoard(b) });
  }, []);
  useLayoutEffect(measure, [measure, heads, tails]);
  useEffect(() => {
    const b = ref.current;
    if (!b) return;
    const ro = new ResizeObserver(measure);
    ro.observe(b);
    return () => ro.disconnect();
  }, [measure]);

  const end = (id: string) => cableEnds.find((c) => c.id === id);
  const dev = (id: string) => devices.find((d) => d.device_id === end(id)?.device_id);
  const lines = tails.flatMap((t) =>
    t.matched_end && LINE[t.status] ? [{ t, head: t.matched_end.id, pairs: fillPairs(t.channel_pairs, end(t.matched_end.id)?.channels, end(t.cable_end.id)?.channels) }] : [],
  );
  const linked = linkedChannels(lines.map(({ t, head, pairs }) => ({ head, tail: t.cable_end.id, pairs })));
  return (
    <div>
      {/* What the lines mean: the legend a tap away, at the board's top right. */}
      <div className="mb-1 flex justify-end">
        <LegendLink />
      </div>
      <div ref={ref} className="relative grid grid-cols-[minmax(0,1fr)_56px_minmax(0,1fr)]">
        <svg className="pointer-events-none absolute inset-0 overflow-visible" width={geo.w} height={geo.h}>
          {lines.map(({ t, head, pairs }) => (
            <CableLines key={t.cable_end.id} at={geo.at} head={head} tail={t.cable_end.id} pairs={pairs} status={statusOf(t)} />
          ))}
        </svg>
        <div>
          <ColumnTitle>Heads</ColumnTitle>
          {heads.map((r) => (
            <CableEndCard
              key={r.cable_end.id}
              id={r.cable_end.id}
              side="head"
              name={r.cable_end.name}
              end={end(r.cable_end.id)}
              device={dev(r.cable_end.id)}
              user={user}
              linked={linked.get(r.cable_end.id)}
            />
          ))}
        </div>
        <div />
        <div>
          <ColumnTitle>Tails</ColumnTitle>
          {tails.map((r) => (
            <CableEndCard
              key={r.cable_end.id}
              id={r.cable_end.id}
              side="tail"
              name={r.cable_end.name}
              end={end(r.cable_end.id)}
              device={dev(r.cable_end.id)}
              user={user}
              linked={linked.get(r.cable_end.id)}
              status={statusOf(r)}
              gone={goneOf(r)}
              selected={selected === r.cable_end.id}
              faded={r.status === 'untested'}
              onClick={() => onOpen(r.cable_end.id)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Each tail's result, as the run behind it measured it: tail → head and its status; a row a channel
 * pair (both currents, accuracy); who settled it. Tapping a block opens its r, nrmse and h/t, and its
 * run. A tail that waits has "Settle ›" to its run's page for it.
 */
function ResultList({ tails, user, base, picked, onPick }: { tails: ResultRow[]; user: string; base: string; picked: string | null; onPick: (id: string | null) => void }) {
  if (!tails.length) return null;
  return (
    <div className="mt-4 space-y-2">
      <div>
        <div className="flex items-baseline gap-2">
          <span className="text-sm font-semibold text-gray-800 dark:text-gray-100">What each result is based on</span>
          <span className="text-[11px] text-gray-400 dark:text-gray-500">tap a tail above to find it</span>
        </div>
        <div className="text-[11px] text-gray-500 dark:text-gray-400">Currents and scores measured by the run each result came from</div>
      </div>
      {tails.map((r) => {
        const open = picked === r.cable_end.id;
        const st = statusOf(r);
        // Marked not right by its owner: no head, and what to do next.
        const notRight = r.rejected && r.status === 'no_match' && !r.how;
        const gone = goneOf(r);
        // Yours and waiting: settle it on its run (only a tail's owner settles it).
        const waits = (r.status === 'suggested' || r.status === 'inconclusive' || r.status === 'conflict') && r.run_id && r.cable_end.user?.id === user;
        const map = (r.channel_map ?? []).filter((p) => typeof p.r === 'number');
        // Why the run left it without a head, and what to do, as its card says it (no numbers here:
        // its run's page has them, through Settle ›).
        const why =
          r.status === 'inconclusive' || (r.status === 'conflict' && r.reason)
            ? explainReason(r.reason, { candidates: r.candidates.map((c) => c.name), head: r.candidates[0]?.name })
            : null;
        return (
          <div
            key={r.cable_end.id}
            id={`res-${r.cable_end.id}`}
            role="button"
            tabIndex={0}
            onClick={() => onPick(open ? null : r.cable_end.id)}
            className={[
              'cursor-pointer rounded-xl border bg-white px-3 py-2 text-xs dark:bg-gray-800/70',
              open ? 'border-brand-400 ring-1 ring-brand-400' : 'border-gray-200 dark:border-gray-700',
              r.status === 'untested' ? 'border-dashed !bg-gray-50 dark:!bg-gray-800/40' : '',
            ].join(' ')}
          >
            <div className="flex items-center gap-1.5">
              {/* Head left, tail right, as on the board. */}
              {/* The head on the left; the line fills a set width, so the tails line up block to block. */}
              <span className="flex w-28 shrink-0 items-center gap-1.5">
                {r.matched_end ? (
                  <EndPill side="head" name={r.matched_end.name} />
                ) : (
                  <span className="truncate text-gray-500 dark:text-gray-400">
                    {r.status === 'untested'
                      ? 'not tested'
                      : r.status === 'inconclusive'
                        ? r.candidates?.length
                          ? `${r.candidates.map((c) => c.name).join(' / ')} ?`
                          : 'head ?'
                        : r.how
                          ? 'not connected'
                          : 'no head'}
                  </span>
                )}
                <EndWire status={st} ch={r.channel_pairs?.[0]?.[0]} className="min-w-3 flex-1" />
              </span>
              <EndPill side="tail" name={r.cable_end.name} />
              <span className="ml-auto" />
              {/* Whose tail: in the top right corner, as on the cards. */}
              <OwnerTag end={{ side: 'tail', user: r.cable_end.user }} user={user} />
            </div>
            {/* Who settled it and when; its status at the right, as on the cards. */}
            <div className="mt-1 flex items-center gap-2 text-[11px] text-gray-500 dark:text-gray-400">
              {/* Wrapped, not cut: who marked it and what to do are read in full at 390. */}
              <span className="min-w-0">
                {r.decided_by
                  ? `${r.how === 'decided' ? 'Decided' : 'Confirmed'} by ${who(r.decided_by)}${r.decided_by.id === user ? ' (you)' : ''} · ${when(r.decided_at)}`
                  : r.status === 'suggested'
                    ? 'Not confirmed yet'
                    : notRight
                      ? r.cable_end.user?.id === user
                        ? 'You marked its head not right: check the clamps, then run mapping again.'
                        : `${who(r.cable_end.user)} marked its head not right: ask ${who(r.cable_end.user)} to run mapping again.`
                      : r.replaced
                        ? r.cleared
                          ? 'Cleared in Feed Portal: run mapping again to check.'
                          : 'Replaced by someone else: tap it to see by whom, then run mapping again to check.'
                        : ''}
              </span>
              {/* One chip: its status, or (nothing of its own stands) where its result went. */}
              {gone ? (
                <GoneChip k={gone} className="ml-auto shrink-0 !px-2 !py-0 text-[10.5px]" />
              ) : (
                <StatusChip status={st} detail={r.how && r.how !== 'confirmed' ? r.how : undefined} className="ml-auto shrink-0 !px-2 !py-0 text-[10.5px]" />
              )}
              {notRight && r.cable_end.user?.id === user && (
                // What to do next: a new run, from the site.
                <Link to={base} onClick={(e) => e.stopPropagation()} className="shrink-0 rounded-full bg-brand-500 px-2.5 py-0.5 font-semibold text-white">
                  Run again ›
                </Link>
              )}
              {waits && (
                <Link
                  to={`${base}/tails/${r.cable_end.id}?run=${r.run_id}`}
                  onClick={(e) => e.stopPropagation()}
                  className="shrink-0 rounded-full bg-warning-500 px-2.5 py-0.5 font-semibold text-white"
                >
                  Settle ›
                </Link>
              )}
            </div>
            {why && (
              <div className="mt-1.5 rounded-lg bg-gray-50 px-2 py-1.5 dark:bg-white/5">
                <Explain x={why} tone="plain" />
              </div>
            )}
            {/* A row a channel pair: both currents at the run, and how alike. */}
            {map.length > 0 && (
              <div className="mt-1 grid grid-cols-[auto_1fr_auto] items-end gap-2 text-[10px] text-gray-400 dark:text-gray-500">
                {/* Where the numbers come from. */}
                <span className="text-[11px] text-gray-500 dark:text-gray-400">
                  {r.from_run_id ? (
                    <>
                      Measured by run{' '}
                      <Link to={`${base}/runs/${r.from_run_id}`} onClick={(e) => e.stopPropagation()} className="text-brand-600 hover:underline dark:text-brand-400">
                        {runShort(r.from_run_id)}
                      </Link>
                    </>
                  ) : (
                    'channels'
                  )}
                </span>
                <span className="text-right">head / tail A</span>
                <span className="w-14 text-right">accuracy</span>
              </div>
            )}
            {map.map((p) => (
              <div key={p.head.channel} className="mt-1 grid grid-cols-[auto_1fr_auto] items-center gap-2 font-mono text-[11px] text-gray-700 dark:text-gray-200">
                <ChannelPairs pairs={[[p.head.channel, p.tail.channel]]} />
                <span className="text-right">
                  {p.rms_head.toFixed(1)} / {p.rms_tail.toFixed(1)} A
                </span>
                <span className="w-14 text-right">{p.accuracy_pct.toFixed(1)}%</span>
              </div>
            ))}
            {map.length > 0 && (
              <div className="mt-1.5 rounded-lg bg-gray-50 px-2 py-1 font-mono text-[10.5px] text-gray-600 dark:bg-white/5 dark:text-gray-300">
                {map.map((p) => (
                  <div key={p.head.channel}>
                    ch{p.head.channel}→ch{p.tail.channel} · r {p.r.toFixed(3)} · nrmse {p.nrmse.toFixed(3)} · h/t {p.rms_tail > 0 ? (p.rms_head / p.rms_tail).toFixed(2) : '—'}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
