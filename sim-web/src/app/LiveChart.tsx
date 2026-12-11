import type { LiveSet } from './useDomain';

/** One wire of the chart: its device channel (1-based, the reading's index), its name and colour. */
export interface LiveWire {
  ch: number;
  label: string;
  color: string;
}

const W = 320;
const H = 120;
const [L, R, T, B] = [30, 58, 8, 20];

/** The time the chart spans: the readings kept (useDomain's LIVE_KEEP, 20 s). */
const SPAN_MS = 20_000;

/** The A axis: a round step (1, 2, 5, 10…) for about 4 lines, and the top at or above the highest reading. */
function axis(max: number): { step: number; top: number } {
  const want = Math.max(max, 0.4) / 4;
  const p = 10 ** Math.floor(Math.log10(want));
  const step = [1, 2, 5, 10].map((m) => m * p).find((v) => v >= want) ?? 10 * p;
  return { step, top: Math.max(step, Math.ceil(max / step) * step) };
}

/**
 * A watched device's current, one line per wire (the grid and labels recessive, light and dark), over the last 20 s (the readings kept): amps from 0
 * on the left, the newest value written at each line's end. RMS each reading, never a waveform.
 */
export function LiveChart({ sets, wires }: { sets: LiveSet[]; wires: LiveWire[] }) {
  const vals = (w: LiveWire) => sets.map((s) => s.amps[w.ch - 1] ?? 0);
  const { step, top } = axis(Math.max(0, ...wires.flatMap(vals)));
  const pw = W - L - R;
  const ph = H - T - B;
  // The last 20 s, now at the right: the first readings start at the right and grow left.
  const t1 = sets[sets.length - 1]?.t ?? 0;
  const x = (t: number) => L + pw * Math.max(0, 1 - (t1 - t) / SPAN_MS);
  const y = (a: number) => T + ph - (ph * Math.min(a, top)) / top;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const secs = SPAN_MS / 1000;
  // The newest values at the lines' ends, moved apart when they would touch.
  const ends = wires
    .map((w) => {
      const v = vals(w);
      const a = v[v.length - 1] ?? 0;
      return { w, a, at: y(a) };
    })
    .sort((p, q) => p.at - q.at);
  for (let i = 1; i < ends.length; i++) if (ends[i].at - ends[i - 1].at < 12) ends[i].at = ends[i - 1].at + 12;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" className="block" role="img" aria-label={`Current of ${wires.map((w) => w.label).join(', ')}, last ${secs} s`}>
      {ticks.map((a, i) => (
        <g key={i}>
          <line x1={L} x2={L + pw} y1={y(a)} y2={y(a)} strokeWidth="0.6" className="stroke-gray-200 dark:stroke-gray-700" />
          <text x={L - 4} y={y(a) + 3.5} fontSize="9.5" textAnchor="end" className="fill-gray-500 dark:fill-gray-400">
            {Number(a.toFixed(2))} A
          </text>
        </g>
      ))}
      <text x={L} y={H - 5} fontSize="9.5" className="fill-gray-500 dark:fill-gray-400">
        −{secs} s
      </text>
      <text x={L + pw} y={H - 5} fontSize="9.5" textAnchor="end" className="fill-gray-500 dark:fill-gray-400">
        now
      </text>
      {wires.map((w) => {
        const v = vals(w);
        return (
          <g key={w.ch}>
            <polyline points={sets.map((s, i) => `${x(s.t).toFixed(1)},${y(v[i]).toFixed(1)}`).join(' ')} fill="none" stroke={w.color} strokeWidth="1.8" strokeLinejoin="round" />
            <circle cx={L + pw} cy={y(v[v.length - 1] ?? 0)} r="2.6" fill={w.color} />
          </g>
        );
      })}
      {ends.map(({ w, a, at }) => (
        <text key={w.ch} x={L + pw + 5} y={at + 3.5} fontSize="10.5" fontWeight="700" fill={w.color}>
          {w.label} {a.toFixed(1)} A
        </text>
      ))}
    </svg>
  );
}
