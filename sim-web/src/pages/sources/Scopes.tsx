import { useEffect, useRef, type MutableRefObject } from 'react';
import { CH_COLORS } from '../../app/channels';
import { sampleAt, type Clock, type Feed } from './live';

/** Series colours: L1, L2, L3 as every channel and conductor is drawn, then a fourth. */
export const SERIES_COLORS = [...CH_COLORS, '#06aed4'];

/** Colours of the components (the fundamental takes the series' own, dashed). */
/**
 * A source's harmonic components: hues none of which is a channel's (teal, pink, purple), a status's
 * (green, orange, red) or the brand blue, so a component is never read as a channel or a verdict:
 * lime, stone grey, deep sky blue (then again).
 */
export const COMPONENT_COLORS = ['#65a30d', '#a8a29e', '#0369a1'];

/** A harmonic as set on a source. */
export interface Component {
  order: number;
  pct: number;
  phase_deg: number;
}

/** The fundamental's phase (in cycles) at t µs: whole seconds apart, so that it stays exact. */
function cyclesAt(freq: number, tUs: number): number {
  const sec = Math.floor(tUs / 1e6);
  return ((freq * sec) % 1) + (freq * (tUs - sec * 1e6)) / 1e6;
}

/** One curve: conductor `line` of feed `feed`. */
export interface Series {
  label: string;
  feed: number;
  line: number;
}

function cssColor(el: Element, c: string): string {
  if (!c.startsWith('var(')) return c;
  return getComputedStyle(el).getPropertyValue(c.slice(4, -1)).trim() || '#888';
}

function prep(c: HTMLCanvasElement) {
  const r = c.getBoundingClientRect();
  const d = window.devicePixelRatio || 1;
  if (c.width !== Math.round(r.width * d) || c.height !== Math.round(r.height * d)) {
    c.width = Math.round(r.width * d);
    c.height = Math.round(r.height * d);
  }
  const g = c.getContext('2d')!;
  g.setTransform(d, 0, 0, d, 0, 0);
  g.clearRect(0, 0, r.width, r.height);
  return { g, w: r.width, h: r.height };
}

const PAD = { l: 48, r: 8, t: 8, b: 18 };

function axes(c: HTMLCanvasElement, g: CanvasRenderingContext2D, w: number, h: number, lo: number, hi: number, note: string) {
  const dark = document.documentElement.classList.contains('dark');
  g.strokeStyle = dark ? '#1d2939' : '#eaecf0';
  g.fillStyle = cssColor(c, 'var(--color-gray-500)');
  g.font = '11px Outfit, system-ui, sans-serif';
  g.lineWidth = 1;
  for (const v of [lo, (lo + hi) / 2, hi]) {
    const y = PAD.t + (1 - (v - lo) / (hi - lo)) * (h - PAD.t - PAD.b);
    g.beginPath();
    g.moveTo(PAD.l, y);
    g.lineTo(w - PAD.r, y);
    g.stroke();
    g.fillText(`${Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)} A`, 2, y + 4);
  }
  g.fillText(note, w - PAD.r - g.measureText(note).width, h - 4);
}

