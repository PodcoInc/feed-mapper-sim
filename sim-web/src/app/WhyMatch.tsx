import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { appApi, AppError, type CableEnd, type Candidate, type ChannelPair, type Overlay, type RunView, type Wave } from '../api/app';
import { channelMiss, phaseWhy, readingWhy, runWires, windowWords, wireMissShort, wireMissWords, type WireMiss } from './explain';
import { byRunFit, noneCloseOf, standOf } from './rank';
import { RunCurves } from './RunCurve';
import { WirePairLabel } from './WireLabel';

const NO_READING = ['no_current', 'clipped', 'capture_missing'];
const HEAD = '#2563eb';
const TAIL = '#ea7a12';

/** Why a run found this head for a tail, only from what the run stored (② from GET …/overlay). */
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

/** Charts drawn at one scale (`Waves shared`), so sizes compare across candidates. Off unless asked. */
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
      {windowWords(ov.window_reason, ov.from_ms) && <p className="text-[11px] text-gray-500 dark:text-gray-400">{windowWords(ov.window_reason, ov.from_ms)}</p>}
    </div>
  );
}

const pts = (w: Wave): [number, number][] =>
  w.mode === 'raw' ? w.t_ms.map((t, i) => [t, w.amps[i]]) : w.mode === 'cycle_rms' ? w.t_ms.map((t, i) => [t, w.rms[i]]) : w.t_ms.flatMap((t, i) => [[t, w.min[i]], [t + w.bucket_ms / 2, w.max[i]]] as [number, number][]);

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

/** A channel pair's wire, as the run recorded it (L1; "L" on one phase); no phase recorded: its channel. */
const wireOf = (c: ChannelPair, phases: number) => (phases <= 1 ? 'L' : c.tail.phase ? `L${c.tail.phase}` : `ch${c.tail.channel}`);

/** Why a head does not fit, wire by wire (③ folded): from the run's limits only, in plain words. */
export function missesOf(run: RunView, map: ChannelPair[]): WireMiss[] {
  const th = { minAmps: run.thresholds?.min_amps, ratioMax: run.thresholds?.rms_ratio_max, nrmseMax: run.thresholds?.nrmse_max };
  return map
    .map((c) => ({ c, k: channelMiss(c, th) }))
    .filter((x) => x.k !== 'same')
    .map((x) => ({ wire: wireOf(x.c, map.length), kind: x.k as WireMiss['kind'] }));
}

