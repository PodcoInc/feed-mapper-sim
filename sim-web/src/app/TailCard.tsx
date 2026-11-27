import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { type AppApi, AppError, type CableEnd, type ChannelPair, type EndInfo, type EndResult, type PriorResult, type ResultDetail } from '../api/app';
import { Button, inputClass } from '../components/ui';
import { HeadIcon, TailIcon } from '../pages/site/Workspace';
import { endBox } from './cableEnd';
import { chColor } from './channels';
import { who } from './results';

/**
 * One tail of a run, to settle (design v18): the head and the tail drawn as cable ends, a channel a
 * row, and a line in the channel's colour from each head channel to its tail channel (solid: what
 * the run found or what was settled; dashed: for you to decide). When the run cannot tell, pick a
 * head above the drawing; when the channels are unclear, tap a head channel then the tail channel
 * it goes to. Small buttons at the bottom right; settled cards fade and have none.
 */
export function TailCard({
  e,
  detail,
  owner,
  site,
  runId,
  cableEnds,
  busy,
  act,
  api,
  base,
}: {
  e: EndResult;
  detail?: ResultDetail;
  owner: boolean;
  site: string;
  runId: string;
  cableEnds: CableEnd[];
  busy: string | null;
  act: (key: string, fn: () => Promise<unknown>) => Promise<void>;
  api: AppApi;
  base: string;
}) {
  const id = e.cable_end.id;
  const cands = e.reason_detail?.candidates ?? [];
  const decidable = e.outcome === 'inconclusive' && (e.reason === 'ambiguous' || e.reason === 'channel_ambiguous');
  const channelsUnclear = e.reason === 'channel_ambiguous';
  // A single candidate is the likely one: picked already, to confirm or not.
  const [pick, setPick] = useState<string | null>(decidable && cands.length === 1 ? cands[0].cable_end.id : null);
  const [pairs, setPairs] = useState<number[][] | null>(null);
  // The starting channel pairs, once a head is picked and the cable ends are known.
  useEffect(() => {
    if (pick && channelsUnclear) setPairs(defaultPairs(cableEnds, pick, id));
  }, [cableEnds, pick]); // eslint-disable-line react-hooks/exhaustive-deps
  const [note, setNote] = useState('Seen on site');
  const [editNote, setEditNote] = useState(false);
  // A confirm that would clear what someone confirmed earlier: replace it, with a note.
  const [replaces, setReplaces] = useState<PriorResult[] | null>(null);
  const waiting = e.standing === 'waiting' && owner;
  // Settled: drawn as it was settled (a cable, or not connected), not as the run left it.
  const kept = e.standing === 'confirmed' || e.standing === 'decided' ? detail?.confirmed : null;
  const settled = !!kept;
  const gone = e.standing !== 'waiting' && !settled;

  const end = (x: EndInfo | null | undefined) => (x ? cableEnds.find((c) => c.id === x.id) : undefined);
  const tail = cableEnds.find((c) => c.id === id);
  const toPairs = (m: ChannelPair[] | null | undefined) => m?.map((p) => [p.head.channel, p.tail.channel]) ?? null;
  // What to draw: the head (or none), the channel pairs, and whether the lines are for you to decide.
  let head: { info: EndInfo | null; ce?: CableEnd } = { info: null };
  let drawn: number[][] | null = null;
  let amps: { head: Record<number, number>; tail: Record<number, number> } = { head: {}, tail: {} };
  if (kept) {
    head = { info: kept.matched_end, ce: end(kept.matched_end) };
    drawn = toPairs(kept.channel_map);
  } else if (e.outcome === 'matched') {
    head = { info: e.matched_end, ce: end(e.matched_end) };
    drawn = toPairs(e.channel_map);
    for (const p of e.channel_map ?? []) {
      if (typeof p.rms_head === 'number') amps.head[p.head.channel] = p.rms_head;
      if (typeof p.rms_tail === 'number') amps.tail[p.tail.channel] = p.rms_tail;
    }
  } else if (decidable && pick) {
    const c = cands.find((x) => x.cable_end.id === pick);
    head = { info: c?.cable_end ?? null, ce: cableEnds.find((x) => x.id === pick) };
    drawn = pairs ?? defaultPairs(cableEnds, pick, id);
  }
  if (!kept && e.outcome !== 'matched') amps = { head: {}, tail: {} };

  const try_ = (key: string, fn: () => Promise<unknown>) =>
    act(key, fn).catch((err) => {
      const b = err instanceof AppError ? err.body : null;
      if (b && (b.code === 'confirmed_elsewhere' || b.code === 'conflicts_changed') && b.conflicts) setReplaces(b.conflicts);
    });
  const headName = (hid: string) => cands.find((c) => c.cable_end.id === hid)?.cable_end.name ?? hid;

  // The chip and the words beside it.
  const chip = settled
    ? { t: kept!.matched_end ? `✓ ${e.standing}` : '✓ not connected', c: 'bg-success-500/15 text-success-700 dark:text-success-400' }
    : e.standing === 'rejected'
      ? { t: '✕ not right', c: 'bg-error-500/15 text-error-600 dark:text-error-400' }
      : e.standing === 'outdated'
        ? { t: 'taken over', c: 'bg-gray-500/15 text-gray-500 dark:text-gray-300' }
        : e.standing === 'replaced'
          ? { t: 'replaced', c: 'bg-gray-500/15 text-gray-500 dark:text-gray-300' }
          : e.outcome === 'matched'
            ? { t: 'matched', c: 'bg-success-500/15 text-success-700 dark:text-success-400' }
            : e.outcome === 'no_match'
              ? { t: 'no head', c: 'bg-gray-500/15 text-gray-600 dark:text-gray-300' }
              : { t: 'cannot tell', c: 'bg-warning-500/15 text-warning-700 dark:text-warning-400' };
  const words = settled
    ? `by ${who(kept!.user)}`
    : e.standing === 'outdated'
      ? 'a newer run decides this'
      : e.standing === 'replaced'
        ? `by ${who(detail?.replaced_by?.user)}`
        : e.outcome === 'matched'
          ? e.channel_map?.length
            ? `${Math.round(Math.min(...e.channel_map.map((p) => p.accuracy_pct)) * 10) / 10} % alike`
            : ''
          : e.outcome === 'no_match'
            ? 'no head has the same current'
            : !decidable
              ? (e.reason ?? '')
              : channelsUnclear
                ? 'channels not clear'
                : cands.length > 1
                  ? `same current on ${cands.length} heads`
                  : 'not sure enough';
  const stripe = settled ? 'border-l-success-500 dark:border-l-success-500' : waiting ? 'border-l-warning-500 dark:border-l-warning-500' : 'border-l-gray-300 dark:border-l-gray-500';

  return (
    <div className={['rounded-2xl border border-l-4 border-gray-200 bg-white p-3 shadow-sm dark:border-gray-700 dark:bg-gray-800', stripe, settled || gone ? 'opacity-80' : ''].join(' ')}>
      <div className="flex items-center gap-2 text-xs">
        <b className="text-[15px]">{e.cable_end.name}</b>
        <span className={['rounded-full px-2 font-semibold', chip.c].join(' ')}>{chip.t}</span>
        <span className="truncate text-gray-500 dark:text-gray-400">{words}</span>
        {e.standing === 'outdated' && detail?.run_id && detail.run_id !== runId && (
          <Link className="ml-auto shrink-0 text-brand-600 hover:underline dark:text-brand-400" to={`${base}/runs/${detail.run_id}`}>
            open it ›
          </Link>
        )}
      </div>

      {decidable && !settled && (
        <>
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            {cands.length > 1 ? 'Which head is it on' : 'Is it this head'}
            {channelsUnclear ? ', and which phase goes where?' : '?'}
          </p>
          {waiting && cands.length > 0 && (
            <div className="mt-2 flex gap-1.5">
              {cands.map((c) => (
                <button
                  key={c.cable_end.id}
                  type="button"
                  onClick={() => setPick(c.cable_end.id)}
                  className={[
                    'flex-1 cursor-pointer rounded-lg border-[1.5px] px-2 py-1 text-center text-xs',
                    pick === c.cable_end.id ? 'border-warning-500 bg-warning-500/10' : 'border-dashed border-warning-400',
                  ].join(' ')}
                >
                  <b className="text-[13px]">{c.cable_end.name}</b>
                  <span className="block text-[10.5px] text-gray-500">{Math.round(c.score * 1000) / 10} % alike</span>
                  {c.matched_to && <span className="block text-[10.5px] text-warning-600">also on {c.matched_to.name}</span>}
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {e.outcome === 'inconclusive' && !decidable && !settled ? (
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">Nothing to choose from ({e.reason}). Fix the cause and run the test again from the site.</p>
      ) : (
        <Wiring
          head={head.ce}
          headName={head.info?.name ?? null}
          tail={tail}
          tailName={e.cable_end.name}
          pairs={drawn}
          amps={amps}
          dashed={!settled && e.outcome !== 'matched'}
          editable={waiting && channelsUnclear && !!pick && !!pairs}
          onChange={setPairs}
        />
      )}
      {waiting && channelsUnclear && pick && pairs && <p className="text-center text-[11px] text-gray-500 dark:text-gray-400">Tap a head channel, then the tail channel it goes to.</p>}

      {replaces && waiting && (
        <div className="mt-2 space-y-1 rounded-lg bg-error-50 p-2 text-xs dark:bg-error-500/10">
          <div className="font-medium text-error-700 dark:text-error-400">This clears what was confirmed earlier:</div>
          {replaces.map((r) => (
            <div key={r.id}>
              {who(r.user)}: {r.cable_end.name} ↔ {r.matched_end?.name ?? 'not connected'}
            </div>
          ))}
        </div>
      )}

      {waiting && (
        <div className="mt-2 flex items-center gap-2">
          {(decidable || replaces) &&
            (editNote ? (
              <input
                autoFocus
                className={`${inputClass} min-w-0 flex-1 py-1 text-xs`}
                value={note}
                maxLength={1000}
                onChange={(ev) => setNote(ev.target.value)}
                onBlur={() => setEditNote(false)}
                placeholder="Note (required): what you saw"
              />
            ) : (
              <button
                type="button"
                className="min-w-0 flex-1 cursor-pointer truncate border-b border-dashed border-gray-300 py-0.5 text-left text-[11.5px] text-gray-500 dark:border-gray-600 dark:text-gray-400"
                onClick={() => setEditNote(true)}
                title="Edit the note"
              >
                Note: <span className="text-gray-800 dark:text-gray-100">{note || '—'}</span> ✎
              </button>
            ))}
          {!(decidable || replaces) && <span className="flex-1" />}
          {replaces ? (
            <Button
              size="sm"
              variant="warning"
              loading={busy === id}
              disabled={!note.trim()}
              onClick={() =>
                void try_(id, () =>
                  api.replace(site, id, { run_id: runId, matched_end_id: pick ?? e.matched_end?.id ?? null, ...(pairs && channelsUnclear ? { channel_pairs: pairs } : {}), replaces: replaces.map((r) => r.id), note: note.trim() }),
                )
              }
            >
              Replace
            </Button>
          ) : e.outcome === 'matched' ? (
            <>
              <Button size="sm" variant="secondary" loading={busy === `${id}-r`} onClick={() => void try_(`${id}-r`, () => api.reject(site, id, { run_id: runId }))}>
                Not right
              </Button>
              <Button size="sm" loading={busy === id} onClick={() => void try_(id, () => api.confirm(site, id, { run_id: runId }))}>
                ✓ Confirm
              </Button>
            </>
          ) : e.outcome === 'no_match' ? (
            <Button size="sm" variant="secondary" loading={busy === id} onClick={() => void try_(id, () => api.confirm(site, id, { run_id: runId }))}>
              ✓ Not connected
            </Button>
          ) : decidable ? (
            <Button
              size="sm"
              disabled={!pick || !note.trim()}
              loading={busy === id}
              onClick={() =>
                void try_(id, () => api.decide(site, id, { run_id: runId, matched_end_id: pick!, ...(pairs && channelsUnclear ? { channel_pairs: pairs } : {}), note: note.trim() }))
              }
            >
              {pick ? `✓ Confirm ${headName(pick)}` : 'Pick a head'}
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Head channel i goes with tail channel i, in channel order: the starting point to adjust. */
function defaultPairs(ends: CableEnd[], head: string, tail: string): number[][] | null {
  const h = ends.find((x) => x.id === head)?.channels.map((c) => c.channel) ?? [];
  const t = ends.find((x) => x.id === tail)?.channels.map((c) => c.channel) ?? [];
  if (!h.length || h.length !== t.length) return null;
  return h.map((c, i) => [c, t[i]]);
}

/**
 * The head and the tail as cable ends, a channel a row, and a line from each head channel to its
 * tail channel in the head channel's colour. Editable: tap a head channel, then a tail channel; the
 * two head channels swap their tail channels.
 */
export function Wiring({
  head,
  headName,
  tail,
  tailName,
  pairs,
  amps,
  dashed,
  editable,
  onChange,
}: {
  head?: CableEnd;
  headName: string | null;
  tail?: CableEnd;
  tailName: string;
  pairs: number[][] | null;
  amps: { head: Record<number, number>; tail: Record<number, number> };
  dashed: boolean;
  editable: boolean;
  onChange: (p: number[][]) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [geo, setGeo] = useState<{ w: number; h: number; at: Map<string, DOMRect> }>({ w: 0, h: 0, at: new Map() });
  const measure = useCallback(() => {
    const b = box.current;
    if (!b) return;
    const r0 = b.getBoundingClientRect();
    const at = new Map<string, DOMRect>();
    b.querySelectorAll<HTMLElement>('[data-ch]').forEach((el) => {
      const r = el.getBoundingClientRect();
      at.set(el.dataset.ch!, new DOMRect(r.left - r0.left, r.top - r0.top, r.width, r.height));
    });
    setGeo({ w: r0.width, h: r0.height, at });
  }, []);
  useLayoutEffect(measure, [measure, head, tail, pairs]);
  useEffect(() => {
    const b = box.current;
    if (!b) return;
    const ro = new ResizeObserver(measure);
    ro.observe(b);
    return () => ro.disconnect();
  }, [measure]);

  const headChs = head?.channels.map((c) => c.channel) ?? (pairs ? pairs.map(([h]) => h) : []);
  const tailChs = tail?.channels.map((c) => c.channel) ?? (pairs ? pairs.map(([, t]) => t) : [1]);
  const tapTail = (t: number) => {
    if (!editable || sel === null || !pairs) return;
    const from = pairs.find(([h]) => h === sel)?.[1];
    onChange(pairs.map(([h, x]) => (h === sel ? [h, t] : x === t && from !== undefined ? [h, from] : [h, x])));
    setSel(null);
  };
  const row = (side: 'h' | 't', ch: number, a: number | undefined, onClick?: () => void, on = false) => (
    <div
      key={ch}
      data-ch={`${side}${ch}`}
      onClick={onClick}
      className={[
        'flex h-6 items-center gap-1.5 rounded-md px-2 font-mono text-[11px]',
        side === 't' ? 'flex-row-reverse' : '',
        onClick ? 'cursor-pointer hover:bg-brand-500/10' : '',
        on ? 'bg-brand-500/25' : '',
      ].join(' ')}
    >
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: chColor(ch) }} />
      ch{ch}
      {a !== undefined && <span className={['text-gray-500 dark:text-gray-400', side === 't' ? 'mr-auto' : 'ml-auto'].join(' ')}>{a.toFixed(1)} A</span>}
    </div>
  );
  return (
    <div ref={box} className="relative mt-2.5 mb-1 grid grid-cols-[minmax(0,1fr)_minmax(40px,0.7fr)_minmax(0,1fr)] items-start select-none">
      <svg className="pointer-events-none absolute inset-0 overflow-visible" width={geo.w} height={geo.h}>
        {pairs
          ? pairs.map(([h, t]) => {
              const a = geo.at.get(`h${h}`);
              const b = geo.at.get(`t${t}`);
              if (!a || !b) return null;
              const y1 = a.top + a.height / 2;
              const y2 = b.top + b.height / 2;
              const x1 = a.right + 1;
              const x2 = b.left - 1;
              const mx = (x1 + x2) / 2;
              return <path key={h} d={`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`} fill="none" stroke={chColor(h)} strokeWidth={2.5} strokeDasharray={dashed ? '5 4' : undefined} />;
            })
          : tailChs.map((t) => {
              const b = geo.at.get(`t${t}`);
              const a = geo.at.get('none');
              if (!a || !b) return null;
              const y = b.top + b.height / 2;
              return <path key={t} d={`M${a.right + 1},${y} H${b.left - 1}`} fill="none" stroke="var(--color-gray-400)" strokeWidth={2} strokeDasharray="2 4" />;
            })}
      </svg>
      {headName ? (
        <div className={`min-w-0 py-1 ${endBox('head')}`}>
          <div className="flex items-center gap-1 px-2 pb-0.5 text-[13px] font-bold">
            <HeadIcon />
            <span className="truncate">{headName}</span>
          </div>
          {headChs.map((h) => row('h', h, amps.head[h], editable ? () => setSel(sel === h ? null : h) : undefined, sel === h))}
        </div>
      ) : (
        <div data-ch="none" className="min-w-0 self-stretch rounded-md border-[1.5px] border-dashed border-gray-300 px-2 py-1 text-[13px] font-bold text-gray-400 dark:border-gray-600">
          no head
        </div>
      )}
      <div />
      <div className={`min-w-0 py-1 ${endBox('tail')}`}>
        <div className="flex flex-row-reverse items-center gap-1 px-2 pb-0.5 text-[13px] font-bold">
          <TailIcon />
          <span className="truncate">{tailName}</span>
        </div>
        {tailChs.map((t) => row('t', t, amps.tail[t], editable && sel !== null ? () => tapTail(t) : undefined))}
      </div>
    </div>
  );
}
