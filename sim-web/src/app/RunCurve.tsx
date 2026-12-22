import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { appApi, type Overlay, type RunView, type Wave } from '../api/app';
import { runWires } from './explain';
import { WirePairLabel } from './WireLabel';

const HEAD = '#2563eb';
const TAIL = '#ea7a12';

type Load = { k: 'wait' } | { k: 'ok'; ov: Overlay } | { k: 'gone' };

/**
 * "Current over the run": how big each candidate's current was in each mains cycle over the whole run,
 * with this tail's on top (GET …/overlay?view=cycle_rms: the tail already placed and sized to the head
 * as the run matched them). One chart per candidate, one small chart per wire. No figures from the
 * engine; `loose` (weak_fit or none fits closely, the server's reason only) adds that they do not.
 * Loads once the card is in view; a run without curves (410) or an error hides it.
 */
export function RunCurves({ site, run, tailId, heads, n, loose = false }: { site: string; run: RunView; tailId: string; heads: { id: string; name: string }[]; n: string; loose?: boolean }) {
  const { user = '' } = useParams();
  const api = useMemo(() => appApi(user), [user]);
  const wires = useMemo(() => runWires(run.result?.pairs ?? []), [run]);
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  const [loads, setLoads] = useState<Record<string, Load>>({});
  const key = heads.map((h) => h.id).join(',');

  useEffect(() => {
    if (seen || !box.current) return;
    if (typeof IntersectionObserver === 'undefined') return setSeen(true);
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: '200px' });
    io.observe(box.current);
    return () => io.disconnect();
  }, [seen]);

  useEffect(() => {
    if (!seen) return;
    let live = true;
    setLoads({});
    for (const h of heads)
      api
        .overlay(site, run.id, tailId, h.id, 'cycle_rms')
        .then((ov) => live && setLoads((cur) => ({ ...cur, [h.id]: ov.channels.length ? { k: 'ok', ov } : { k: 'gone' } })))
        .catch(() => live && setLoads((cur) => ({ ...cur, [h.id]: { k: 'gone' } })));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seen, api, site, run.id, tailId, key]);

  const loaded = heads.map((h) => ({ h, l: loads[h.id] ?? ({ k: 'wait' } as Load) }));
  if (seen && loaded.every((x) => x.l.k === 'gone')) return null;
  const okOnes = loaded.flatMap((x) => (x.l.k === 'ok' ? [x.l.ov] : []));
  const secs = okOnes.length ? Math.max(...okOnes.map((o) => o.to_ms - o.from_ms)) / 1000 : null;
  const span = secs === null ? 'all of the run' : `all ${secs >= 9.95 ? Math.round(secs) : Math.round(secs * 10) / 10} s of the run`;

  return (
    <div ref={box} className="rounded-xl border border-gray-200 p-2.5 dark:border-gray-700">
      <div className="mb-1 text-[13px] font-semibold text-gray-800 dark:text-gray-100">
        {n} Current over the run (RMS)
      </div>
      <div className="mb-1.5 flex flex-wrap gap-x-3 text-[11px] text-gray-600 dark:text-gray-300">
        <span className="inline-flex items-center gap-1">
          <i className="inline-block h-0.5 w-3.5 rounded" style={{ background: HEAD }} />
          head
        </span>
        <span className="inline-flex items-center gap-1">
          <i className="inline-block w-3.5 border-t-2 border-dashed" style={{ borderColor: TAIL }} />
          tail, sized to the head
        </span>
      </div>
      <div className="space-y-3">
        {loaded
          .filter((x) => x.l.k !== 'gone')
          .map(({ h, l }) => (
            <div key={h.id}>
              <div className="mb-0.5 text-[12px] font-semibold text-gray-800 dark:text-gray-100">On {h.name}</div>
              {l.k === 'ok' ? (
                <div className="space-y-2">
                  {l.ov.channels.map((c) => (
                    <div key={`${c.head.channel}-${c.tail.channel}`}>
                      <div className="flex items-center gap-1 text-[11px] text-gray-600 dark:text-gray-300">
                        <WirePairLabel
                          h={{ ch: c.head.channel, wire: wires?.get(h.id)?.get(c.head.channel) }}
                          t={{ ch: c.tail.channel, wire: wires?.get(tailId)?.get(c.tail.channel) }}
                          phases={l.ov.channels.length}
                        />
                      </div>
                      <CurveChart from={l.ov.from_ms} to={l.ov.to_ms} head={c.head_wave} tail={c.tail_wave} small={l.ov.channels.length > 1} />
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[12px] text-gray-500">Loading…</p>
              )}
            </div>
          ))}
      </div>
      <p className="mt-1.5 text-[11px] text-gray-500 dark:text-gray-400">
        The RMS current of each cycle, {span}. The same cable rises and falls together
        {loose ? <>: <b className="font-semibold text-gray-700 dark:text-gray-200">here they do not</b>, so it cannot be sure.</> : '.'}
      </p>
    </div>
  );
}

const curve = (w: Wave): [number, number][] =>
  w.mode === 'cycle_rms' ? w.t_ms.map((t, i) => [t, w.rms[i]]) : w.mode === 'raw' ? w.t_ms.map((t, i) => [t, Math.abs(w.amps[i])]) : [];

/** A gridline step giving about three to five lines over `range` amps. */
function niceStep(range: number): number {
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
  return steps.find((s) => range / s <= 4) ?? 1000;
}

const amps = (a: number) => (a >= 100 ? a.toFixed(0) : a.toFixed(1));

/** One wire's two curves on the run's seconds; press and hold (or hover) reads both at a moment. */
/** `small`: one of a cable's wires, stacked (lower, so three fit). */
function CurveChart({ from, to, head, tail, small = false }: { from: number; to: number; head: Wave; tail: Wave; small?: boolean }) {
  const W = 320;
  const H = small ? 92 : 120;
  const P = { l: 34, r: 6, t: 6, b: 16 };
  const h = curve(head);
  const t = curve(tail);
  const all = [...h, ...t].map(([, a]) => a).filter(Number.isFinite);
  const [at, setAt] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  if (!h.length || !all.length) return null;
  // The range is at least ±5% of the mean current (and ±0.5 A): a steady load's noise stays flat, not swings.
  const mean = all.reduce((s, a) => s + a, 0) / all.length;
  const span = Math.max(0.1 * Math.abs(mean), 1);
  let min = Math.min(...all);
  let max = Math.max(...all);
  if (max - min < span) {
    const mid = (max + min) / 2;
    min = Math.max(0, mid - span / 2);
    max = min + span;
  }
  const step = niceStep(max - min);
  const lo = Math.floor(min / step) * step;
  const hi = Math.max(lo + step, Math.ceil(max / step) * step);
  const x = (ms: number) => P.l + ((ms - from) / (to - from)) * (W - P.l - P.r);
  const y = (a: number) => P.t + (1 - (a - lo) / (hi - lo)) * (H - P.t - P.b);
  const line = (p: [number, number][]) => p.map(([ms, a]) => `${x(ms).toFixed(1)},${y(a).toFixed(1)}`).join(' ');
  const grid: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) grid.push(Math.round(v * 100) / 100);
  const secs = Math.floor((to - from) / 1000 + 1e-6);
  const near = (p: [number, number][], ms: number) => p.reduce((b, q) => (Math.abs(q[0] - ms) < Math.abs(b[0] - ms) ? q : b), p[0]);

  const move = (e: React.PointerEvent) => {
    const r = svg.current?.getBoundingClientRect();
    if (!r) return;
    const px = ((e.clientX - r.left) * W) / r.width;
    setAt(Math.max(from, Math.min(to, from + ((px - P.l) / (W - P.l - P.r)) * (to - from))));
  };
  const hp = at === null ? null : near(h, at);
  const tp = at === null || !t.length ? null : near(t, at);
  const read = hp ? `${((hp[0] - from) / 1000).toFixed(2)} s · head ${amps(hp[1])} A${tp ? ` · tail ${amps(tp[1])} A` : ''}` : null;

  return (
    <div className="relative">
      {read && (
        <div className="pointer-events-none absolute top-0 right-1 z-10 rounded bg-gray-900/90 px-1.5 py-0.5 text-[11px] whitespace-nowrap text-white tabular-nums dark:bg-gray-100 dark:text-gray-900">
          {read}
        </div>
      )}
      <svg
        ref={svg}
        viewBox={`0 0 ${W} ${H}`}
        className="block w-full touch-none rounded bg-gray-50 select-none dark:bg-gray-800/60"
        onPointerDown={(e) => {
          (e.target as Element).setPointerCapture?.(e.pointerId);
          move(e);
        }}
        onPointerMove={move}
        onPointerUp={(e) => e.pointerType !== 'mouse' && setAt(null)}
        onPointerLeave={() => setAt(null)}
        onPointerCancel={() => setAt(null)}
      >
        {grid.map((v) => (
          <g key={v}>
            <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} stroke="var(--color-gray-200)" strokeWidth={0.6} />
            <text x={P.l - 3} y={y(v) + 3} textAnchor="end" fontSize={8.5} fill="var(--color-gray-500)">
              {v} A
            </text>
          </g>
        ))}
        {Array.from({ length: secs + 1 }, (_, s) => (
          <text key={s} x={x(from + s * 1000)} y={H - 4} textAnchor={s === 0 ? 'start' : s === secs && x(from + s * 1000) > W - P.r - 8 ? 'end' : 'middle'} fontSize={8.5} fill="var(--color-gray-500)">
            {s} s
          </text>
        ))}
        <polyline fill="none" stroke={HEAD} strokeWidth={1.8} points={line(h)} />
        {t.length > 0 && <polyline fill="none" stroke={TAIL} strokeWidth={1.6} strokeDasharray="4 2.5" points={line(t)} />}
        {hp && <line x1={x(hp[0])} x2={x(hp[0])} y1={P.t} y2={H - P.b} stroke="var(--color-gray-400)" strokeWidth={0.8} />}
      </svg>
    </div>
  );
}