/** ③: the run's other heads; those that came near with why, the rest only counted (the portal's Why keeps every head). */
export function Others({ run, tailId, headId, cableEnds, margins = true }: { run: RunView; tailId: string; headId?: string; cableEnds: CableEnd[]; margins?: boolean }) {
  const marginMin = run.thresholds?.margin_min ?? 0.02;
  const ends = run.result?.ends ?? [];
  const pairs = (run.result?.pairs ?? []).filter((p) => p.tail.id === tailId);
  const fits = pairs.filter((p) => p.channel_map.every((c) => c.same_line));
  const misfits = pairs.filter((p) => !p.channel_map.every((c) => c.same_line)).sort(byRunFit(run));
  // Came near: some of its wires fit, or every miss is the size only (they move together).
  const cameNear = (p: (typeof pairs)[number]) => p.channel_map.some((c) => c.same_line) || missesOf(run, p.channel_map).every((m) => m.kind === 'size');
  const near = misfits.filter(cameNear);
  const far = misfits.length - near.length;
  const k = pairs[0]?.channel_map.length ?? 0;
  // Heads with as many phases that the run could not use at all (no reading on any phase).
  const phases = (id: string) => cableEnds.find((c) => c.id === id)?.channels.length;
  const notCompared = ends.filter((e) => e.cable_end.side === 'head' && NO_READING.includes(e.reason ?? '') && phases(e.cable_end.id) === k);
  const tailMargin = ends.find((e) => e.cable_end.id === tailId)?.margin ?? null;
  const headEnd = ends.find((e) => e.cable_end.id === headId);
  const headName = headEnd?.cable_end.name ?? pairs.find((p) => p.head.id === headId)?.head.name ?? 'The head';
  const tailName = ends.find((e) => e.cable_end.id === tailId)?.cable_end.name ?? 'this tail';
  const headM = headEnd?.margin ?? null;
  // The head's other tails, the same way: which fit on every phase, which came near.
  const headPairs = headId ? (run.result?.pairs ?? []).filter((p) => p.head.id === headId) : [];
  const headFits = headPairs.filter((p) => p.channel_map.every((c) => c.same_line)).length;
  const headNear = headPairs.filter((p) => !p.channel_map.every((c) => c.same_line) && cameNear(p)).length;
  // How near the next came, in words only (the figures are the portal's); "came near" from the
  // candidates themselves, not from the margin's value (kxk-9: no rival is the nrmse limit minus the fit).
  const ok = (m: number | null) => m !== null && m >= marginMin;
  const tailStand = standOf({ fits: fits.length, near: near.length }, tailMargin, marginMin);
  const headStand = standOf({ fits: headFits, near: headNear }, headM, marginMin);
  if (margins && headId && fits.length === 1 && fits[0].head.id === headId && near.length === 0 && notCompared.length === 0 && ok(tailMargin) && ok(headM))
    return (
      <p className="text-[12.5px] text-success-700 dark:text-success-400">
        ✓ Only {headName} fits; no other head or tail {tailStand === 'alone' && headStand === 'alone' ? 'came near' : 'fits as well'}.
      </p>
    );
  const tailLine = tailStand === null ? null : tailStand === 'alone' ? 'No other head came near.' : tailStand === 'ahead' ? 'No other head fits as well.' : 'Another head fits almost as well.';
  const headLine =
    headStand === null
      ? null
      : headStand === 'alone'
        ? `${headName}: no other tail came near.`
        : headStand === 'ahead'
          ? `${headName} fits ${tailName} better than its other tails.`
          : `${headName} fits another tail almost as well.`;
  return (
    <div className="space-y-1 text-[12.5px] text-gray-800 dark:text-gray-100">
      <p>
        <span className="text-gray-500 dark:text-gray-400">Fits on every phase: </span>
        {fits.length === 0 ? <b>none</b> : fits.length === 1 ? <b>only {fits[0].head.name}</b> : <b>{fits.map((p) => p.head.name).join(' · ')}</b>}
      </p>
      {near.map((p) => (
        <p key={p.head.id}>
          <b>{p.head.name}</b>: {wireMissWords(tailName, missesOf(run, p.channel_map), p.channel_map.length) || 'does not fit'}
        </p>
      ))}
      {far > 0 && (
        <p className="text-gray-600 dark:text-gray-300">
          {near.length ? `And ${far} more do${far === 1 ? 'es' : ''} not fit at all.` : `${far === 1 ? 'The other head does' : `The other ${far} heads do`} not fit at all.`}
        </p>
      )}
      {notCompared.length > 0 && (
        <p>
          <span className="text-gray-500 dark:text-gray-400">Not compared: </span>
          {notCompared.map((e) => `${e.cable_end.name} (${readingWhy(undefined, e.reason)})`).join(' · ')}
        </p>
      )}
      {margins && tailLine && (
        <p className={ok(tailMargin) ? 'text-success-700 dark:text-success-400' : 'text-warning-700'}>
          {ok(tailMargin) ? '✓' : '!'} {tailLine}
        </p>
      )}
      {margins && headLine && (
        <p className={ok(headM) ? 'text-success-700 dark:text-success-400' : 'text-warning-700'}>
          {ok(headM) ? '✓' : '!'} {headLine}
        </p>
      )}
    </div>
  );
}