function useFrame(draw: () => void, everyMs = 0) {
  const fn = useRef(draw);
  fn.current = draw;
  useEffect(() => {
    let id = 0;
    let last = 0;
    const loop = (t: number) => {
      if (t - last >= everyMs) {
        last = t;
        fn.current();
      }
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, []);
}

/**
 * The waveform as it happens. Steady: the last three cycles, aligned like a triggered scope, so the
 * shape stands still and only its size follows the load. Scroll: the last 60 ms moving left, at
 * the clock's speed (slowed down to see each cycle).
 */
export function WaveScope({
  feeds,
  series,
  clock,
  freq,
  peak,
  steady,
  components,
  focus = null,
  height = 190,
}: {
  feeds: MutableRefObject<Feed[]>;
  series: Series[];
  clock: Clock;
  freq: number;
  peak: number;
  steady: boolean;
  /** Draw the focused series (the first without one) taken apart: its fundamental and these harmonics, thin, under it. */
  components?: Component[] | null;
  /** The series being edited: drawn bold, the others faint. */
  focus?: number | null;
  height?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useFrame(() => {
    const c = ref.current;
    if (!c) return;
    const { g, w, h } = prep(c);
    const sim = clock.now();
    const per = 1e6 / freq;
    let start: number;
    let span: number;
    if (steady) {
      span = 3 * per;
      start = (Math.floor(sim / per) - 3) * per;
    } else {
      span = 60e3;
      start = sim - span;
    }
    axes(c, g, w, h, -peak, peak, steady ? '3 cycles, held still' : `last 60 ms${clock.speed === 1 ? '' : ` · ${Math.round(1 / clock.speed)}× slower`}`);
    const N = Math.min(600, Math.round(w));
    const X = (k: number) => PAD.l + ((w - PAD.l - PAD.r) * k) / N;
    const Y = (v: number) => PAD.t + (1 - (v + peak) / (2 * peak)) * (h - PAD.t - PAD.b);
    const fi = focus ?? 0;
    const f0 = series[fi] ? feeds.current[series[fi].feed] : undefined;
    if (components && f0) {
      // The fundamental, measured from the last three cycles (harmonics take nothing from it over
      // whole cycles): a·sin(θ + ψ). Harmonic k then is a·pct·sin(k(θ + ψ) + phase).
      const M = 240;
      const end = start + span;
      let as = 0;
      let ac = 0;
      let got = 0;
      for (let j = 0; j < M; j++) {
        const t = end - 3 * per + (3 * per * (j + 0.5)) / M;
        const v = sampleAt(f0, series[fi].line, t);
        if (v === null) continue;
        const th = 2 * Math.PI * cyclesAt(freq, t);
        as += v * Math.sin(th);
        ac += v * Math.cos(th);
        got++;
      }
      if (got === M) {
        as = (2 * as) / M;
        ac = (2 * ac) / M;
        const a = Math.hypot(as, ac);
        const psi = Math.atan2(ac, as);
        const draw = (color: string, dash: number[], fn: (th: number) => number) => {
          g.strokeStyle = color;
          g.lineWidth = 1.2;
          g.setLineDash(dash);
          g.beginPath();
          for (let k = 0; k <= N; k++) {
            const th = 2 * Math.PI * cyclesAt(freq, start + (span * k) / N);
            const y = Y(fn(th));
            if (k) g.lineTo(X(k), y);
            else g.moveTo(X(k), y);
          }
          g.stroke();
          g.setLineDash([]);
        };
        draw(cssColor(c, SERIES_COLORS[fi % SERIES_COLORS.length]), [5, 4], (th) => a * Math.sin(th + psi));
        components.forEach((h, n) =>
          draw(COMPONENT_COLORS[n % COMPONENT_COLORS.length], [], (th) => ((a * h.pct) / 100) * Math.sin(h.order * (th + psi) + (h.phase_deg * Math.PI) / 180)),
        );
      }
    }
    series.forEach((s, i) => {
      const f = feeds.current[s.feed];
      // Taken apart, the focused curve alone: the others would hide its components.
      if (!f || (components && i !== fi)) return;
      g.strokeStyle = cssColor(c, SERIES_COLORS[i % SERIES_COLORS.length]);
      g.lineWidth = components || (focus !== null && i === focus) ? 2.6 : 1.8;
      g.globalAlpha = focus !== null && i !== focus ? 0.3 : 1;
      g.beginPath();
      let pen = false;
      for (let k = 0; k <= N; k++) {
        const v = sampleAt(f, s.line, start + (span * k) / N);
        if (v === null) {
          pen = false;
          continue;
        }
        const x = X(k);
        const y = Y(v);
        if (pen) g.lineTo(x, y);
        else g.moveTo(x, y);
        pen = true;
      }
      g.stroke();
      g.globalAlpha = 1;
    });
  });
  return <canvas ref={ref} className="block w-full" style={{ height }} />;
}

/**
 * The RMS over the last `seconds`, moving left in real time: one value per `cycles` mains cycles,
 * as a watch's readings are (1: every cycle; 50 at 50 Hz: one a second, which evens out the faster
 * swings). Blocks of cycles are counted from a fixed moment, so they stay put as the chart moves.
 */
export function RmsScope({
  feeds,
  series,
  hi,
  seconds,
  cycles = 1,
  focus = null,
  height = 150,
}: {
  feeds: MutableRefObject<Feed[]>;
  series: Series[];
  hi: number;
  seconds: number;
  cycles?: number;
  /** The series being edited: drawn bold, the others faint. */
  focus?: number | null;
  height?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useFrame(() => {
    const c = ref.current;
    if (!c) return;
    const { g, w, h } = prep(c);
    const now = Date.now() * 1000;
    const from = now - seconds * 1e6;
    axes(c, g, w, h, 0, hi, `last ${seconds} s · ${cycles === 1 ? 'every cycle' : `each value ${cycles} cycles`}`);
    series.forEach((s, i) => {
      const f = feeds.current[s.feed];
      if (!f) return;
      g.strokeStyle = cssColor(c, SERIES_COLORS[i % SERIES_COLORS.length]);
      g.lineWidth = focus !== null && i === focus ? 2.4 : 1.6;
      g.globalAlpha = focus !== null && i !== focus ? 0.3 : 1;
      g.beginPath();
      const X = (t: number) => PAD.l + Math.max(0, Math.min(1, (t - from) / (now - from))) * (w - PAD.l - PAD.r);
      const Y = (v: number) => PAD.t + (1 - Math.min(v, hi) / hi) * (h - PAD.t - PAD.b);
      let pen = false;
      if (cycles === 1) {
        for (const r of f.rms) {
          if (r.t < from || r.t > now) continue;
          if (pen) g.lineTo(X(r.t), Y(r.v[s.line] ?? 0));
          else g.moveTo(X(r.t), Y(r.v[s.line] ?? 0));
          pen = true;
        }
      } else {
        // √(mean of squares) of each whole block of cycles, drawn flat across the block.
        const blockUs = cycles * f.cycleUs;
        let block = NaN;
        let sq = 0;
        let n = 0;
        const flush = () => {
          if (n < cycles) return;
          const y = Y(Math.sqrt(sq / n));
          const x0 = X(block * blockUs);
          const x1 = X((block + 1) * blockUs);
          if (pen) g.lineTo(x0, y);
          else g.moveTo(x0, y);
          g.lineTo(x1, y);
          pen = true;
        };
        for (const r of f.rms) {
          if (r.t < from - blockUs || r.t > now) continue;
          const b = Math.floor(r.t / blockUs);
          if (b !== block) {
            flush();
            block = b;
            sq = 0;
            n = 0;
          }
          const v = r.v[s.line] ?? 0;
          sq += v * v;
          n++;
        }
        flush();
      }
      g.stroke();
      g.globalAlpha = 1;
    });
  });
  return <canvas ref={ref} className="block w-full" style={{ height }} />;
}

/**
 * Small curves of evenly spaced values (the list's and the examples' moving curves): one, or one
 * per phase in the phases' colours.
 */
export function Spark({ values, hi, color = 'var(--color-brand-500)', height = 26 }: { values: number[][]; hi: number; color?: string; height?: number }) {
  if (!values.length || values[0].length < 2) return <div style={{ height }} />;
  const w = 200;
  const pts = (vs: number[]) => vs.map((v, k) => `${((k / (vs.length - 1)) * w).toFixed(1)},${(height - 2 - (Math.min(v, hi) / hi) * (height - 4)).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className="block w-full" style={{ height }}>
      {/* Last phase first, so L1 is on top where the phases lie on each other. */}
      {values
        .map((vs, k) => (
          <polyline key={k} fill="none" stroke={values.length > 1 ? SERIES_COLORS[k % SERIES_COLORS.length] : color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" points={pts(vs)} />
        ))
        .reverse()}
    </svg>
  );
}
