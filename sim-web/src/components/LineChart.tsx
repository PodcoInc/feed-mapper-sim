/** Series drawn in these colours, in order. */
const COLORS = ['var(--color-brand-400)', 'var(--color-warning-400)', 'var(--color-success-400)'];

export interface Series {
  label: string;
  values: number[];
}

/**
 * A small line chart of evenly spaced values: several series on one scale, the x axis in
 * milliseconds (`stepMs` apart). No library: an SVG polyline per series.
 */
export function LineChart({ series, stepMs, unit = 'A', height = 160 }: { series: Series[]; stepMs: number; unit?: string; height?: number }) {
  const w = 720;
  const h = height;
  const pad = { l: 44, r: 8, t: 8, b: 22 };
  const all = series.flatMap((s) => s.values);
  if (all.length === 0) return null;
  let lo = Math.min(...all);
  let hi = Math.max(...all);
  if (lo === hi) {
    lo -= 1;
    hi += 1;
  }
  const n = Math.max(...series.map((s) => s.values.length));
  const x = (i: number) => pad.l + (i / Math.max(n - 1, 1)) * (w - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (h - pad.t - pad.b);
  const totalMs = (n - 1) * stepMs;
  const fmt = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1));
  return (
    <figure className="w-full">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full" role="img" aria-label="Current over time">
        {[lo, (lo + hi) / 2, hi].map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} className="stroke-gray-200 dark:stroke-gray-700" strokeWidth={1} />
            <text x={pad.l - 6} y={y(v) + 4} textAnchor="end" className="fill-gray-500 text-[11px] dark:fill-gray-400">
              {fmt(v)}
            </text>
          </g>
        ))}
        {lo < 0 && hi > 0 && <line x1={pad.l} x2={w - pad.r} y1={y(0)} y2={y(0)} className="stroke-gray-400 dark:stroke-gray-500" strokeWidth={1} />}
        <text x={pad.l} y={h - 4} className="fill-gray-500 text-[11px] dark:fill-gray-400">
          0
        </text>
        <text x={w - pad.r} y={h - 4} textAnchor="end" className="fill-gray-500 text-[11px] dark:fill-gray-400">
          {totalMs >= 2000 ? `${(totalMs / 1000).toFixed(1)} s` : `${Math.round(totalMs)} ms`}
        </text>
        <text x={4} y={pad.t + 10} className="fill-gray-500 text-[11px] dark:fill-gray-400">
          {unit}
        </text>
        {series.map((s, k) => (
          <polyline
            key={s.label}
            fill="none"
            stroke={COLORS[k % COLORS.length]}
            strokeWidth={1.5}
            strokeLinejoin="round"
            points={s.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}
          />
        ))}
      </svg>
      {series.length > 1 && (
        <figcaption className="mt-1 flex gap-4 text-xs text-gray-600 dark:text-gray-300">
          {series.map((s, k) => (
            <span key={s.label} className="flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-4" style={{ background: COLORS[k % COLORS.length] }} />
              {s.label}
            </span>
          ))}
        </figcaption>
      )}
    </figure>
  );
}
