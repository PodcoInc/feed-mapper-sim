import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { appApi, AppError, type CableEnd, type Candidate, type ChannelPair, type Overlay, type RunView, type Wave } from '../api/app';
import { phaseWhy, readingWhy, runWires } from './explain';
import { WirePairLabel } from './WireLabel';

const NO_READING = ['no_current', 'clipped', 'capture_missing'];
const HEAD = '#2563eb';
const TAIL = '#ea7a12';
/** At most this many heads that do not fit are named; the rest are counted. */
const NAMED = 3;

/**
 * Why a run found this head for a tail (design E1), only from what the run stored: ① each phase's
 * head and tail current at the run, side by side; ② each phase's waveforms on one axis as the run
 * lined them up (GET …/overlay); ③ the other heads: which fit on every phase, which do not and on
 * which phase, which were not compared, then the two margins the engine kept (this tail over its
 * next head, the head over its other tails) against the run's margin_min.
 */
export function WhyMatch({ site, run, tailId, headId, map, cableEnds }: { site: string; run: RunView; tailId: string; headId: string; map: ChannelPair[]; cableEnds: CableEnd[] }) {
  return (
    <div className="space-y-3">
      <Block n="①" title="Each phase's current" note="At the run, not now: RMS over the part both ends were compared on.">
        <PhaseBars run={run} map={map} />
      </Block>
      <Block n="②" title="Waveforms on top of each other" note="Blue = head, orange = tail, lined up as the run did; amps as recorded (not resized).">
        <Waves site={site} run={run} runId={run.id} tailId={tailId} headId={headId} />
      </Block>
      <Block n="③" title="Compared with the other heads">
        <Others run={run} tailId={tailId} headId={headId} cableEnds={cableEnds} />
      </Block>
    </div>
  );
}

export function Block({ n, title, note, tag, children }: { n: string; title: string; note?: string; tag?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-gray-200 p-2.5 dark:border-gray-700">
      <div className="mb-1.5 text-[13px] font-semibold text-gray-800 dark:text-gray-100">
        {n} {title}
        {tag && <span className="ml-1.5 text-[11px] font-semibold text-warning-700 dark:text-warning-400">{tag}</span>}
      </div>
      {children}
      {note && <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">{note}</p>}
    </div>
  );
}

export function Bar({ frac, color, label }: { frac: number; color: string; label: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <div className="h-2.5 flex-1 rounded-full bg-gray-100 dark:bg-gray-800">
        <div className="h-2.5 rounded-full" style={{ width: `${Math.max(2, Math.min(100, frac * 100))}%`, background: color }} />
      </div>
      <span className="w-20 text-right tabular-nums text-gray-700 dark:text-gray-200">{label}</span>
    </div>
  );
}

/**
 * Charts drawn at one scale (`SameScale` around them, `Waves shared`): each reports its largest
 * amplitude and all draw at the largest, so sizes compare across candidates. Off unless asked.
 */
const ScaleCtx = createContext<{ amp: number; report: (key: string, amp: number) => void } | null>(null);
export function SameScale({ children }: { children: React.ReactNode }) {
  const [amps, setAmps] = useState<Record<string, number>>({});
  const report = useCallback((key: string, amp: number) => setAmps((cur) => (cur[key] === amp ? cur : { ...cur, [key]: amp })), []);
  const amp = Math.max(0, ...Object.values(amps));
  return <ScaleCtx.Provider value={{ amp, report }}>{children}</ScaleCtx.Provider>;
}

/** ②: one small chart per channel pair, from the server's overlay; "no longer kept" on 410. `shared`: at the SameScale around it. */
export function Waves({
  site,
  runId,
  tailId,
  headId,
  shared = false,
  run,
}: {
  site: string;
  runId: string;
  tailId: string;
  headId: string;
  shared?: boolean;
  /** The run: each channel's wire (L) as it recorded them, for the labels (the overlay has none). */
  run?: RunView | null;
}) {
  const wires = useMemo(() => (run ? runWires(run.result?.pairs ?? []) : null), [run]);
  const scale = useContext(ScaleCtx);
  const { user = '' } = useParams();
  const api = useMemo(() => appApi(user), [user]);
  const [ov, setOv] = useState<Overlay | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setOv(null);
    setErr(null);
    api
      .overlay(site, runId, tailId, headId)
      .then(setOv)
      .catch((e) =>
        setErr(e instanceof AppError && e.status === 410 ? 'The recording is no longer kept, so the waveforms cannot be shown. The result still stands.' : 'The waveforms could not be loaded.'),
      );
  }, [api, site, runId, tailId, headId]);
  // Its largest amplitude, for a shared scale.
  const own = ov ? Math.max(1e-9, ...ov.channels.flatMap((c) => [c.head_wave, c.tail_wave]).flatMap(pts).map(([, a]) => Math.abs(a))) : 0;
  const report = shared ? scale?.report : undefined;
  useEffect(() => {
    if (report && own) report(`${headId}|${tailId}`, own);
  }, [report, own, headId, tailId]);
  if (err) return <p className="text-[12px] text-gray-600 dark:text-gray-300">{err}</p>;
  if (!ov) return <p className="text-[12px] text-gray-500">Loading…</p>;
  return (
    <div className="space-y-1.5">
      {ov.channels.map((c) => (
        <div key={`${c.head.channel}-${c.tail.channel}`}>
          <div className="flex items-center gap-1 text-[11px] text-gray-600 dark:text-gray-300">
            <WirePairLabel
              h={{ ch: c.head.channel, wire: wires?.get(headId)?.get(c.head.channel) }}
              t={{ ch: c.tail.channel, wire: wires?.get(tailId)?.get(c.tail.channel) }}
              phases={ov.channels.length}
            />
          </div>
          <Chart from={ov.from_ms} to={ov.to_ms} waves={[c.head_wave, c.tail_wave]} amp={shared && scale?.amp ? scale.amp : undefined} />
        </div>
      ))}
    </div>
  );
}

