import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { appApi, appErrorText, type CableEnd, type EndResult, type EndStatus, type HistoryEntry, type ResultDetail, type ResultRow, type RunView } from '../../api/app';
import { endBox } from '../../app/cableEnd';
import { chColor } from '../../app/channels';
import { appBase, pairsText, who } from '../../app/results';
import { SiteHeader } from '../../app/SiteHeader';
import { TailCard } from '../../app/TailCard';
import { useTokenRenewed } from '../../app/UserBar';
import { ErrorBanner, Spinner, Toggle } from '../../components/ui';
import { HeadIcon, TailIcon } from '../site/Workspace';

/** The kinds of result a tail can have, in the summary's order, with their colours. */
const GROUPS: { status: EndStatus; label: string; bar: string; text: string }[] = [
  { status: 'matched', label: 'Matched', bar: 'bg-success-500', text: 'text-success-600 dark:text-success-400' },
  { status: 'suggested', label: 'To check', bar: 'bg-brand-400', text: 'text-brand-600 dark:text-brand-300' },
  { status: 'inconclusive', label: 'Cannot tell', bar: 'bg-warning-500', text: 'text-warning-600 dark:text-warning-400' },
  { status: 'conflict', label: 'Conflict', bar: 'bg-error-500', text: 'text-error-600 dark:text-error-400' },
  { status: 'no_match', label: 'No head', bar: 'bg-gray-400', text: 'text-gray-500 dark:text-gray-400' },
  { status: 'untested', label: 'Not tested', bar: 'bg-gray-200 dark:bg-gray-700', text: 'text-gray-400' },
];
const LINE: Partial<Record<EndStatus, { color: string; dash?: string }>> = {
  matched: { color: 'var(--color-success-500)' },
  suggested: { color: 'var(--color-brand-400)', dash: '5 4' },
  conflict: { color: 'var(--color-error-500)' },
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
  const [error, setError] = useState<string | null>(null);
  const [only, setOnly] = useState<EndStatus | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setList((await api.results(site, { user: mine ? user : undefined })).ends);
      setError(null);
    } catch (e) {
      setError(appErrorText(e));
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
  const tails = allTails.filter((r) => !only || r.status === only);
  const count = (s: EndStatus) => allTails.filter((r) => r.status === s).length;
  const row = open ? allTails.find((r) => r.cable_end.id === open) : undefined;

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
                Mine only
                <Toggle on={mine} onChange={setMine} label="Only my tails (and their heads)" />
              </label>
            </div>
            {allTails.length > 0 && (
              <div className="my-2 flex h-2 gap-0.5 overflow-hidden rounded-full">
                {GROUPS.filter((g) => count(g.status) > 0).map((g) => (
                  <span key={g.status} className={[g.bar, only && only !== g.status ? 'opacity-25' : ''].join(' ')} style={{ flex: count(g.status) }} />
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
                  <span className={['h-2 w-2 rounded-sm', g.bar].join(' ')} />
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
            <Board heads={heads} tails={tails} cableEnds={cableEnds} user={user} selected={open} onOpen={setOpen} />
          )}
        </>
      )}
      {row && (
        <Sheet
          key={row.cable_end.id}
          row={row}
          api={api}
          site={site}
          user={user}
          cableEnds={cableEnds}
          onClose={() => setOpen(null)}
          onChanged={() => void load()}
        />
      )}
    </div>
  );
}

/** "1·2·3" when each head channel goes with the same tail channel, else "1→2, 2→1". */
const pairsLabel = (p: number[][] | null) => (!p || p.length < 2 ? null : p.every(([h, t]) => h === t) ? p.map(([h]) => h).join('·') : pairsText(p));

