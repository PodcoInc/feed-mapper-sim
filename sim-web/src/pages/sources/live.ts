import { useEffect, useRef } from 'react';
import type { PreviewOpts } from '../../api/client';
import type { SourcePreview } from '../../api/types';

/**
 * Live data for the scopes: a line's current is a function of time, so the sim-server can be asked
 * for any stretch of it. A feed keeps the waveform of the last 5 s and a little ahead of the moment
 * shown (more comes in chunks of 500 ms), and the RMS of each cycle over the last historyS.
 */

export type Fetch = (o: PreviewOpts) => Promise<SourcePreview>;

interface Chunk {
  from: number; // µs
  hz: number;
  lines: number[][];
}

export interface Feed {
  fetch: Fetch;
  /** µs of RMS kept behind now. */
  historyUs: number;
  /** µs between RMS values (one mains cycle). */
  cycleUs: number;
  chunks: Chunk[];
  rms: { t: number; v: number[] }[];
  waveEnd: number;
  rmsEnd: number;
  busy: boolean;
  error: string | null;
}

/** The moment the waveform shows: real time, or slowed down from when the speed was set. */
export class Clock {
  private real = Date.now() * 1000;
  private sim = this.real;
  speed = 1;
  now(): number {
    return this.sim + (Date.now() * 1000 - this.real) * this.speed;
  }
  setSpeed(speed: number) {
    this.sim = this.now();
    this.real = Date.now() * 1000;
    this.speed = speed;
  }
}

const CHUNK_MS = 500;
/** The waveform kept behind the moment shown: the capture view's 5 s. */
export const CAPTURE_US = 5e6;

function addRms(f: Feed, p: SourcePreview, from: number) {
  const n = p.lines[0]?.rms.length ?? 0;
  for (let i = 0; i < n; i++) f.rms.push({ t: from + i * f.cycleUs, v: p.lines.map((l) => l.rms[i]) });
}

async function step(f: Feed, clock: Clock) {
  if (f.busy) return;
  const real = Date.now() * 1000;
  const sim = clock.now();
  f.busy = true;
  try {
    if (f.rmsEnd === 0) {
      // The last 30 s of RMS to start with.
      const from = real - f.historyUs;
      addRms(f, await f.fetch({ ms: f.historyUs / 1000, from, waveMs: 0 }), from);
      f.rmsEnd = real;
    } else if (f.waveEnd < sim + 300e3 || f.waveEnd > sim + 3e6) {
      // The waveform, a little ahead of the moment shown; after a jump (or at the start), the
      // last 5 s with it.
      const going = f.waveEnd > sim - 1e6 && f.waveEnd <= sim + 3e6;
      const from = going ? f.waveEnd : sim - CAPTURE_US;
      const ms = going ? CHUNK_MS : CAPTURE_US / 1000 + CHUNK_MS;
      if (!going) f.chunks = [];
      const p = await f.fetch({ ms, from, waveMs: ms });
      f.chunks.push({ from, hz: p.wave_hz, lines: p.lines.map((l) => l.wave) });
      f.waveEnd = from + ms * 1000;
      if (Math.abs(from - f.rmsEnd) < 50e3) {
        addRms(f, p, from);
        f.rmsEnd = f.waveEnd;
      }
    } else if (f.rmsEnd < real) {
      const ms = Math.ceil((real - f.rmsEnd) / 1000) + CHUNK_MS;
      addRms(f, await f.fetch({ ms, from: f.rmsEnd, waveMs: 0 }), f.rmsEnd);
      f.rmsEnd += ms * 1000;
    }
    f.error = null;
  } catch (e) {
    f.error = e instanceof Error ? e.message : String(e);
  } finally {
    f.busy = false;
  }
  const keepWave = sim - CAPTURE_US - 1e6;
  f.chunks = f.chunks.filter((c) => c.from + (c.lines[0]?.length ?? 0) * (1e6 / c.hz) > keepWave);
  const keepRms = real - f.historyUs - 1e6;
  if (f.rms.length && f.rms[0].t < keepRms) f.rms = f.rms.filter((r) => r.t >= keepRms);
}

/** The waveform of conductor k at t (µs), or null where there is no data yet. */
export function sampleAt(f: Feed, k: number, t: number): number | null {
  for (let n = 0; n < f.chunks.length; n++) {
    const c = f.chunks[n];
    const x = ((t - c.from) * c.hz) / 1e6;
    const line = c.lines[k];
    // Up to one sample past the last: a chunk ends one sample before the next begins.
    if (!line || x < 0 || x >= line.length) continue;
    const i = Math.floor(x);
    const a = line[i];
    // Past the last sample, towards the next chunk's first (when it follows on).
    const next = f.chunks[n + 1];
    const b = i + 1 < line.length ? line[i + 1] : next && Math.abs(next.from - (c.from + (line.length * 1e6) / c.hz)) < 1 ? next.lines[k]?.[0] ?? a : a;
    return a + (b - a) * (x - i);
  }
  return null;
}

/**
 * Feeds kept going while the page is open; new ones (empty) whenever key changes. The returned ref
 * is read by the scopes on every frame.
 */
export function useFeeds(key: string, fetches: Fetch[], freq: number, clock: Clock, historyS = 30) {
  const feeds = useRef<Feed[]>([]);
  const latest = useRef(fetches);
  latest.current = fetches;
  useEffect(() => {
    feeds.current = latest.current.map((fetch) => ({ fetch, historyUs: historyS * 1e6, cycleUs: 1e6 / freq, chunks: [], rms: [], waveEnd: 0, rmsEnd: 0, busy: false, error: null }));
    const t = window.setInterval(() => {
      for (const f of feeds.current) void step(f, clock);
    }, 150);
    for (const f of feeds.current) void step(f, clock);
    return () => window.clearInterval(t);
  }, [key, freq, clock, historyS]);
  return feeds;
}

/**
 * The highest and lowest value of conductor k in each of `columns` equal slices of [from, to): how
 * a long stretch of waveform is drawn (its outline is the load). NaN where there is no data.
 */
export function envelope(f: Feed, k: number, from: number, to: number, columns: number): { lo: Float64Array; hi: Float64Array } {
  const lo = new Float64Array(columns).fill(NaN);
  const hi = new Float64Array(columns).fill(NaN);
  const per = (to - from) / columns;
  for (const c of f.chunks) {
    const line = c.lines[k];
    if (!line) continue;
    const dt = 1e6 / c.hz;
    const i0 = Math.max(0, Math.ceil((from - c.from) / dt));
    const i1 = Math.min(line.length, Math.ceil((to - c.from) / dt));
    for (let i = i0; i < i1; i++) {
      const col = Math.floor((c.from + i * dt - from) / per);
      if (col < 0 || col >= columns) continue;
      const v = line[i];
      if (!(v >= lo[col])) lo[col] = Number.isNaN(lo[col]) ? v : Math.min(lo[col], v);
      if (!(v <= hi[col])) hi[col] = Number.isNaN(hi[col]) ? v : Math.max(hi[col], v);
    }
  }
  return { lo, hi };
}