const pts = (w: Wave): [number, number][] =>
  w.mode === 'raw' ? w.t_ms.map((t, i) => [t, w.amps[i]]) : w.t_ms.flatMap((t, i) => [[t, w.min[i]], [t + w.bucket_ms / 2, w.max[i]]] as [number, number][]);

function Chart({ from, to, waves, amp: at }: { from: number; to: number; waves: Wave[]; amp?: number }) {
  const W = 320;
  const H = 70;
  const all = waves.map(pts);
  const amp = at ?? Math.max(1e-9, ...all.flat().map(([, a]) => Math.abs(a)));
  const x = (t: number) => ((t - from) / (to - from)) * W;
  const y = (a: number) => H / 2 - (a / amp) * (H / 2 - 3);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block w-full rounded bg-gray-50 dark:bg-gray-800/60" aria-hidden>
      <line x1={0} y1={H / 2} x2={W} y2={H / 2} stroke="var(--color-gray-200)" />
      {all.map((p, i) => (
        <polyline
          key={i}
          fill="none"
          stroke={i === 0 ? HEAD : TAIL}
          strokeWidth={i === 0 ? 2.2 : 1.5}
          strokeDasharray={i === 0 ? undefined : '4 2'}
          points={p
            .filter(([t]) => t >= from && t <= to)
            .map(([t, a]) => `${x(t).toFixed(1)},${y(a).toFixed(1)}`)
            .join(' ')}
        />
      ))}
    </svg>
  );
}