function tailLine(r: ResultRow, user: string): string {
  const owner = r.cable_end.user ? (r.cable_end.user.id === user ? 'yours' : who(r.cable_end.user)) : '';
  const what: Record<EndStatus, string> = {
    matched: r.how ?? 'matched',
    suggested: `${r.matched_end?.name ?? ''} ?`,
    conflict: `${r.matched_end?.name ?? ''} · conflict`,
    inconclusive: 'cannot tell',
    no_match: r.how ? 'not connected' : 'no head found',
    untested: 'not tested',
  };
  return [owner, what[r.status]].filter(Boolean).join(' · ');
}

function Mark({ s }: { s: EndStatus }) {
  const m: Record<EndStatus, [string, string]> = {
    matched: ['✓', 'bg-success-500/20 text-success-600 dark:text-success-400'],
    suggested: ['to check', 'bg-brand-500/20 text-brand-600 dark:text-brand-300'],
    conflict: ['conflict', 'bg-error-500/20 text-error-600 dark:text-error-400'],
    inconclusive: ['cannot tell', 'bg-warning-500/20 text-warning-600 dark:text-warning-400'],
    no_match: ['✕', 'bg-gray-500/20 text-gray-500 dark:text-gray-400'],
    untested: ['–', 'bg-gray-500/10 text-gray-400'],
  };
  return <span className={['ml-auto shrink-0 rounded-full px-1.5 text-[10px] font-semibold', m[s][1]].join(' ')}>{m[s][0]}</span>;
}