/** Each channel pair's head and tail current at the run (overlap RMS), as bars, with ✓ or ✕ and why. */
export function PhaseBars({ run, map }: { run: RunView; map: ChannelPair[] }) {
  const readings = run.result?.detail?.channels ?? [];
  const read = (device: string, ch: number) => readings.find((r) => r.device_id === device && r.channel === ch);
  const ratioMax = run.thresholds?.rms_ratio_max ?? 1.5;
  const th = { minAmps: run.thresholds?.min_amps, ratioMax: run.thresholds?.rms_ratio_max, nrmseMax: run.thresholds?.nrmse_max };
  const rows = map.filter((p) => typeof p.rms_head === 'number');
  const top = Math.max(1e-9, ...rows.flatMap((p) => [p.rms_head, p.rms_tail]));
  return (
<div className="space-y-1.5">
        {map.map((p) => {
          // A phase the run could not compare (no current, over range): still a row, so every phase shows.
          if (typeof p.rms_head !== 'number' || typeof p.rms_tail !== 'number') {
            const reading = phaseWhy(p, { head: read(p.head.device_id, p.head.channel), tail: read(p.tail.device_id, p.tail.channel) }, ratioMax);
            return (
              <div key={`${p.head.channel}-${p.tail.channel}`} className="grid grid-cols-[auto_1fr_auto] items-center gap-2 text-[12px]">
                <WirePairLabel h={{ ch: p.head.channel, wire: p.head.phase }} t={{ ch: p.tail.channel, wire: p.tail.phase }} phases={map.length} />
                <span className="text-gray-500 dark:text-gray-400">not compared</span>
                <span className="text-error-700">✕ {reading ?? 'No reading'}</span>
              </div>
            );
          }
          // A reading the run could not use says so (no current, over range); else the plain miss.
          const reading = phaseWhy(p, { head: read(p.head.device_id, p.head.channel), tail: read(p.tail.device_id, p.tail.channel) }, ratioMax);
          const miss = channelMiss(p, th);
          const why = p.same_line ? null : reading && /current|range/i.test(reading) ? reading : wireMissShort(miss === 'same' ? 'other' : miss);
          return (
            <div key={`${p.head.channel}-${p.tail.channel}`} className="grid grid-cols-[auto_1fr_auto] items-center gap-2 text-[12px]">
              <WirePairLabel h={{ ch: p.head.channel, wire: p.head.phase }} t={{ ch: p.tail.channel, wire: p.tail.phase }} phases={map.length} />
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

/** Why a run could not tell which head: each candidate (up to three) side by side. */
export function WhyCannotTell({ site, run, tailId, cands, picked }: { site: string; run: RunView; tailId: string; cands: Candidate[]; picked?: string | null }) {
  const marginMin = run.thresholds?.margin_min ?? 0.02;
  const shown = cands.slice(0, 3);
  const ring = (id: string) => (id === picked ? '-mx-1.5 rounded-lg px-1.5 py-1 ring-2 ring-brand-500' : '');
  const mark = (id: string) =>
    id === picked ? <span className="ml-1.5 rounded-full bg-brand-500 px-1.5 py-px text-[10.5px] font-semibold text-white">picked</span> : null;
  const pairOf = (head: string) => (run.result?.pairs ?? []).find((p) => p.head.id === head && p.tail.id === tailId);
  const end = (run.result?.ends ?? []).find((e) => e.cable_end.id === tailId);
  // The margin is between the best two heads that fit on every phase, as the run ranked them (score; kxk-9 nrmse).
  const fit = (run.result?.pairs ?? []).filter((p) => p.tail.id === tailId && p.channel_map.every((c) => c.same_line)).sort(byRunFit(run));
  const m = end?.margin ?? null;
  const tailName = end?.cable_end.name ?? 'this tail';
  // One head alike, but too loosely to be sure (weak_fit): not a rival case.
  const loose = end?.reason === 'weak_fit';
  // Several heads, none a close fit (kxk-8 on): said as loose, not as heads that fit as well.
  const noneClose = end?.reason === 'ambiguous' && noneCloseOf(run, tailId, cands.map((c) => c.cable_end.id));
  // In words only (the figures are the portal's).
  const names = fit.map((p) => p.head.name);
  const marginLine =
    fit.length === 0
      ? null
      : noneClose
        ? `${fit.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} fit on every phase, but none` : `${fit[0].head.name} fits on every phase, but not`} closely enough to be sure it is the same cable: ${tailName}'s head may not be in this run.`
        : loose
        ? `${fit[0].head.name} fits on every phase, but not closely enough to be sure it is the same cable.`
        : fit.length === 1
          ? `Only ${fit[0].head.name} fits on every phase, but it fits another tail as well.`
        : m === null || m < marginMin
          ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} look the same as ${tailName}: their currents move together with it.`
          : `${fit[0].head.name} fits best, but it could not be paired with ${tailName}.`;
  const others = (run.result?.pairs ?? []).filter((p) => p.tail.id === tailId && !p.channel_map.every((c) => c.same_line)).length;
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
      <Block
        n="②"
        title="This tail on each candidate"
        note={
          loose || noneClose
            ? 'Blue = head, orange = tail, lined up as the run did. Alike in shape, but not one line on top of the other: that is why it cannot tell.'
            : 'Blue = head, orange = tail, lined up as the run did. They fit as well on each: that is why it cannot tell.'
        }
      >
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
      <RunCurves site={site} run={run} tailId={tailId} heads={shown.map((c) => ({ id: c.cable_end.id, name: c.cable_end.name }))} n="③" loose={loose || noneClose} />
      <Block n="④" title="Compared with the other heads">
        <div className="space-y-1 text-[12.5px] text-gray-800 dark:text-gray-100">
          {marginLine && <p>{marginLine}</p>}
          {others > 0 && <p className="text-success-700 dark:text-success-400">✓ No other head comes near.</p>}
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

/** Phases unclear, one head. The run's figures (shape difference, lead) are the portal's. */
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
      {waves && <RunCurves site={site} run={run} tailId={tailId} heads={[{ id: cand.cable_end.id, name: cand.cable_end.name }]} n="③" />}
    </div>
  );
}

/** Phases unclear, several heads: waveforms at one scale, so a head reading more shows. */
export function WhyCandidates({ site, run, tailId, cands }: { site: string; run: RunView; tailId: string; cands: Candidate[] }) {
  const pairs = (run.result?.pairs ?? []).filter((p) => p.tail.id === tailId);
  const shown = cands
    .map((c) => ({ c, p: pairs.find((p) => p.head.id === c.cable_end.id) }))
    .sort((a, b) => (a.p && b.p ? byRunFit(run)(a.p, b.p) : a.p ? -1 : b.p ? 1 : 0))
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
      <RunCurves site={site} run={run} tailId={tailId} heads={shown.map(({ c }) => ({ id: c.cable_end.id, name: c.cable_end.name }))} n="③" />
      {cands.length > shown.length && <p className="text-[12px] text-gray-500">And {cands.length - shown.length} more.</p>}
    </div>
  );
}

/**
 * The evidence for a head the user picks (TailCard's pick area), from the run only. Phases unclear,
 * once the user set the phases: no ✓ / ✕ (the order is the user's), and ② is the run's best guess.
 */
export function PickEvidence({
  site,
  run,
  tailId,
  headId,
  setPairs,
  cableEnds,
  afterFirst = false,
}: {
  site: string;
  run: RunView;
  tailId: string;
  headId: string;
  setPairs?: number[][] | null;
  cableEnds: CableEnd[];
  /** In the sheet, under its own ① (each phase's current): that block is not repeated, and the numbers go on from ②. */
  afterFirst?: boolean;
}) {
  const num = (i: number) => ['①', '②', '③', '④', '⑤'][i + (afterFirst ? 1 : 0)];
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
        <Block n={num(0)} title="Your phase order: each pair's current" note="At the run, not now (RMS over the recording). The order is yours: the run did not measure it.">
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
        <Block n={num(1)} title="The run's best guess of which phase is which" note="Blue = head, orange = tail, in the run's order, which may not be yours.">
          <Waves site={site} run={run} runId={run.id} tailId={tailId} headId={headId} />
        </Block>
        <RunCurves site={site} run={run} tailId={tailId} heads={[{ id: headId, name: pair.head.name }]} n={num(2)} />
      </div>
    );
  }
  return (
    <div className="mt-2 space-y-2">
      {!afterFirst && (
        <Block n="①" title={`${pair.head.name} with this tail`} note="At the run, not now: RMS over the part both ends were compared on.">
          <PhaseBars run={run} map={pair.channel_map} />
        </Block>
      )}
      <Block n="②" title={`This tail on ${pair.head.name}`} note="Blue = head, orange = tail, lined up as the run did.">
        <Waves site={site} run={run} runId={run.id} tailId={tailId} headId={headId} />
      </Block>
      <RunCurves site={site} run={run} tailId={tailId} heads={[{ id: headId, name: pair.head.name }]} n="③" />
    </div>
  );
}
