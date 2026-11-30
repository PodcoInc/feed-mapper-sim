import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { appApi, appErrorText, type CableEnd, type EndStatus, type ResultRow } from '../../api/app';
import { endBox } from '../../app/cableEnd';
import { appBase, pairsText, who } from '../../app/results';
import { SiteHeader } from '../../app/SiteHeader';
import { STATUS, StatusIcon, statusOfEnd } from '../../app/StatusChip';
import { useTokenRenewed } from '../../app/UserBar';
import { ErrorBanner, Spinner, Toggle } from '../../components/ui';
import { HeadIcon, TailIcon } from '../site/Workspace';

/** The kinds of result a tail can have, in the summary's order (the words and colours of StatusChip). */
const GROUPS: { status: EndStatus; label: string; color: string }[] = (
  [
    ['matched', 'matched'],
    ['suggested', 'to_confirm'],
    ['inconclusive', 'cannot_tell'],
    ['conflict', 'conflict'],
    ['no_match', 'no_head'],
    ['untested', 'not_tested'],
  ] as const
).map(([status, st]) => ({ status, label: STATUS[st].label, color: STATUS[st].color }));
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
  const [error, setError] = useState<string | null>(null);
  const [only, setOnly] = useState<EndStatus | null>(null);
  const navigate = useNavigate();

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
                  <span key={g.status} className={only && only !== g.status ? 'opacity-25' : ''} style={{ flex: count(g.status), background: g.color }} />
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
            <Board heads={heads} tails={tails} cableEnds={cableEnds} user={user} selected={null} onOpen={(id) => navigate(`${appBase(user, site)}/tails/${id}`)} />
          )}
        </>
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
    suggested: `${r.matched_end?.name ?? ''} · to confirm`,
    conflict: `${r.matched_end?.name ?? ''} · conflict`,
    inconclusive: 'cannot tell',
    no_match: r.how ? 'not connected' : 'no head found',
    untested: 'not tested',
  };
  return [owner, what[r.status]].filter(Boolean).join(' · ');
}

/** A tail's status as its icon in the status's colours; the word is in the line below. */
function Mark({ r }: { r: ResultRow }) {
  const st = statusOfEnd(r.status, r.how);
  return (
    <span title={STATUS[st].label} className={['ml-auto grid size-5 shrink-0 place-items-center rounded-full', STATUS[st].chip].join(' ')}>
      <StatusIcon status={st} />
    </span>
  );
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
                <Mark r={r} />
              </div>
              <div className="truncate text-[11px] text-gray-600 dark:text-gray-300">{tailLine(r, user)}</div>
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-4 text-xs text-gray-500 dark:text-gray-400">
        <span>
          <span style={{ color: STATUS.matched.color }}>━</span> matched
        </span>
        <span>
          <span style={{ color: STATUS.to_confirm.color }}>╌</span> to confirm
        </span>
        <span>
          <span style={{ color: STATUS.conflict.color }}>━</span> conflict
        </span>
        <span>tap a tail for more</span>
      </div>
    </div>
  );
}
