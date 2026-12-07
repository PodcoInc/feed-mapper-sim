import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { appApi, type ChannelPair, type EndResult, type PriorResult, type ResultDetail, type RunView } from '../api/app';
import { chColor } from './channels';
import { phaseWhy } from './explain';
import { who } from './results';
import { Waves } from './WhyMatch';
import { EndBox, Wires, type WireLine } from './Wires';
import { shortWhen } from '../components/ui/rules';

export type ConflictChoice = 'replace' | 'reject';

/**
 * A run's match that clashes with a confirmed result (design: Conflict), as a picture first: the
 * head with both tails, the confirmed one (✓) and this run's (!). Then one line, each tail's
 * current against the head at its own run, this run's overlay, and two choices that say what they
 * do. `card(choice, cancel)`: the settle card for the choice made (notes, Replace / Not right).
 */
export function ConflictView({
  site,
  run,
  end,
  d,
  canSettle,
  card,
}: {
  site: string;
  run: RunView;
  end: EndResult;
  d: ResultDetail;
  canSettle: boolean;
  card: (choice: ConflictChoice, cancel: () => void) => ReactNode;
}) {
  const { user = '' } = useParams();
  const api = useMemo(() => appApi(user), [user]);
  const [choice, setChoice] = useState<ConflictChoice | null>(null);
  const head = end.matched_end;
  const other: PriorResult | undefined = d.conflict_with[0] ?? d.would_replace?.find((r) => r.cable_end.id !== d.cable_end.id);
  const tail = d.cable_end.name;
  const otherName = other?.cable_end.name ?? 'the other tail';
  // The confirmed result's own run, for its currents: one read, only when there is one.
  const [otherRun, setOtherRun] = useState<RunView | null>(null);
  useEffect(() => {
    setOtherRun(null);
    if (other?.from_run_id) api.run(site, other.from_run_id).then(setOtherRun).catch(() => setOtherRun(null));
  }, [api, site, other?.from_run_id]);
  const otherMap = otherRun?.result?.pairs?.find((p) => p.head.id === head?.id && p.tail.id === other?.cable_end.id)?.channel_map ?? null;
  useEffect(() => setChoice(null), [end.cable_end.id]);
  const firstCh = end.channel_map?.[0]?.head.channel ?? 1;
  if (!head) return null;

  return (
    <div className="space-y-3">
      <Picture
        head={head.name}
        confirmed={otherName}
        confirmedBy={other ? `confirmed · ${who(other.user)}` : 'confirmed'}
        mine={tail}
        minePairs={(end.channel_map ?? []).map((p) => [p.head.channel, p.tail.channel])}
        confirmedPairs={otherMap?.map((p) => [p.head.channel, p.tail.channel]) ?? null}
      />
      <p className="text-[16px] font-semibold text-gray-900 dark:text-white">{head.name} can only be on one of them.</p>

      <div className="grid grid-cols-2 gap-2">
        <Side title={`${tail} · this run`} run={run} map={end.channel_map} tone="conflict" />
        <Side
          title={`${otherName} · confirmed`}
          run={otherRun}
          map={otherMap}
          tone="matched"
          fallback={other ? `Confirmed by ${who(other.user)}, ${shortWhen(other.decided_at)}` : 'Confirmed earlier'}
        />
      </div>
      <div className="rounded-xl border border-gray-200 p-2 dark:border-gray-700">
        <div className="mb-0.5 text-[12px] font-semibold text-gray-800 dark:text-gray-100">
          {tail} on {head.name}, this run
        </div>
        <Waves site={site} runId={run.id} tailId={d.cable_end.id} headId={head.id} />
        <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">Blue = head, orange = tail, lined up as the run did.</p>
      </div>
      <p className="text-[12.5px] text-gray-700 dark:text-gray-200">If the run says {head.name} again, they may be on the same feeder: check on site.</p>

      {canSettle && !choice && (
        <div className="grid grid-cols-2 gap-2">
          <ChoiceButton onClick={() => setChoice('replace')} head={head.name} tail={tail} ch={firstCh} title={`It is ${tail}`} sub={`replace ${otherName}'s result`} />
          <ChoiceButton onClick={() => setChoice('reject')} head={head.name} tail={otherName} ch={firstCh} title={`It is ${otherName}`} sub="this run is not right" />
        </div>
      )}
      {canSettle && choice && card(choice, () => setChoice(null))}
    </div>
  );
}

/**
 * One head, two tails: the confirmed one above (✓), this run's below (!). Lines in their channels'
 * colours, one strand per channel pair (the badges carry the state). The confirmed result's pairs
 * when its run was read; else one strand per head channel of this run's.
 */