/** ③: the run's other heads for this tail, and the two margins it kept. */
function Others({ run, tailId, headId, cableEnds }: { run: RunView; tailId: string; headId: string; cableEnds: CableEnd[] }) {
  const readings = run.result?.detail?.channels ?? [];
  const read = (device: string, ch: number) => readings.find((r) => r.device_id === device && r.channel === ch);
  const ratioMax = run.thresholds?.rms_ratio_max ?? 1.5;
  const marginMin = run.thresholds?.margin_min ?? 0.02;
  const ends = run.result?.ends ?? [];
  const pairs = (run.result?.pairs ?? []).filter((p) => p.tail.id === tailId);
  const fits = pairs.filter((p) => p.channel_map.every((c) => c.same_line));
  const misfits = pairs
    .filter((p) => !p.channel_map.every((c) => c.same_line))
    .sort((a, b) => b.score - a.score)
    .map((p) => {
      const c = p.channel_map.find((x) => !x.same_line)!;
      const why = phaseWhy(c, { head: read(c.head.device_id, c.head.channel), tail: read(c.tail.device_id, c.tail.channel) }, ratioMax) ?? 'does not fit';
      return `${p.head.name} (ch${c.head.channel} ${why.charAt(0).toLowerCase()}${why.slice(1)})`;
    });
  const k = pairs[0]?.channel_map.length ?? 0;
  // Heads with as many phases that the run could not use at all (no reading on any phase).
  const phases = (id: string) => cableEnds.find((c) => c.id === id)?.channels.length;
  const notCompared = ends.filter((e) => e.cable_end.side === 'head' && NO_READING.includes(e.reason ?? '') && phases(e.cable_end.id) === k);
  const tailMargin = ends.find((e) => e.cable_end.id === tailId)?.margin ?? null;
  const headEnd = ends.find((e) => e.cable_end.id === headId);
  const headName = headEnd?.cable_end.name ?? pairs.find((p) => p.head.id === headId)?.head.name ?? 'The head';
  const tailName = ends.find((e) => e.cable_end.id === tailId)?.cable_end.name ?? 'this tail';
  const by = (m: number) => `by ${m.toFixed(3)} (needs ≥ ${marginMin})`;
  const headM = headEnd?.margin ?? null;
  const tailLine =
    tailMargin === null ? 'How far ahead of the next head is not kept for this run.' : tailMargin >= 0.99 ? 'No other head came near.' : `Fits better than the next head ${by(tailMargin)}.`;
  const headLine =
    headM === null
      ? `How far ${headName} prefers ${tailName} is not kept for this run.`
      : headM >= 0.99
        ? `${headName}: no other tail came near.`
        : `${headName} also prefers ${tailName} over its other tails, ${by(headM)}.`;
  const ok = (m: number | null) => m !== null && m >= marginMin;
  return (
    <div className="space-y-1 text-[12.5px] text-gray-800 dark:text-gray-100">
      <p>
        <span className="text-gray-500 dark:text-gray-400">Fit on every phase: </span>
        {fits.length <= 1 ? (
          <b>only {fits[0]?.head.name ?? headName}</b>
        ) : (
          <b>{fits.map((p) => p.head.name).join(', ')}</b>
        )}
      </p>
      {misfits.length > 0 && (
        <p>
          <span className="text-gray-500 dark:text-gray-400">Do not fit: </span>
          {misfits.slice(0, NAMED).join(' · ')}
          {misfits.length > NAMED && ` · and ${misfits.length - NAMED} more`}
        </p>
      )}
      {notCompared.length > 0 && (
        <p>
          <span className="text-gray-500 dark:text-gray-400">Not compared: </span>
          {notCompared.map((e) => `${e.cable_end.name} (${readingWhy(undefined, e.reason)})`).join(' · ')}
        </p>
      )}
      <p className={ok(tailMargin) ? 'text-success-700 dark:text-success-400' : 'text-warning-700'}>
        {ok(tailMargin) ? '✓' : '!'} {tailLine}
      </p>
      <p className={ok(headM) ? 'text-success-700 dark:text-success-400' : 'text-warning-700'}>
        {ok(headM) ? '✓' : '!'} {headLine}
      </p>
    </div>
  );
}

