import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { type AppApi, AppError, type CableEnd, type EndResult, type PriorResult, type ResultDetail } from '../api/app';
import { Badge, Button, inputClass } from '../components/ui';
import { ChannelPairs } from './ChannelPairs';
import { num, pairsText, who } from './results';

const Pill = ({ children, dashed = false }: { children: React.ReactNode; dashed?: boolean }) => (
  <span
    className={[
      'shrink-0 rounded-xl border-[1.5px] px-2.5 py-1 font-semibold',
      dashed ? 'border-dashed border-gray-300 text-gray-400 dark:border-gray-600' : 'border-gray-300 bg-white dark:border-gray-600 dark:bg-gray-900',
    ].join(' ')}
  >
    {children}
  </span>
);

/** One tail of the run, to settle: what the run found, drawn, and what can be done with it. */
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
  // A single candidate is the likely one: picked already, to confirm or not.
  const only = decidable && cands.length === 1 ? cands[0].cable_end.id : null;
  const [pick, setPick] = useState<string | null>(only);
  const [pairs, setPairs] = useState<number[][] | null>(only && e.reason === 'channel_ambiguous' ? defaultPairs(cableEnds, only, e.cable_end.id) : null);
  // The cable ends may come after the first draw: fill the starting channel pairs then.
  useEffect(() => {
    if (pick && !pairs && e.reason === 'channel_ambiguous') setPairs(defaultPairs(cableEnds, pick, e.cable_end.id));
  }, [cableEnds, pick]); // eslint-disable-line react-hooks/exhaustive-deps
  const [note, setNote] = useState('Seen on site');
  // A confirm that would clear what someone confirmed earlier: replace it, with a note.
  const [replaces, setReplaces] = useState<PriorResult[] | null>(null);
  const waiting = e.standing === 'waiting' && owner;
  // Settled: drawn as it was settled (a cable, or not connected), not as the run left it.
  const kept = e.standing === 'confirmed' || e.standing === 'decided' ? detail?.confirmed : null;
  const show: EndResult['outcome'] = kept ? (kept.matched_end ? 'matched' : 'no_match') : e.outcome;
  const headName = kept?.matched_end?.name ?? e.matched_end?.name;
  // Head channel → tail channel: as settled, else as the run suggests it.
  const pairs_ = (kept ? kept.channel_map : e.channel_map)?.map((p) => [p.head.channel, p.tail.channel]) ?? null;
  const tone =
    e.standing !== 'waiting' ? 'border-gray-200 opacity-60 dark:border-gray-800' : e.outcome === 'matched' ? 'border-success-500' : e.outcome === 'inconclusive' ? 'border-warning-500' : 'border-gray-300 dark:border-gray-700';
  const try_ = (key: string, fn: () => Promise<unknown>) =>
    act(key, fn).catch((err) => {
      const b = err instanceof AppError ? err.body : null;
      if (b && (b.code === 'confirmed_elsewhere' || b.code === 'conflicts_changed') && b.conflicts) setReplaces(b.conflicts);
    });
  const head = (hid: string) => cands.find((c) => c.cable_end.id === hid)?.cable_end.name ?? hid;
  const settledText = () => {
    const c = detail?.confirmed;
    if (e.standing === 'confirmed' || e.standing === 'decided')
      return `✓ ${e.standing}${c?.matched_end ? ` with ${c.matched_end.name}` : c ? ' as not connected' : ''}${c?.channel_map ? ` · ${c.channel_map.map((p) => `${p.head.channel}→${p.tail.channel}`).join(', ')}` : ''}`;
    if (e.standing === 'rejected') return '✕ rejected';
    if (e.standing === 'replaced') return `replaced by ${who(detail?.replaced_by?.user)}`;
    if (e.standing === 'outdated') return 'a newer run decides this';
    return '';
  };

  return (
    <div className={`rounded-2xl border-[1.5px] bg-white p-3.5 dark:bg-gray-900 ${tone}`}>
      <div className="mb-2 flex items-center gap-2">
        <Badge tone={e.outcome === 'matched' ? 'success' : e.outcome === 'inconclusive' ? 'warning' : 'gray'}>
          {e.outcome === 'inconclusive' ? 'cannot tell' : e.outcome === 'no_match' ? 'no match' : 'matched'}
        </Badge>
        <span className="truncate text-xs text-gray-500">
          {e.outcome === 'inconclusive'
            ? !decidable
              ? e.reason
              : e.reason === 'channel_ambiguous'
                ? 'channels not clear'
                : cands.length > 1
                  ? `same current on ${cands.length} heads`
                  : 'not sure enough'
            : e.margin !== null
              ? `margin ${num(e.margin)}`
              : ''}
        </span>
        {e.standing !== 'waiting' && <span className="ml-auto shrink-0 text-xs font-semibold text-success-600 dark:text-success-400">{settledText()}</span>}
        {e.standing === 'outdated' && detail?.run_id && detail.run_id !== runId && (
          <Link className="shrink-0 text-xs text-brand-600 hover:underline" to={`${base}/runs/${detail.run_id}`}>
            open it
          </Link>
        )}
      </div>

      {show === 'matched' && (
        <>
          <div className="flex items-center gap-2 text-[15px]">
            <Pill>{headName}</Pill>
            <span className="h-[3px] flex-1 rounded bg-success-500" />
            <Pill>{e.cable_end.name}</Pill>
          </div>
          {pairs_ && (
            <div className="mt-1.5 flex items-center justify-center gap-2 text-xs text-gray-500">
              {headName} → {e.cable_end.name}
              <ChannelPairs pairs={pairs_} />
            </div>
          )}
        </>
      )}
      {show === 'no_match' && (
        <>
          <div className="flex items-center gap-2 text-[15px]">
            <Pill dashed>no head</Pill>
            <span className="h-[3px] flex-1 rounded bg-gray-200 dark:bg-gray-700" />
            <Pill>{e.cable_end.name}</Pill>
          </div>
          {!kept && <p className="mt-1.5 text-xs text-gray-500">No head carries the same current as {e.cable_end.name}.</p>}
        </>
      )}
      {show === 'inconclusive' && !decidable && (
        <p className="text-sm text-gray-600 dark:text-gray-300">
          {e.cable_end.name}: nothing to choose from ({e.reason}). Fix the cause and test again.
        </p>
      )}
      {decidable && show === 'inconclusive' && (
        <>
          <p className="mb-2 text-sm">
            {cands.length > 1 ? (
              <>
                {e.cable_end.name} is on one of these. <b>Which one do you see on site?</b>
              </>
            ) : (
              <>
                {e.cable_end.name} is likely on this one, but the run is not sure. <b>Is it what you see on site?</b>
              </>
            )}
          </p>
          {waiting && (
            <div className="mb-2 grid grid-cols-2 gap-2">
              {cands.map((c) => (
                <button
                  key={c.cable_end.id}
                  type="button"
                  onClick={() => {
                    setPick(c.cable_end.id);
                    setPairs(e.reason === 'channel_ambiguous' ? defaultPairs(cableEnds, c.cable_end.id, id) : null);
                  }}
                  className={[
                    'cursor-pointer rounded-xl border-[1.5px] px-2 py-2.5 text-center',
                    pick === c.cable_end.id ? 'border-warning-500 bg-warning-50 dark:bg-warning-500/15' : 'border-dashed border-warning-400',
                  ].join(' ')}
                >
                  <b>{c.cable_end.name}</b>
                  <span className="block text-[11px] text-gray-500">score {c.score.toFixed(4)}</span>
                  {c.matched_to && <span className="block text-[11px] text-warning-600">also on {c.matched_to.name}</span>}
                </button>
              ))}
            </div>
          )}
          {waiting && pick && pairs && (
            <PairsEditor pairs={pairs} choices={cableEnds.find((x) => x.id === id)?.channels.map((c) => c.channel) ?? []} onChange={setPairs} />
          )}
          {waiting && pick && (
            <input className={`${inputClass} mt-2 w-full`} value={note} maxLength={1000} onChange={(ev) => setNote(ev.target.value)} placeholder="Note (required): what you saw" />
          )}
        </>
      )}

      {replaces && waiting && (
        <div className="mt-2 space-y-1.5 rounded-xl bg-error-50 p-2.5 text-xs dark:bg-error-500/10">
          <div className="font-medium text-error-700 dark:text-error-400">This clears what was confirmed earlier:</div>
          {replaces.map((r) => (
            <div key={r.id}>
              {who(r.user)}: {r.cable_end.name} ↔ {r.matched_end?.name ?? 'not connected'}
            </div>
          ))}
          <input className={`${inputClass} w-full`} value={note} onChange={(ev) => setNote(ev.target.value)} placeholder="Note (required): why" />
        </div>
      )}

      {waiting && (
        <div className="mt-3 flex gap-2">
          {replaces ? (
            <Button
              className="flex-1"
              variant="warning"
              loading={busy === id}
              disabled={!note.trim()}
              onClick={() =>
                void try_(id, () =>
                  api.replace(site, id, { run_id: runId, matched_end_id: pick ?? e.matched_end?.id ?? null, ...(pairs ? { channel_pairs: pairs } : {}), replaces: replaces.map((r) => r.id), note: note.trim() }),
                )
              }
            >
              Replace
            </Button>
          ) : e.outcome === 'matched' ? (
            <>
              <Button className="flex-1" loading={busy === id} onClick={() => void try_(id, () => api.confirm(site, id, { run_id: runId }))}>
                ✓ Confirm
              </Button>
              <Button variant="secondary" loading={busy === `${id}-r`} onClick={() => void try_(`${id}-r`, () => api.reject(site, id, { run_id: runId }))}>
                Not right
              </Button>
            </>
          ) : e.outcome === 'no_match' ? (
            <Button className="flex-1" loading={busy === id} onClick={() => void try_(id, () => api.confirm(site, id, { run_id: runId }))}>
              Confirm not connected
            </Button>
          ) : decidable ? (
            <Button
              className="flex-1"
              disabled={!pick || !note.trim()}
              loading={busy === id}
              onClick={() =>
                void try_(id, () => api.decide(site, id, { run_id: runId, matched_end_id: pick!, ...(pairs ? { channel_pairs: pairs } : {}), note: note.trim() }))
              }
            >
              {pick ? `Confirm ${e.cable_end.name} → ${head(pick)}` : 'Pick a head first'}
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

function PairsEditor({ pairs, choices, onChange }: { pairs: number[][]; choices: number[]; onChange: (p: number[][]) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <span className="text-xs text-gray-500">Channels (head → tail):</span>
      {pairs.map(([h, t], i) => (
        <label key={h} className="flex items-center gap-1">
          {h} →
          <select className={`${inputClass} w-16 py-0.5`} value={t} onChange={(ev) => onChange(pairs.map((x, j) => (j === i ? [h, Number(ev.target.value)] : x)))}>
            {choices.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      ))}
      <span className="text-xs text-gray-500">{pairsText(pairs)}</span>
    </div>
  );
}
