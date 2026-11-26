import { useEffect, useMemo, useState, type MutableRefObject } from 'react';
import type uPlot from 'uplot';
import UPlotChart from '../../components/charts/uplot/UPlotChart';
import { Button } from '../../components/ui';
import { CAPTURE_US, envelope, sampleAt, type Clock, type Feed } from './live';
import { SERIES_COLORS, type Series } from './Scopes';

const RATE = 4000; // samples a second, as a capture's default

/** The last 5 s at 4000 samples a second: [seconds, series…]. */
function snapshot(feeds: Feed[], series: Series[], to: number): uPlot.AlignedData | null {
  const from = to - CAPTURE_US;
  const n = Math.round((CAPTURE_US / 1e6) * RATE);
  const x = new Float64Array(n);
  const ys = series.map(() => new Array<number | null>(n));
  let any = false;
  for (let i = 0; i < n; i++) {
    const t = from + (i * 1e6) / RATE;
    x[i] = t / 1e6;
    series.forEach((s, k) => {
      const f = feeds[s.feed];
      const v = f ? sampleAt(f, s.line, t) : null;
      ys[k][i] = v;
      if (v !== null) any = true;
    });
  }
  return any ? ([x, ...ys] as unknown as uPlot.AlignedData) : null;
}

/** Highest and lowest per slice over the 5 s: the overview's outline. */
function outline(feeds: Feed[], series: Series[], to: number): uPlot.AlignedData {
  const from = to - CAPTURE_US;
  const cols = 200; // each slice longer than a mains cycle, so the outline is smooth
  const x = Array.from({ length: cols }, (_, i) => (from + ((i + 0.5) * CAPTURE_US) / cols) / 1e6);
  const out: (number | null)[][] = [];
  for (const s of series) {
    const f = feeds[s.feed];
    const e = f ? envelope(f, s.line, from, to, cols) : { hi: new Float64Array(cols).fill(NaN), lo: new Float64Array(cols).fill(NaN) };
    out.push(Array.from(e.hi, (v) => (Number.isNaN(v) ? null : v)), Array.from(e.lo, (v) => (Number.isNaN(v) ? null : v)));
  }
  return [x, ...out] as uPlot.AlignedData;
}

/**
 * The last 5 s of waveform as a run's capture has it (every instant, 4000 a second): what a device
 * uploads and the server compares. Live, it is taken again every second; Pause (or zooming) holds
 * it still. Drag across the chart to zoom in, from the load's rise and fall over seconds down to
 * single cycles; the strip above shows the whole 5 s and where the zoom is.
 */
export function CaptureView({
  feeds,
  series,
  clock,
  peak,
  resetKey,
  focus = null,
}: {
  feeds: MutableRefObject<Feed[]>;
  series: Series[];
  clock: Clock;
  peak: number;
  resetKey: string;
  /** The phase being edited: the one shown at first. */
  focus?: number | null;
}) {
  const [paused, setPaused] = useState(false);
  const [zoom, setZoom] = useState<{ start: number; end: number } | null>(null);
  const [shot, setShot] = useState<{ data: uPlot.AlignedData; over: uPlot.AlignedData } | null>(null);
  // The phases of one three-phase instance draw on top of each other: one alone (the phase being
  // edited, else L1) shows the whole 5 s clearly, the others can be switched on (toggles above the
  // chart) to compare them.
  const phasesOfOne = series.length > 1 && series.every((x) => x.feed === series[0].feed);
  const first = () => series.map((_, i) => !phasesOfOne || i === (focus ?? 0));
  const [visible, setVisible] = useState<boolean[]>(first);

  useEffect(() => {
    setPaused(false);
    setZoom(null);
    setShot(null);
    setVisible(first());
    // Only when the curves themselves change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);
  // Another phase chosen for editing: show that one.
  useEffect(() => {
    if (focus !== null) setVisible(first());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);
  useEffect(() => {
    if (paused) return;
    const take = () => {
      const to = clock.now();
      const data = snapshot(feeds.current, series, to);
      if (data) setShot({ data, over: outline(feeds.current, series, to) });
    };
    take();
    const t = window.setInterval(take, 1000);
    return () => window.clearInterval(t);
  }, [paused, feeds, series, clock, resetKey]);

  const cfg = useMemo(() => series.map((s, i) => ({ label: s.label, color: SERIES_COLORS[i % SERIES_COLORS.length], scale: 'A' })), [series]);
  const overCfg = useMemo(
    () => series.flatMap((s, i) => [0, 1].map(() => ({ label: s.label, color: SERIES_COLORS[i % SERIES_COLORS.length], scale: 'A' }))),
    [series],
  );
  const range: [number, number] = [-peak, peak];
  // A shot taken for other curves (Show just changed) waits for the next one.
  const fits = shot !== null && shot.data.length === series.length + 1 && shot.over.length === 2 * series.length + 1;
  const x = fits ? shot.data[0] : undefined;
  const all = x && x.length ? { start: x[0], end: x[x.length - 1] } : null;

  return (
    <div className="rounded-xl border border-gray-200 p-3 dark:border-gray-800">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <b className="text-sm">Capture sent to the server</b>
        <span
          className="cursor-help text-gray-500 dark:text-gray-400"
          title="Every instant over the last 5 s, 4000 a second: what a device uploads in a run and the server compares. Its outline is the load. The line itself, before any device's measurement error."
        >
          last 5 s · 4000 samples a second, as a device uploads in a run · drag to zoom
        </span>
        <span className="ml-auto flex items-center gap-2">
          {paused ? <span className="text-gray-500">paused</span> : <span className="text-success-600 dark:text-success-400">live, taken every second</span>}
          <Button
            size="xs"
            variant="secondary"
            onClick={() => {
              if (paused) setZoom(null);
              setPaused(!paused);
            }}
          >
            {paused ? 'Resume' : 'Pause'}
          </Button>
        </span>
      </div>
      {shot && fits && (
        <>
          {zoom && (
            <div className="mt-2">
              <p className="mb-1 text-xs text-gray-500 dark:text-gray-400">The whole 5 s; the box is where the chart below is zoomed.</p>
              <UPlotChart
              data={shot.over}
              series={overCfg}
              axes={[{ scale: 'A', label: 'A', side: 3, range }]}
              height={130}
              showToolbar={false}
              xMode="time"
              mode="historical"
              timeRange={all}
              seriesVisibility={visible.flatMap((v) => [v, v])}
              regions={[{ from: zoom.start, to: zoom.end, color: 'rgba(253,176,34,0.35)' }]}
            />
            </div>
          )}
          <UPlotChart
            data={shot.data}
            series={cfg}
            axes={[{ scale: 'A', label: 'A', side: 3, range }]}
            height={300}
            xMode="time"
            mode="historical"
            minRange={0.02}
            seriesVisibility={visible.length === series.length ? visible : undefined}
            onSeriesToggle={series.length > 1 ? (i) => setVisible((v) => v.map((x, j) => (j === i ? !x : x))) : undefined}
            timeRange={zoom ?? all}
            onZoom={(min, max) => {
              setPaused(true);
              setZoom({ start: min, end: max });
            }}
            onResetToFullData={() => setZoom(null)}
          />
        </>
      )}
      {!(shot && fits) && <p className="py-8 text-center text-sm text-gray-500">Gathering the first 5 s…</p>}
    </div>
  );
}