/** Each channel pair's head and tail current at the run (overlap RMS), as bars, with ✓ or ✕ and why. */
export function PhaseBars({ run, map }: { run: RunView; map: ChannelPair[] }) {
  const readings = run.result?.detail?.channels ?? [];
  const read = (device: string, ch: number) => readings.find((r) => r.device_id === device && r.channel === ch);
  const ratioMax = run.thresholds?.rms_ratio_max ?? 1.5;
  const rows = map.filter((p) => typeof p.rms_head === 'number');
  const top = Math.max(1e-9, ...rows.flatMap((p) => [p.rms_head, p.rms_tail]));
  return (
<div className="space-y-1.5">
        {rows.map((p) => {
          const why = phaseWhy(p, { head: read(p.head.device_id, p.head.channel), tail: read(p.tail.device_id, p.tail.channel) }, ratioMax);
          return (
            <div key={`${p.head.channel}-${p.tail.channel}`} className="grid grid-cols-[auto_1fr_auto] items-center gap-2 text-[12px]">
              <WirePairLabel h={{ ch: p.head.channel, wire: p.head.phase }} t={{ ch: p.tail.channel, wire: p.tail.phase }} phases={rows.length} />
              <div className="space-y-0.5">
                <Bar frac={p.rms_head / top} color={HEAD} label={`head ${p.rms_head.toFixed(1)} A`} />
                <Bar frac={p.rms_tail / top} color={TAIL} label={`tail ${p.rms_tail.toFixed(1)} A`} />
              </div>
              <span className={why ? 'text-error-700' : 'text-success-700'}>{why ? `✕ ${why}` : '✓'}</span>
            </div>
          );
        })}
      </div>
  );
}

/**
 * Why a run could not tell which head (design: Cannot tell): each candidate (up to three) side by
 * side, ① its phases' currents with this tail's, ② the tail's waveforms on it as the run lined them
 * up (they overlap as well on each: that is why), ③ the margin the run kept between the best two
 * that fit on every phase, and whom a candidate is already matched to.
 */