function Picture({
  head,
  confirmed,
  confirmedBy,
  mine,
  minePairs,
  confirmedPairs,
}: {
  head: string;
  confirmed: string;
  confirmedBy: string;
  mine: string;
  minePairs: number[][];
  confirmedPairs: number[][] | null;
}) {
  // The head in the middle of the left; the confirmed tail above on the right, this run's below.
  const H = 124;
  const y1 = 28;
  const y2 = 84;
  const hy = (y1 + y2) / 2;
  // Strands: each head channel in order at the head, each to its tail channel's place at the tail.
  // Its channels not known (the run not loaded yet): one grey line box to box, not a made-up
  // ch → same ch (lines audit P10).
  const strands = (pairs: number[][] | null, y: number): WireLine[] => {
    if (!pairs?.length) return [{ y1: hy, y2: y, color: 'var(--color-gray-400)', width: 2.5 }];
    const ps = pairs;
    const hs = [...ps].sort((a, b) => a[0] - b[0]);
    const ts = ps.map((p) => p[1]).sort((a, b) => a - b);
    const k = hs.length;
    const off = (i: number) => (i - (k - 1) / 2) * 4;
    return hs.map(([h, t], i) => ({ y1: hy + off(i), y2: y + off(ts.indexOf(t)), color: chColor(h), width: 2.5 }));
  };
  return (
    <Wires
      height={H}
      label={`${head} with ${confirmed} (confirmed) and ${mine} (this run)`}
      leftW="30%"
      rightW="32%"
      left={[{ key: 'h', y: hy, node: <EndBox side="head" name={head} size="md" /> }]}
      right={[
        { key: 'c', y: y1, node: <EndBox side="tail" name={confirmed} size="md" /> },
        { key: 'cb', y: y1 + 24, node: <div className="truncate text-center text-[10.5px] text-success-700 dark:text-success-400">{confirmedBy}</div> },
        { key: 'm', y: y2, node: <EndBox side="tail" name={mine} size="md" /> },
        { key: 'mb', y: y2 + 24, node: <div className="text-center text-[10.5px] text-error-700 dark:text-error-400">this run</div> },
      ]}
      lines={[...strands(confirmedPairs, y1), ...strands(minePairs, y2)]}
      badges={[
        { k: 'matched', x: 55, y: (hy + y1) / 2 - 2, r: 10 },
        { k: 'conflict', x: 55, y: (hy + y2) / 2 + 2, r: 10 },
      ]}
    />
  );
}

/** One tail's phases against the head at its own run: two thin bars per phase, ✓ or ✕. */
function Side({ title, run, map, tone, fallback }: { title: string; run: RunView | null; map: ChannelPair[] | null; tone: 'matched' | 'conflict'; fallback?: string }) {
  const rows = (map ?? []).filter((p) => typeof p.rms_head === 'number');
  const readings = run?.result?.detail?.channels ?? [];
  const read = (dev: string, ch: number) => readings.find((r) => r.device_id === dev && r.channel === ch);
  const top = Math.max(1e-9, ...rows.flatMap((p) => [p.rms_head, p.rms_tail]));
  return (
    <div className={['rounded-xl border p-2', tone === 'matched' ? 'border-success-400 dark:border-success-500/50' : 'border-error-300 dark:border-error-500/50'].join(' ')}>
      <div className="mb-1 truncate text-[12px] font-semibold text-gray-800 dark:text-gray-100">{title}</div>
      {rows.length === 0 ? (
        <p className="text-[11.5px] text-gray-600 dark:text-gray-300">{fallback}</p>
      ) : (
        <div className="space-y-1.5">
          {rows.map((p) => {
            const why = phaseWhy(p, { head: read(p.head.device_id, p.head.channel), tail: read(p.tail.device_id, p.tail.channel) }, run?.thresholds?.rms_ratio_max ?? 1.5);
            return (
              <div key={`${p.head.channel}-${p.tail.channel}`} className="text-[11px]">
                <div className="flex items-center gap-1">
                  <span className="inline-block size-2 rounded-full" style={{ background: chColor(p.head.channel) }} />
                  ch{p.head.channel}→ch{p.tail.channel}
                  <span className={['ml-auto', why ? 'text-error-700 dark:text-error-400' : 'text-success-700 dark:text-success-400'].join(' ')}>{why ? '✕' : '✓'}</span>
                </div>
                <div className="mt-0.5 h-1.5 rounded-full bg-blue-600" style={{ width: `${(p.rms_head / top) * 100}%` }} />
                <div className="mt-0.5 h-1.5 rounded-full bg-orange-500" style={{ width: `${(p.rms_tail / top) * 100}%` }} />
                <div className="tabular-nums text-gray-600 dark:text-gray-300">
                  {p.rms_head.toFixed(1)} / {p.rms_tail.toFixed(1)} A{why ? ` · ${why}` : ''}
                </div>
              </div>
            );
          })}
          <p className="text-[10.5px] text-gray-500 dark:text-gray-400">head / tail, at its run{fallback ? ` · ${fallback.replace('Confirmed by ', 'by ')}` : ''}</p>
        </div>
      )}
    </div>
  );
}

function ChoiceButton({ onClick, head, tail, title, sub, ch }: { onClick: () => void; head: string; tail: string; title: string; sub: string; ch: number }) {
  return (
    <button type="button" onClick={onClick} className="cursor-pointer rounded-xl border-2 border-brand-300 bg-white p-2 text-left hover:border-brand-500 dark:bg-gray-900">
      {/* What the choice makes of it: this head on this tail, confirmed. */}
      <Wires
        height={30}
        leftW="45%"
        rightW="45%"
        left={[{ key: 'h', y: 15, node: <EndBox side="head" name={head} /> }]}
        right={[{ key: 't', y: 15, node: <EndBox side="tail" name={tail} /> }]}
        lines={[{ y1: 15, y2: 15, color: chColor(ch), width: 3 }]}
        badges={[{ k: 'matched', y: 15, r: 7 }]}
      />
      <div className="mt-1 text-[14px] font-bold text-gray-900 dark:text-white">{title}</div>
      <div className="text-[12px] text-gray-600 dark:text-gray-300">→ {sub}</div>
    </button>
  );
}