/** The heads and the tails, and a line per tail joined to a head (measured from the cards). */
function Board({
  heads,
  tails,
  cableEnds,
  user,
  selected,
  onOpen,
}: {
  heads: ResultRow[];
  tails: ResultRow[];
  cableEnds: CableEnd[];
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
    const at = new Map<string, DOMRect>();
    b.querySelectorAll<HTMLElement>('[data-end]').forEach((el) => {
      const r = el.getBoundingClientRect();
      at.set(el.dataset.end!, new DOMRect(r.left - r0.left, r.top - r0.top, r.width, r.height));
    });
    setGeo({ w: r0.width, h: r0.height, at });
  }, []);
  useLayoutEffect(measure, [measure, heads, tails]);
  useEffect(() => {
    const b = ref.current;
    if (!b) return;
    const ro = new ResizeObserver(measure);
    ro.observe(b);
    return () => ro.disconnect();
  }, [measure]);

  const chans = (id: string) => cableEnds.find((c) => c.id === id)?.channels.length;
  const lines = tails.flatMap((t) => (t.matched_end && LINE[t.status] ? [{ t, head: t.matched_end.id }] : []));
  const title = 'mb-2 text-[11px] font-semibold tracking-wide text-gray-500 uppercase dark:text-gray-400';
  return (
    <div>
      <div ref={ref} className="relative grid grid-cols-[minmax(0,1fr)_56px_minmax(0,1fr)]">
        <svg className="pointer-events-none absolute inset-0 overflow-visible" width={geo.w} height={geo.h}>
          {lines.map(({ t, head }) => {
            const h = geo.at.get(head);
            const e = geo.at.get(t.cable_end.id);
            if (!h || !e) return null;
            const y1 = h.top + h.height / 2;
            const y2 = e.top + e.height / 2;
            const st = LINE[t.status]!;
            const label = pairsLabel(t.channel_pairs);
            const mx = (h.right + e.left) / 2;
            return (
              <g key={t.cable_end.id}>
                <path d={`M${h.right},${y1} C${mx},${y1} ${mx},${y2} ${e.left},${y2}`} fill="none" stroke={st.color} strokeWidth={2.2} strokeDasharray={st.dash} />
                {label && (
                  <g>
                    <rect x={mx - 20} y={(y1 + y2) / 2 - 8} width={40} height={16} rx={8} className="fill-gray-100 dark:fill-gray-950" stroke={st.color} />
                    <text x={mx} y={(y1 + y2) / 2 + 3.5} textAnchor="middle" fontSize={9} fill={st.color}>
                      {label}
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </svg>
        <div>
          <div className={title}>Heads</div>
          {heads.map((r) => (
            <div key={r.cable_end.id} data-end={r.cable_end.id} className={`mb-2.5 px-2.5 py-1.5 ${endBox('head')}`}>
              <div className="flex items-center gap-1.5">
                <HeadIcon />
                <b className="truncate text-sm">{r.cable_end.name}</b>
              </div>
              <div className="text-[11px] text-gray-500 dark:text-gray-400">{chans(r.cable_end.id) ? `${chans(r.cable_end.id)} ch` : 'head'}</div>
            </div>
          ))}
        </div>
        <div />
        <div>
          <div className={title}>Tails</div>
          {tails.map((r) => (
            <button
              key={r.cable_end.id}
              type="button"
              data-end={r.cable_end.id}
              onClick={() => onOpen(r.cable_end.id)}
              className={[
                'mb-2.5 block w-full cursor-pointer px-2.5 py-1.5 text-left shadow-sm hover:shadow-md',
                endBox('tail'),
                r.status === 'untested' ? 'opacity-50' : '',
                selected === r.cable_end.id ? 'ring-2 ring-brand-400' : '',
              ].join(' ')}
            >
              <div className="flex items-center gap-1.5">
                <TailIcon />
                <b className="truncate text-sm">{r.cable_end.name}</b>
                <Mark s={r.status} />
              </div>
              <div className="truncate text-[11px] text-gray-600 dark:text-gray-300">{tailLine(r, user)}</div>
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-4 text-xs text-gray-500 dark:text-gray-400">
        <span>
          <span className="text-success-500">━</span> matched
        </span>
        <span>
          <span className="text-brand-400">╌</span> to check
        </span>
        <span>
          <span className="text-error-500">━</span> conflict
        </span>
        <span>tap a tail for more</span>
      </div>
    </div>
  );
}

/**
 * One tail from below: what stands for it, the run's card to settle it when it waits for this
 * user, its channels, and its history (cleared results struck through), each linked to its run.
 */
function Sheet({
  row,
  api,
  site,
  user,
  cableEnds,
  onClose,
  onChanged,
}: {
  row: ResultRow;
  api: ReturnType<typeof appApi>;
  site: string;
  user: string;
  cableEnds: CableEnd[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const id = row.cable_end.id;
  const [d, setD] = useState<ResultDetail | null>(null);
  const [h, setH] = useState<HistoryEntry[] | null>(null);
  const [run, setRun] = useState<RunView | null>(null);
  const [details, setDetails] = useState<ResultDetail | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const base = appBase(user, site);

  const load = useCallback(async () => {
    try {
      const [a, b] = await Promise.all([api.result(site, id), api.history(site, id)]);
      setD(a);
      setDetails(a);
      setH(b.entries);
      setRun(a.run_id ? await api.run(site, a.run_id).catch(() => null) : null);
    } catch (e) {
      setError(appErrorText(e));
    }
  }, [api, site, id]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await load();
      onChanged();
    } catch (e) {
      setError(appErrorText(e));
      throw e;
    } finally {
      setBusy(null);
    }
  };

  const end: EndResult | undefined = run?.result?.ends.find((e) => e.cable_end.id === id);
  // The run's card, to settle it, when the run waits for this user.
  const settle = end && end.standing === 'waiting' && run && run.user.id === user;
  const g = GROUPS.find((x) => x.status === row.status)!;
  const linkRun = (rid: string) => (
    <Link to={`${base}/runs/${rid}`} className="text-brand-600 hover:underline dark:text-brand-400">
      open ›
    </Link>
  );
  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/50" onClick={onClose} />
      <div className="fixed inset-x-0 bottom-0 z-50 mx-auto max-h-[82vh] max-w-xl overflow-y-auto rounded-t-2xl border-t border-gray-200 bg-white px-4 pt-2 pb-6 shadow-2xl dark:border-gray-700 dark:bg-gray-900">
        <button type="button" className="mx-auto mb-2 block h-1 w-10 cursor-pointer rounded-full bg-gray-300 dark:bg-gray-600" onClick={onClose} aria-label="Close" />
        <div className="mb-2 flex items-center gap-2">
          <b className="text-lg">{row.cable_end.name}</b>
          <span className="text-xs text-gray-500">{row.cable_end.user ? (row.cable_end.user.id === user ? 'your tail' : `${who(row.cable_end.user)}'s tail`) : 'tail'}</span>
          <span className={['ml-auto text-xs font-semibold', g.text].join(' ')}>{g.label}</span>
          <button type="button" className="cursor-pointer px-1 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
        {!d && !error && <Spinner />}
        {d && (
          <div className="space-y-3 text-sm">
            {(!settle || row.how) && <Pair row={row} d={d} />}
            {settle && (
              <>
                {row.how && <p className="text-xs font-semibold text-gray-600 dark:text-gray-300">Your newer run waits:</p>}
                <TailCard e={end} detail={details} owner site={site} runId={run.id} cableEnds={cableEnds} busy={busy} act={act} api={api} base={base} />
              </>
            )}
            {!settle && end && end.standing === 'waiting' && run && (
              <p className="text-xs text-gray-500">
                {row.how ? `${who(run.user)}'s newer run waits to be settled by ${who(run.user)}.` : `Only ${who(run.user)}, who ran it, can settle this.`}
              </p>
            )}
            {d.conflict_with.length > 0 && (
              <p className="text-xs text-error-600 dark:text-error-400">
                Conflicts with{' '}
                {d.conflict_with.map((c) => `${who(c.user)}'s ${c.cable_end.name} ↔ ${c.matched_end?.name ?? 'not connected'}`).join(', ')}
              </p>
            )}
            {d.disagreements.length > 0 && (
              <p className="text-xs text-warning-600 dark:text-warning-400">
                A later run disagrees: {d.disagreements.map((x) => `${who(x.run.user)}'s run suggests ${x.suggests.name}`).join(', ')}
              </p>
            )}
            {d.config_changed && <p className="text-xs text-warning-600 dark:text-warning-400">The devices or channels changed since that run.</p>}

            <div>
              <div className="mb-1 text-[11px] font-semibold tracking-wide text-gray-500 uppercase dark:text-gray-400">Channels</div>
              <div className="flex flex-wrap gap-x-3 font-mono text-xs">
                {d.confirmed?.channel_map
                  ? d.confirmed.channel_map.map((p) => (
                      <span key={p.tail.channel}>
                        <span style={{ color: chColor(p.head.channel) }}>{d.confirmed!.matched_end?.name} ch{p.head.channel}</span> → <span style={{ color: chColor(p.tail.channel) }}>ch{p.tail.channel}</span>
                      </span>
                    ))
                  : d.channels.map((c) => (
                      <span key={c.channel}>
                        <span style={{ color: chColor(c.channel) }}>ch{c.channel}</span> <span className="text-gray-500">{c.ct}</span>
                      </span>
                    ))}
              </div>
            </div>

            <div>
              <div className="mb-1.5 text-[11px] font-semibold tracking-wide text-gray-500 uppercase dark:text-gray-400">History</div>
              <History row={row} run={run} end={end} entries={h ?? []} linkRun={linkRun} />
            </div>
          </div>
        )}
      </div>
    </>
  );
}

/** The tail and what it stands with, drawn: head ━ tail, or no head. */
function Pair({ row, d }: { row: ResultRow; d: ResultDetail }) {
  const head = d.confirmed ? d.confirmed.matched_end : row.matched_end;
  const st = LINE[row.status];
  const words: Record<EndStatus, string> = {
    matched: `${row.how === 'decided' ? 'Decided' : 'Confirmed'} by ${who(row.decided_by)}${row.decided_at ? `, ${new Date(row.decided_at).toLocaleString()}` : ''}${d.confirmed?.note ? `: “${d.confirmed.note}”` : ''}.`,
    suggested: 'A run found this head; it waits to be confirmed.',
    conflict: 'Another tail is on the same head channel.',
    inconclusive: 'The run could not tell which head: test again or settle it from the run.',
    no_match: row.how ? `Confirmed not connected by ${who(row.decided_by)}.` : 'No head carries the same current.',
    untested: 'No run has tested this tail yet.',
  };
  return (
    <div>
      <div className="flex items-center gap-2">
        <div className={`min-w-0 flex-1 truncate px-2.5 py-1.5 font-semibold ${head ? endBox('head') : 'rounded-md border-[1.5px] border-dashed border-gray-300 text-gray-400 dark:border-gray-600'}`}>
          {head?.name ?? 'no head'}
        </div>
        <svg width="56" height="10" className="shrink-0">
          <path d="M0 5 H56" stroke={head && st ? st.color : 'var(--color-gray-400)'} strokeWidth={2.2} strokeDasharray={head && st ? st.dash : '3 4'} />
        </svg>
        <div className={`min-w-0 flex-1 truncate px-2.5 py-1.5 font-semibold ${endBox('tail')}`}>{row.cable_end.name}</div>
      </div>
      <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">{words[row.status]}</p>
    </div>
  );
}

/** A timeline: what the latest run found while it waits, then every result kept for this tail. */
function History({ row, run, end, entries, linkRun }: { row: ResultRow; run: RunView | null; end?: EndResult; entries: HistoryEntry[]; linkRun: (id: string) => React.ReactNode }) {
  const dot = 'absolute top-1 -left-4 h-2.5 w-2.5 rounded-full border-2';
  const at = (t: string) => new Date(t).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const found = (e: EndResult) =>
    e.outcome === 'matched' ? `Found ${e.matched_end?.name}` : e.outcome === 'no_match' ? 'Found no head' : `Cannot tell${(e.reason_detail?.candidates ?? []).length ? `: ${e.reason_detail!.candidates.map((c) => c.cable_end.name).join(' or ')}` : ''}`;
  if (!entries.length && !(end && end.standing === 'waiting')) return <p className="text-xs text-gray-500">Nothing yet.</p>;
  return (
    <div className="relative pl-4 before:absolute before:top-1.5 before:bottom-1.5 before:left-[4px] before:w-0.5 before:bg-gray-200 dark:before:bg-gray-700">
      {end && end.standing === 'waiting' && run && (
        <div className="relative mb-2.5 text-xs">
          <span className={`${dot} border-brand-400 bg-white dark:bg-gray-900`} />
          <b>{found(end)}</b> · waiting
          <div className="text-gray-500">
            {run.finished_at ? at(run.finished_at) : ''} · {who(run.user)}'s run · {linkRun(run.id)}
          </div>
        </div>
      )}
      {entries.map((x) => (
        <div key={x.id} className={['relative mb-2.5 text-xs', x.cleared_at ? 'opacity-55' : ''].join(' ')}>
          <span className={`${dot} ${x.cleared_at ? 'border-gray-400 bg-white dark:bg-gray-900' : 'border-success-500 bg-success-500'}`} />
          <b className={x.cleared_at ? 'line-through' : ''}>
            {x.how === 'decided' ? 'Decided' : 'Confirmed'} {x.matched_end ? x.matched_end.name : 'not connected'}
          </b>
          {x.channel_map && x.channel_map.length > 1 && <span className="text-gray-500"> · ch {x.channel_map.map((p) => `${p.head.channel}→${p.tail.channel}`).join(', ')}</span>}
          {x.cleared_at && <span className="text-gray-500"> · cleared{x.cleared_by ? ` by ${who(x.cleared_by)}` : ''}</span>}
          <div className="text-gray-500">
            {at(x.decided_at)} · {who(x.user)}
            {x.note ? ` · “${x.note}”` : ''} · {linkRun(x.from_run_id)}
          </div>
        </div>
      ))}
      {row.status === 'untested' && !entries.length && <p className="text-xs text-gray-500">No run yet.</p>}
    </div>
  );
}