export function WhyCannotTell({ site, run, tailId, cands, picked }: { site: string; run: RunView; tailId: string; cands: Candidate[]; picked?: string | null }) {
  const marginMin = run.thresholds?.margin_min ?? 0.02;
  const shown = cands.slice(0, 3);
  // The head picked below: ringed, and said so.
  const ring = (id: string) => (id === picked ? '-mx-1.5 rounded-lg px-1.5 py-1 ring-2 ring-brand-500' : '');
  const mark = (id: string) =>
    id === picked ? <span className="ml-1.5 rounded-full bg-brand-500 px-1.5 py-px text-[10.5px] font-semibold text-white">picked</span> : null;
  const pairOf = (head: string) => (run.result?.pairs ?? []).find((p) => p.head.id === head && p.tail.id === tailId);
  const end = (run.result?.ends ?? []).find((e) => e.cable_end.id === tailId);
  // The margin is between the best two heads that fit on every phase, by score (the run's own).
  const fit = (run.result?.pairs ?? [])
    .filter((p) => p.tail.id === tailId && p.channel_map.every((c) => c.same_line))
    .sort((a, b) => b.score - a.score);
  const m = end?.margin ?? null;
  const marginLine =
    m === null || fit.length === 0
      ? null
      : fit.length === 1
        ? `Only ${fit[0].head.name} fits on every phase, but it fits another tail as well.`
        : m < marginMin
          ? `${fit[0].head.name} fits better than ${fit[1].head.name} by ${m < 0.001 ? 'less than 0.001' : `only ${m.toFixed(3)}`} (needs ≥ ${marginMin} to tell).`
          : `${fit[0].head.name} fits best, by ${m.toFixed(3)}, but it could not be paired with this tail.`;
  return (
    <div className="space-y-3">
      <Block n="①" title="Each candidate's current, with this tail's" note="At the run, not now: RMS over the part both ends were compared on.">
        <div className="space-y-2.5">
          {shown.map((c) => {
            const p = pairOf(c.cable_end.id);
            return (
              <div key={c.cable_end.id} className={ring(c.cable_end.id)}>
                <div className="text-[12px] font-semibold text-gray-800 dark:text-gray-100">
                  {c.cable_end.name}
                  {mark(c.cable_end.id)}
                </div>
                {p ? <PhaseBars run={run} map={p.channel_map} /> : <p className="text-[12px] text-gray-500">Not in this run's comparisons.</p>}
              </div>
            );
          })}
        </div>
      </Block>
      <Block n="②" title="This tail on each candidate" note="Blue = head, orange = tail, lined up as the run did. They fit as well on each: that is why it cannot tell.">
        <div className="space-y-3">
          {shown.map((c) => (
            <div key={c.cable_end.id} className={ring(c.cable_end.id)}>
              <div className="mb-0.5 text-[12px] font-semibold text-gray-800 dark:text-gray-100">
                On {c.cable_end.name}
                {mark(c.cable_end.id)}
              </div>
              <Waves site={site} run={run} runId={run.id} tailId={tailId} headId={c.cable_end.id} />
            </div>
          ))}
        </div>
      </Block>
      <Block n="③" title="How close they are">
        <div className="space-y-1 text-[12.5px] text-gray-800 dark:text-gray-100">
          {marginLine && <p>{marginLine}</p>}
          {cands
            .filter((c) => c.matched_to)
            .map((c) => (
              <p key={c.cable_end.id}>
                {c.cable_end.name} is already matched to {c.matched_to!.name}.
              </p>
            ))}
          {cands.length > shown.length && <p className="text-gray-500">And {cands.length - shown.length} more candidates.</p>}
        </div>
      </Block>
    </div>
  );
}

/**
 * Phases unclear, one head (the app): ① each phase's current (how alike, when that is the cause),
 * ② the run's best guess as waveforms. The run's figures (shape difference, lead) are the portal's.
 */
export function WhyPhases({ site, run, tailId, cand, first, waves = true }: { site: string; run: RunView; tailId: string; cand: Candidate; first: React.ReactNode; waves?: boolean }) {
  const marginMin = run.thresholds?.margin_min ?? 0.02;
  const pair = (run.result?.pairs ?? []).find((p) => p.head.id === cand.cable_end.id && p.tail.id === tailId);
  const m = pair?.channel_margin ?? cand.channel_margin ?? null;
  const alike = !!pair?.lags_agree && m !== null && m < marginMin;
  // How alike the phases' currents are (the head's, at the run): the spread of the three.
  const rms = (pair?.channel_map ?? []).map((c) => c.rms_head).filter((x) => Number.isFinite(x));
  const spread = rms.length > 1 ? Math.max(...rms) - Math.min(...rms) : null;
  return (
    <div className="space-y-3">
      <Block n="①" title="Each phase's current" tag={alike && spread !== null ? `all within ${spread < 0.1 ? '0.1' : spread.toFixed(1)} A` : undefined}>
        {first}
      </Block>
      {waves && (
        <Block
          n="②"
          title="The run's best guess of which phase is which"
          note={
            alike
              ? 'Blue = head, orange = tail, lined up as the run did. A guess only: with currents this alike, another order lines up almost as well.'
              : 'Blue = head, orange = tail, lined up as the run did. A guess only: set the phases from the phase marks.'
          }
        >
          <Waves site={site} run={run} runId={run.id} tailId={tailId} headId={cand.cable_end.id} />
        </Block>
      )}
    </div>
  );
}

/**
 * Phases unclear, several heads (the app): ① each head's current with this tail's, ② this tail on
 * each head as waveforms at one scale (so a head reading more shows), in the run's order.
 */
export function WhyCandidates({ site, run, tailId, cands }: { site: string; run: RunView; tailId: string; cands: Candidate[] }) {
  const pairs = (run.result?.pairs ?? []).filter((p) => p.tail.id === tailId);
  const shown = cands
    .map((c) => ({ c, p: pairs.find((p) => p.head.id === c.cable_end.id) }))
    .sort((a, b) => (b.p?.score ?? 0) - (a.p?.score ?? 0))
    .slice(0, 3);
  return (
    <div className="space-y-3">
      <Block n="①" title="Each head's current, with this tail's" note="At the run, not now: RMS over the part both ends were compared on. A clamp meter on site can check them.">
        <div className="space-y-2.5">
          {shown.map(({ c, p }) => (
            <div key={c.cable_end.id}>
              <div className="text-[12px] font-semibold text-gray-800 dark:text-gray-100">{c.cable_end.name}</div>
              {p ? <PhaseBars run={run} map={p.channel_map} /> : <p className="text-[12px] text-gray-500">Not in this run's comparisons.</p>}
            </div>
          ))}
        </div>
      </Block>
      <Block n="②" title="This tail on each head" note="Blue = head, orange = tail, lined up as the run did, all at one scale: a head that reads more shows bigger.">
        <SameScale>
          <div className="space-y-3">
            {shown.map(({ c }) => (
              <div key={c.cable_end.id}>
                <div className="mb-0.5 text-[12px] font-semibold text-gray-800 dark:text-gray-100">On {c.cable_end.name}</div>
                <Waves site={site} run={run} runId={run.id} tailId={tailId} headId={c.cable_end.id} shared />
              </div>
            ))}
          </div>
        </SameScale>
      </Block>
      {cands.length > shown.length && <p className="text-[12px] text-gray-500">And {cands.length - shown.length} more.</p>}
    </div>
  );
}

/**
 * The evidence for a head the user picks (TailCard's pick area), from the run only. Cannot tell: the
 * pair's ① phase currents with ✓ / ✕ and ② the tail on that head as the run lined them up.
 * Phases unclear, once the user set the phases: ① each SET pair's head and tail current at the run
 * (the order is the user's, so no ✓ / ✕), ② the run's best guess as waveforms, labelled so.
 */
export function PickEvidence({
  site,
  run,
  tailId,
  headId,
  setPairs,
  cableEnds,
}: {
  site: string;
  run: RunView;
  tailId: string;
  headId: string;
  setPairs?: number[][] | null;
  cableEnds: CableEnd[];
}) {
  const pair = (run.result?.pairs ?? []).find((p) => p.head.id === headId && p.tail.id === tailId);
  if (!pair) return null;
  const readings = run.result?.detail?.channels ?? [];
  const ce = (id: string) => cableEnds.find((c) => c.id === id);
  const head = ce(headId);
  const tail = ce(tailId);
  const read = (dev: string | undefined, ch: number) => readings.find((r) => r.device_id === dev && r.channel === ch);
  // Each channel's wire (L) as the run recorded them: the labels of a phase order set by hand.
  const wires = runWires(run.result?.pairs ?? []);
  if (setPairs && head && tail) {
    const rows = setPairs.map(([h, t]) => ({ h, t, ha: read(head.device_id, h), ta: read(tail.device_id, t) }));
    const top = Math.max(1e-9, ...rows.flatMap((r) => [r.ha?.rms_a ?? 0, r.ta?.rms_a ?? 0]));
    return (
      <div className="mt-2 space-y-2">
        <Block n="①" title="Your phase order: each pair's current" note="At the run, not now (RMS over the recording). The order is yours: the run did not measure it.">
          <div className="space-y-1.5">
            {rows.map((r) => (
              <div key={`${r.h}-${r.t}`} className="grid grid-cols-[auto_1fr] items-center gap-2 text-[12px]">
                <WirePairLabel h={{ ch: r.h, wire: wires?.get(headId)?.get(r.h) }} t={{ ch: r.t, wire: wires?.get(tailId)?.get(r.t) }} phases={rows.length} />
                <div className="space-y-0.5">
                  <Bar frac={(r.ha?.rms_a ?? 0) / top} color={HEAD} label={r.ha ? `head ${r.ha.rms_a.toFixed(1)} A` : 'head —'} />
                  <Bar frac={(r.ta?.rms_a ?? 0) / top} color={TAIL} label={r.ta ? `tail ${r.ta.rms_a.toFixed(1)} A` : 'tail —'} />
                </div>
              </div>
            ))}
          </div>
        </Block>
        <Block n="②" title="The run's best guess of which phase is which" note="Blue = head, orange = tail, in the run's order, which may not be yours.">
          <Waves site={site} run={run} runId={run.id} tailId={tailId} headId={headId} />
        </Block>
      </div>
    );
  }
  return (
    <div className="mt-2 space-y-2">
      <Block n="①" title={`${pair.head.name} with this tail`} note="At the run, not now: RMS over the part both ends were compared on.">
        <PhaseBars run={run} map={pair.channel_map} />
      </Block>
      <Block n="②" title={`This tail on ${pair.head.name}`} note="Blue = head, orange = tail, lined up as the run did.">
        <Waves site={site} run={run} runId={run.id} tailId={tailId} headId={headId} />
      </Block>
    </div>
  );
}
