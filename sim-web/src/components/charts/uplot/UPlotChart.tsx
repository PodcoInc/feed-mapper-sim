// Copied from feed-mapper-portal (src/components/charts/uplot) 2026-11-25, unchanged.
// Copied from feed-algo-web (src/components/charts/uplot) 2026-11-10, which
// copied it from unisense-web (src/components/charts/uplot) 2026-08-13.
// Local addition: `xMode: 'time' | 'index'` — this project plots sample
// indices, not timestamps. Keep other changes minimal so the two copies
// stay easy to diff/re-sync.

import { useEffect, useLayoutEffect, useRef, useState, useMemo } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import {
  chartStyles,
  formatTimestamp,
  formatAxisLabel,
  formatDuration,
  formatSelectionTime,
  pickTimeIncrement,
  pickIndexIncrement,
  formatIndexLabel,
} from './uplotConfig';

// A single plotted series. `scale` groups series onto the same Y axis
// (e.g. accel X/Y/Z all share scale 'g'; current/voltage use 'y1'/'y2').
export interface UPlotSeriesConfig {
  label: string;
  color: string;
  scale: string;
}

// One Y axis. Derived automatically from the series' unique `scale`s when
// `axes` is not provided, but can be passed explicitly for labels/ranges.
export interface UPlotAxisConfig {
  scale: string;
  label: string;
  side?: 1 | 3; // 3 = left, 1 = right
  range?: [number, number] | null; // null/omitted => auto-scale to data
}

type ChartMode = 'realtime' | 'historical';
type XMode = 'time' | 'index';

// Local addition: translucent vertical bands (e.g. to mark the overlap
// region of each capture on the raw chart).
export interface UPlotRegion {
  from: number;
  to: number;
  color: string; // use low-alpha rgba
}

interface UPlotChartProps {
  /** [timestamps, series0, series1, ...] — one row per `series` entry, in order. */
  data: uPlot.AlignedData;
  series: UPlotSeriesConfig[];
  /** Optional explicit axes; if omitted, one axis per unique series scale. */
  axes?: UPlotAxisConfig[];
  /** Pixel width. If omitted, the chart measures its own container. */
  width?: number;
  height: number;
  title?: string;
  /** Visibility per series (aligned to `series`). Defaults to all visible. */
  seriesVisibility?: boolean[];
  onSeriesToggle?: (index: number) => void;
  /** uPlot cursor-sync group; charts sharing a key sync their cursors.
   *  Omit to keep the chart fully independent (no cross-chart cursor sync). */
  syncKey?: string;
  /** Show the toolbar (toggles, zoom, view-all). Defaults to true. */
  showToolbar?: boolean;
  /** Show a "Y-Scale" control letting the user pin manual y-axis ranges
   *  (per scale). Default off; charts opt in. */
  enableYScaleControl?: boolean;

  mode?: ChartMode;
  /** X-axis semantics: real timestamps (unisense default) or sample index. */
  xMode?: XMode;
  /** Translucent vertical bands painted over the plot area. */
  regions?: UPlotRegion[];

  // --- realtime mode ---
  /** Live window width in seconds (auto-scroll keeps [latest-window, latest]). */
  timeWindow?: number;

  // --- controlled zoom (historical always; realtime when onZoom is given) ---
  // timeRange is the visible window. In realtime it is null when "live"
  // (auto-scroll); a non-null value pauses the chart at that window.
  timeRange?: { start: number; end: number } | null;
  onZoom?: (min: number, max: number) => void;
  onResetToFullData?: () => void;

  // --- controlled selection (for synced groups) ---
  // When onSelectionChange is provided, the drag-selection is lifted to the
  // parent: the chart reports its drag and renders the box from `selection`
  // (so every chart in the group shows the same selection).
  selection?: { min: number; max: number } | null;
  onSelectionChange?: (sel: { min: number; max: number } | null) => void;

  // Zoom limits in seconds (apply to buttons and drag-zoom).
  minRange?: number; // smallest visible window (zoom-in floor)
  maxRange?: number; // largest visible window (zoom-out ceiling)

  /** Local addition: draw each value flat until the next (values that hold until they change). */
  stepped?: boolean;
  /** Local addition: the x under the cursor (null when it leaves the plot). */
  onCursorX?: (x: number | null) => void;
}

// Derive one axis per unique scale, alternating left/right, when not given.
function deriveAxes(series: UPlotSeriesConfig[]): UPlotAxisConfig[] {
  const seen = new Set<string>();
  const axes: UPlotAxisConfig[] = [];
  for (const s of series) {
    if (seen.has(s.scale)) continue;
    seen.add(s.scale);
    axes.push({
      scale: s.scale,
      label: s.label,
      side: axes.length % 2 === 0 ? 3 : 1,
    });
  }
  return axes;
}

export default function UPlotChart({
  data,
  series,
  axes,
  width,
  height,
  title,
  seriesVisibility,
  onSeriesToggle,
  syncKey,
  showToolbar = true,
  enableYScaleControl = false,
  mode = 'historical',
  xMode = 'time',
  regions,
  timeWindow = 300,
  timeRange,
  onZoom,
  onResetToFullData,
  selection: controlledSelection,
  onSelectionChange,
  minRange,
  maxRange,
  stepped = false,
  onCursorX,
}: UPlotChartProps) {
  const onCursorXRef = useRef(onCursorX);
  onCursorXRef.current = onCursorX;
  // Controlled when a parent provides zoom handling (historical always; realtime
  // IMU group). Grouped selection when onSelectionChange is provided.
  const controlledZoom = !!onZoom;
  const grouped = !!onSelectionChange;

  // Clamp a visible-window duration (seconds) to the configured zoom limits.
  const clampRange = (r: number) => {
    let out = r;
    if (minRange != null) out = Math.max(out, minRange);
    if (maxRange != null) out = Math.min(out, maxRange);
    return out;
  };
  const containerRef = useRef<HTMLDivElement>(null);
  const outerRef = useRef<HTMLDivElement>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const plotRef = useRef<uPlot | null>(null);
  const [measuredWidth, setMeasuredWidth] = useState(0);

  // Interaction refs (ported from the original realtime/historical charts)
  const isInteractingRef = useRef(false); // realtime: pause auto-scroll
  const isDraggingRef = useRef(false);
  const hasZoomedRef = useRef(false); // realtime: zoom-once guard per drag
  const onZoomRef = useRef(onZoom);
  const onResetToFullDataRef = useRef(onResetToFullData);
  const onSelectionChangeRef = useRef(onSelectionChange);
  const timeRangeRef = useRef(timeRange);
  const showTooltipRef = useRef(true);

  const [isZoomed, setIsZoomed] = useState(false);
  const [showTooltip, setShowTooltip] = useState(true);

  // Manual y-axis ranges per scale key (absent/null = auto-fit to data). The
  // scales' range functions read the ref, so toggling auto/manual never
  // requires rebuilding the chart.
  const [yRanges, setYRanges] = useState<Record<string, { min: number; max: number } | null>>({});
  const yRangesRef = useRef(yRanges);
  const [showYScale, setShowYScale] = useState(false);
  // Input drafts for the Y-Scale popover, keyed by scale.
  const [yDraft, setYDraft] = useState<Record<string, { min: string; max: string }>>({});
  const [hoveredPoint, setHoveredPoint] = useState<{
    time: number;
    values: (number | null)[];
    x: number;
    y: number;
  } | null>(null);
  // Internal drag-selection (time range) when not part of a synced group.
  const [internalSelection, setInternalSelection] = useState<{
    min: number;
    max: number;
  } | null>(null);

  // The selection to display: the parent's (group) or our own.
  const activeSelection = grouped ? controlledSelection ?? null : internalSelection;
  // Report a drag selection to the parent (group) or keep it local.
  const reportSelection = (sel: { min: number; max: number } | null) => {
    if (grouped) onSelectionChangeRef.current?.(sel);
    else setInternalSelection(sel);
  };
  const [isDarkMode, setIsDarkMode] = useState(
    document.documentElement.classList.contains('dark')
  );

  const resolvedVisibility = useMemo(
    () => seriesVisibility ?? series.map(() => true),
    [seriesVisibility, series]
  );
  const resolvedAxes = useMemo(() => axes ?? deriveAxes(series), [axes, series]);

  const effectiveWidth = width && width > 0 ? width : measuredWidth;
  const ready = effectiveWidth > 0;

  // Self-measure the container when no explicit width is given. We measure with
  // integer offsetWidth and ignore no-op changes so sub-pixel jitter can't drive
  // a resize loop. Combined with `min-w-0` on the root (so the chart never forces
  // its grid/flex track wider), this is loop-free.
  useLayoutEffect(() => {
    if (width && width > 0) return;
    const el = outerRef.current;
    if (!el) return;
    const apply = (raw: number) => {
      const w = Math.floor(raw);
      if (w > 0) setMeasuredWidth((prev) => (prev === w ? prev : w));
    };
    apply(el.offsetWidth);
    resizeObserverRef.current = new ResizeObserver((entries) => {
      apply(entries[0]?.contentRect.width ?? 0);
    });
    resizeObserverRef.current.observe(el);
    return () => {
      resizeObserverRef.current?.disconnect();
      resizeObserverRef.current = null;
    };
  }, [width]);

  // A structural key so we only rebuild the chart when the config really changes.
  const configKey = useMemo(
    () => JSON.stringify({ series, axes: resolvedAxes, regions }),
    [series, resolvedAxes, regions]
  );

  // Keep callback/ref mirrors fresh without rebuilding the chart.
  useEffect(() => {
    onZoomRef.current = onZoom;
  }, [onZoom]);
  useEffect(() => {
    onResetToFullDataRef.current = onResetToFullData;
  }, [onResetToFullData]);
  useEffect(() => {
    onSelectionChangeRef.current = onSelectionChange;
  }, [onSelectionChange]);
  useEffect(() => {
    showTooltipRef.current = showTooltip;
  }, [showTooltip]);
  useEffect(() => {
    timeRangeRef.current = timeRange;
  }, [timeRange]);

  // Track dark-mode toggles (rebuilds chart for axis colors).
  useEffect(() => {
    const observer = new MutationObserver(() => {
      setIsDarkMode(document.documentElement.classList.contains('dark'));
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
    return () => observer.disconnect();
  }, []);

  // Initialize / rebuild the chart. Waits for a real width so it never
  // instantiates at a fallback size and then grows.
  useEffect(() => {
    if (!containerRef.current || !ready) return;

    const xAxisColor = isDarkMode ? '#ffffff' : '#000000';

    // Build Y scales (with optional fixed ranges).
    const scales: uPlot.Scales = { x: { time: xMode === 'time' } };
    if (mode === 'historical') {
      scales.x = {
        time: xMode === 'time',
        range: (_u, dataMin, dataMax) => {
          if (timeRangeRef.current) {
            return [timeRangeRef.current.start, timeRangeRef.current.end];
          }
          return [dataMin, dataMax];
        },
      };
    }
    for (const axis of resolvedAxes) {
      if (axis.range) {
        const r = axis.range;
        scales[axis.scale] = { range: () => r };
      } else {
        const key = axis.scale;
        // Auto-fit (uPlot's default 10% padded range) unless the user has
        // pinned a manual range via the Y-Scale control.
        scales[key] = {
          range: (_u, dataMin, dataMax) => {
            const manual = yRangesRef.current[key];
            if (manual) return [manual.min, manual.max];
            if (dataMin == null || dataMax == null) return [0, 1];
            return uPlot.rangeNum(dataMin, dataMax, 0.1, true);
          },
        };
      }
    }

    // X axis + one axis per scale. Grid is drawn only by the first Y axis.
    const uAxes: uPlot.Axis[] = [
      {
        space: 80,
        stroke: xAxisColor,
        grid: { show: true, stroke: 'rgba(100, 116, 139, 0.3)', width: 1 },
        splits: (u) => {
          const min = u.scales.x.min;
          const max = u.scales.x.max;
          // Guard against an unset/degenerate scale (would otherwise spew ticks).
          if (min == null || max == null || !isFinite(min) || !isFinite(max) || max <= min) {
            return [];
          }
          // Budget ~one label per 120px of plot area so labels never overlap,
          // however wide or narrow the panel is.
          const plotWidthPx = u.bbox.width / (window.devicePixelRatio || 1);
          const maxLabels = Math.max(2, Math.floor(plotWidthPx / 120));
          const incr =
            xMode === 'time'
              ? pickTimeIncrement(max - min, maxLabels)
              : pickIndexIncrement(max - min, maxLabels);
          const out: number[] = [];
          // Hard cap the count as a safety net (degenerate ranges, float drift).
          const cap = maxLabels + 2;
          let t = Math.ceil(min / incr) * incr;
          while (t <= max && out.length < cap) {
            out.push(t);
            t += incr;
          }
          return out;
        },
        values: (u, vals) => {
          const range = (u.scales.x.max ?? 0) - (u.scales.x.min ?? 0);
          return vals.map((v) =>
            xMode === 'time' ? formatAxisLabel(v, range) : formatIndexLabel(v)
          );
        },
      },
      ...resolvedAxes.map((axis, i) => ({
        scale: axis.scale,
        side: axis.side ?? (i % 2 === 0 ? 3 : 1),
        label: axis.label,
        labelSize: 30,
        size: 60,
        show: true,
        grid: {
          show: i === 0,
          stroke: 'rgba(100, 116, 139, 0.3)',
          width: 1,
        },
        stroke: xAxisColor,
      })),
    ];

    // Series: index 0 is time, then one per config entry.
    const uSeries: uPlot.Series[] = [
      { label: xMode === 'time' ? 'Time' : 'Sample' },
      ...series.map((s, i) => ({
        label: s.label,
        stroke: s.color,
        width: 2,
        scale: s.scale,
        show: resolvedVisibility[i] ?? true,
        // Stepped values hold until the next: a gap (null) means not known then, so it stays a gap.
        spanGaps: !stepped,
        ...(stepped ? { paths: uPlot.paths.stepped!({ align: 1 }) } : {}),
        // Leave points at uPlot's default: markers auto-appear once samples are
        // spaced far enough apart (i.e. when zoomed in), and hide when dense.
      })),
    ];

    const opts: uPlot.Options = {
      width: effectiveWidth,
      height,
      cursor: {
        drag: { x: true, y: false },
        ...(syncKey ? { sync: { key: syncKey } } : {}),
      },
      select: { show: true, left: 0, top: 0, width: 0, height: 0 },
      scales,
      axes: uAxes,
      series: uSeries,
      hooks: {
        // Paint the region bands over the plot area (local addition).
        draw: [
          (u: uPlot) => {
            if (!regions || regions.length === 0) return;
            const { ctx } = u;
            ctx.save();
            for (const rg of regions) {
              const xMin = u.scales.x.min ?? rg.from;
              const xMax = u.scales.x.max ?? rg.to;
              const from = Math.max(rg.from, xMin);
              const to = Math.min(rg.to, xMax);
              if (to <= from) continue;
              const x0 = u.valToPos(from, 'x', true);
              const x1 = u.valToPos(to, 'x', true);
              ctx.fillStyle = rg.color;
              ctx.fillRect(x0, u.bbox.top, x1 - x0, u.bbox.height);
            }
            ctx.restore();
          },
        ],
        // Re-assert any manual (pinned) y ranges after an x-scale change —
        // zooming/panning re-ranges the y scales and would otherwise snap them
        // back to auto-fit. Guarded (only sets when different, ignores y keys)
        // so it cannot recurse.
        setScale: [
          (u: uPlot, key: string) => {
            if (key !== 'x') return;
            for (const k of Object.keys(yRangesRef.current)) {
              const m = yRangesRef.current[k];
              if (!m) continue;
              const sc = u.scales[k];
              if (sc && (sc.min !== m.min || sc.max !== m.max)) {
                u.setScale(k, { min: m.min, max: m.max });
              }
            }
          },
        ],
        // Fires on release (uPlot does not fire this during the drag). The live
        // label is driven by the mouse handlers attached below. Here we only
        // apply the zoom, once.
        setSelect: [
          (u) => {
            const sel = u.select;
            if (sel && sel.width > 0 && sel.left !== sel.width && !hasZoomedRef.current) {
              hasZoomedRef.current = true;
              const rawMin = u.posToVal(sel.left, 'x');
              const rawMax = u.posToVal(sel.left + sel.width, 'x');
              // Clamp the dragged window to the zoom limits (around its center).
              const clamped = clampRange(rawMax - rawMin);
              const center = (rawMin + rawMax) / 2;
              const min = center - clamped / 2;
              const max = center + clamped / 2;

              if (onZoomRef.current) {
                // Controlled (historical, or realtime IMU group) — let the
                // parent own the zoom window (and sync it to the group).
                onZoomRef.current(min, max);
              } else if (mode === 'realtime') {
                // Standalone realtime — zoom the buffer in place.
                u.setScale('x', { min, max });
                setIsZoomed(true);
              }

              reportSelection(null);
              setTimeout(() => {
                u.setSelect({ left: 0, top: 0, width: 0, height: 0 });
                setTimeout(() => {
                  hasZoomedRef.current = false;
                }, 100);
              }, 0);
            }
            if (sel && sel.width === 0) {
              hasZoomedRef.current = false;
            }
          },
        ],
        setCursor: [
          (u) => {
            const { idx, left, top } = u.cursor;
            if (onCursorXRef.current) {
              onCursorXRef.current(left === null || left === undefined || left < 0 ? null : u.posToVal(left, 'x'));
            }

            if (!showTooltipRef.current || isDraggingRef.current || (u.select && u.select.width > 0)) {
              setHoveredPoint(null);
              return;
            }
            if (idx === null || idx === undefined || left === null || left === undefined) {
              setHoveredPoint(null);
              return;
            }
            const time = u.data[0][idx];
            if (time === null || time === undefined) {
              setHoveredPoint(null);
              return;
            }
            const dataX = u.valToPos(time as number, 'x');
            if (Math.abs(left - dataX) > 50) {
              setHoveredPoint(null);
              return;
            }
            const values = series.map((_, i) => {
              const val = u.data[i + 1]?.[idx];
              return val !== null && val !== undefined ? (val as number) : null;
            });
            setHoveredPoint({ time: time as number, values, x: left, y: top ?? 0 });
          },
        ],
      },
    };

    // In realtime, avoid clobbering the user's view if we rebuild mid-interaction.
    const initData =
      mode === 'realtime' && isInteractingRef.current && plotRef.current
        ? plotRef.current.data
        : data;

    const plot = new uPlot(opts, initData, containerRef.current);
    plotRef.current = plot;

    // Drive the selection-range label from raw drag events — uPlot's setSelect
    // hook only fires on release, so it can't show a live label during the drag.
    // We report the selected time range; the box is rendered from `activeSelection`
    // (which, for a synced group, is the shared parent selection on every chart).
    let dragging = false;
    let startX = 0;

    const onDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      dragging = true;
      isDraggingRef.current = true;
      if (mode === 'realtime') isInteractingRef.current = true;
      startX = e.clientX - plot.over.getBoundingClientRect().left;
    };
    const onMove = (e: MouseEvent) => {
      if (!dragging) return;
      const curX = e.clientX - plot.over.getBoundingClientRect().left;
      const minX = Math.min(startX, curX);
      const maxX = Math.max(startX, curX);
      if (maxX - minX < 3) {
        reportSelection(null);
        return;
      }
      reportSelection({ min: plot.posToVal(minX, 'x'), max: plot.posToVal(maxX, 'x') });
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      isDraggingRef.current = false;
      reportSelection(null);
    };

    plot.over.addEventListener('mousedown', onDown);
    plot.over.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);

    return () => {
      plot.over.removeEventListener('mousedown', onDown);
      plot.over.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      plot.destroy();
      plotRef.current = null;
    };
    // Rebuild only on structural changes, not on every data tick. `ready`
    // flips once (0 -> real width) so the chart is created a single time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDarkMode, mode, xMode, configKey, syncKey, ready, stepped]);

  // --- Data updates ---
  useEffect(() => {
    if (!plotRef.current || !data || data[0].length === 0) return;

    if (mode === 'realtime' && controlledZoom) {
      // Group-controlled realtime: parent owns the window. A non-null timeRange
      // pauses the chart at that window; null means "live" (auto-scroll).
      plotRef.current.setData(data);
      if (timeRange) {
        plotRef.current.setScale('x', { min: timeRange.start, max: timeRange.end });
      } else {
        const latest = data[0][data[0].length - 1] as number;
        plotRef.current.setScale('x', { min: latest - timeWindow, max: latest });
      }
    } else if (mode === 'realtime') {
      const hasActiveSelection = !!(plotRef.current.select && plotRef.current.select.width > 0);
      if (!isInteractingRef.current && !hasActiveSelection) {
        plotRef.current.setData(data);
        const latest = data[0][data[0].length - 1] as number;
        plotRef.current.setScale('x', { min: latest - timeWindow, max: latest });
      }
    } else {
      plotRef.current.batch(() => {
        plotRef.current!.setData(data);
        if (timeRange) {
          plotRef.current!.setScale('x', { min: timeRange.start, max: timeRange.end });
        }
      });
    }
  }, [data, timeWindow, timeRange, mode]);

  // Resize the plot when the measured/explicit width changes.
  useEffect(() => {
    if (plotRef.current && effectiveWidth > 0 && height > 0) {
      plotRef.current.setSize({ width: effectiveWidth, height });
    }
  }, [effectiveWidth, height]);

  // Apply visibility without rebuilding.
  useEffect(() => {
    if (!plotRef.current) return;
    resolvedVisibility.forEach((visible, i) => {
      plotRef.current!.setSeries(i + 1, { show: visible });
    });
  }, [resolvedVisibility]);

  // --- Toolbar handlers ---
  // "Go Live" (realtime): controlled groups ask the parent to clear the window;
  // standalone charts reset their own scale to the live window.
  const handleResetToLive = () => {
    if (controlledZoom) {
      onResetToFullDataRef.current?.();
      return;
    }
    isInteractingRef.current = false;
    setIsZoomed(false);
    if (plotRef.current && data[0]?.length > 0) {
      const latest = data[0][data[0].length - 1] as number;
      plotRef.current.setScale('x', { min: latest - timeWindow, max: latest });
    }
  };

  const handleViewAll = () => {
    if (controlledZoom) {
      if (mode === 'realtime') {
        // Show the full buffer (paused) across the group.
        if (data[0]?.length > 0) {
          onZoomRef.current?.(data[0][0] as number, data[0][data[0].length - 1] as number);
        }
      } else {
        onResetToFullDataRef.current?.();
      }
      return;
    }
    // Standalone realtime: show full buffer in place.
    if (plotRef.current && data[0]?.length > 0) {
      isInteractingRef.current = true;
      setIsZoomed(true);
      plotRef.current.setScale('x', {
        min: data[0][0] as number,
        max: data[0][data[0].length - 1] as number,
      });
    }
  };

  const handleZoom = (factor: number) => {
    if (!plotRef.current) return;
    const { min, max } = plotRef.current.scales.x;
    if (min === undefined || max === undefined) return;
    const center = (min + max) / 2;
    const newRange = clampRange((max - min) * factor);
    const newMin = center - newRange / 2;
    const newMax = center + newRange / 2;

    if (controlledZoom) {
      onZoomRef.current?.(newMin, newMax);
    } else {
      isInteractingRef.current = true;
      setIsZoomed(true);
      plotRef.current.setScale('x', { min: newMin, max: newMax });
    }
  };

  // --- Y-Scale (manual y-axis range) handlers ---
  const applyYRange = (scaleKey: string, manual: { min: number; max: number } | null) => {
    yRangesRef.current = { ...yRangesRef.current, [scaleKey]: manual };
    setYRanges(yRangesRef.current);
    const u = plotRef.current;
    if (!u) return;
    if (manual) {
      u.setScale(scaleKey, { min: manual.min, max: manual.max });
    } else {
      // Re-run the auto range functions by re-setting the data.
      u.setData(u.data);
    }
  };

  // Open the popover with drafts seeded from the manual range (if pinned) or
  // the chart's current visible range, so the user edits from what they see.
  const toggleYScalePopover = () => {
    if (!showYScale) {
      const u = plotRef.current;
      const draft: Record<string, { min: string; max: string }> = {};
      for (const axis of resolvedAxes) {
        const manual = yRanges[axis.scale];
        const sMin = manual?.min ?? u?.scales[axis.scale]?.min;
        const sMax = manual?.max ?? u?.scales[axis.scale]?.max;
        draft[axis.scale] = {
          min: sMin != null ? String(Number(sMin.toFixed(3))) : '',
          max: sMax != null ? String(Number(sMax.toFixed(3))) : '',
        };
      }
      setYDraft(draft);
    }
    setShowYScale((v) => !v);
  };

  const draftValid = (scaleKey: string) => {
    const d = yDraft[scaleKey];
    if (!d) return false;
    const min = Number(d.min);
    const max = Number(d.max);
    return d.min.trim() !== '' && d.max.trim() !== '' && Number.isFinite(min) && Number.isFinite(max) && min < max;
  };

  const anyManualY = Object.values(yRanges).some(Boolean);

  const xRange =
    (plotRef.current?.scales.x.max ?? 0) - (plotRef.current?.scales.x.min ?? 0);

  // Pixel geometry of the selection box for THIS panel (each panel in a synced
  // group computes its own from the shared {min,max} time range).
  const selBox = (() => {
    if (!activeSelection || !plotRef.current) return null;
    const u = plotRef.current;
    const dprNow = window.devicePixelRatio || 1;
    const leftPx = u.bbox.left / dprNow + u.valToPos(activeSelection.min, 'x');
    const rightPx = u.bbox.left / dprNow + u.valToPos(activeSelection.max, 'x');
    return { min: activeSelection.min, max: activeSelection.max, leftPx, widthPx: rightPx - leftPx };
  })();

  return (
    <div ref={outerRef} className="relative min-w-0">
      <style>{chartStyles}</style>

      {(title || showToolbar) && (
        <div className="mb-2 flex flex-wrap items-center gap-2">
          {title && (
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">{title}</h3>
          )}

          {showToolbar && (
            <div className="ml-auto flex flex-wrap justify-end gap-1.5">
          {onSeriesToggle &&
            series.map((s, i) => (
              <button
                key={i}
                onClick={() => onSeriesToggle(i)}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                  resolvedVisibility[i]
                    ? 'text-white'
                    : 'bg-gray-200 text-gray-500 hover:bg-gray-300 dark:bg-gray-700 dark:text-gray-400 dark:hover:bg-gray-600'
                }`}
                style={resolvedVisibility[i] ? { backgroundColor: s.color } : undefined}
                title={`Toggle ${s.label}`}
              >
                <span className="h-2 w-2 rounded-full bg-current" />
                {s.label.split(' ')[0]}
              </button>
            ))}

          <button
            onClick={handleViewAll}
            className="rounded-lg bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-200 dark:bg-white/[0.07] dark:text-gray-100 dark:ring-1 dark:ring-gray-500 dark:ring-inset dark:hover:bg-white/[0.13]"
            title="View all data"
          >
            View All
          </button>
          <button
            onClick={() => handleZoom(0.5)}
            className="rounded-lg bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-200 dark:bg-white/[0.07] dark:text-gray-100 dark:ring-1 dark:ring-gray-500 dark:ring-inset dark:hover:bg-white/[0.13]"
            title="Zoom in"
          >
            🔍+
          </button>
          <button
            onClick={() => handleZoom(2)}
            className="rounded-lg bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-200 dark:bg-white/[0.07] dark:text-gray-100 dark:ring-1 dark:ring-gray-500 dark:ring-inset dark:hover:bg-white/[0.13]"
            title="Zoom out"
          >
            🔍-
          </button>
          {enableYScaleControl && (
            <div className="relative">
              <button
                onClick={toggleYScalePopover}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                  anyManualY
                    ? 'bg-blue-600 text-white hover:bg-blue-700'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-white/[0.07] dark:text-gray-100 dark:ring-1 dark:ring-gray-500 dark:ring-inset dark:hover:bg-white/[0.13]'
                }`}
                title="Set manual y-axis ranges"
              >
                Y-Scale{anyManualY ? ' ✱' : ''}
              </button>

              {showYScale && (
                <div className="absolute right-0 top-full z-50 mt-1 w-72 rounded-lg border border-gray-200 bg-white p-3 shadow-lg dark:border-gray-600 dark:bg-gray-800">
                  {resolvedAxes.map((axis) => {
                    const draft = yDraft[axis.scale] ?? { min: '', max: '' };
                    const manual = yRanges[axis.scale];
                    const setDraft = (patch: Partial<{ min: string; max: string }>) =>
                      setYDraft((prev) => ({ ...prev, [axis.scale]: { ...draft, ...patch } }));
                    return (
                      <div key={axis.scale} className="mb-3 last:mb-0">
                        <div className="mb-1 flex items-center justify-between">
                          <span className="text-xs font-semibold text-gray-700 dark:text-gray-200">
                            {axis.label}
                          </span>
                          <span className={`text-[10px] font-medium uppercase tracking-wide ${manual ? 'text-blue-600 dark:text-blue-400' : 'text-gray-500 dark:text-gray-400'}`}>
                            {manual ? 'Manual' : 'Auto'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            inputMode="decimal"
                            placeholder="min"
                            value={draft.min}
                            onChange={(e) => setDraft({ min: e.target.value })}
                            className="w-full rounded-md border border-gray-300 bg-transparent px-2 py-1 text-xs text-gray-900 outline-none focus:border-blue-500 dark:border-gray-500 dark:text-white"
                          />
                          <span className="text-xs text-gray-500 dark:text-gray-400">–</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            placeholder="max"
                            value={draft.max}
                            onChange={(e) => setDraft({ max: e.target.value })}
                            className="w-full rounded-md border border-gray-300 bg-transparent px-2 py-1 text-xs text-gray-900 outline-none focus:border-blue-500 dark:border-gray-500 dark:text-white"
                          />
                          <button
                            onClick={() =>
                              applyYRange(axis.scale, {
                                min: Number(yDraft[axis.scale]?.min),
                                max: Number(yDraft[axis.scale]?.max),
                              })
                            }
                            disabled={!draftValid(axis.scale)}
                            className="rounded-md bg-blue-600 px-2 py-1 text-xs font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-gray-200 disabled:text-gray-500 dark:disabled:bg-gray-800 dark:disabled:text-gray-400"
                          >
                            Set
                          </button>
                          <button
                            onClick={() => applyYRange(axis.scale, null)}
                            disabled={!manual}
                            className="rounded-md border border-gray-300 px-2 py-1 text-xs font-medium text-gray-600 hover:bg-gray-100 disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-500 dark:border-gray-500 dark:disabled:bg-gray-800 dark:disabled:text-gray-400 dark:text-gray-100 dark:hover:bg-white/[0.13]"
                          >
                            Auto
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
          <button
            onClick={() => setShowTooltip((v) => !v)}
            className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
              showTooltip
                ? 'bg-purple-600 text-white hover:bg-purple-700'
                : 'bg-gray-200 text-gray-500 hover:bg-gray-300 dark:bg-gray-700 dark:text-gray-400 dark:hover:bg-gray-600'
            }`}
            title={showTooltip ? 'Hide tooltip' : 'Show tooltip'}
          >
            💬 {showTooltip ? 'On' : 'Off'}
          </button>
          {mode === 'realtime' && (controlledZoom ? !!timeRange : isZoomed) && (
            <button
              onClick={handleResetToLive}
              className="flex items-center gap-1.5 rounded-lg bg-green-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-green-700"
              title="Reset to live view"
            >
              <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
              Go Live
            </button>
          )}
            </div>
          )}
        </div>
      )}

      {/* Chart + selection label */}
      <div className="relative">
        <div
          ref={containerRef}
          className="w-full overflow-hidden rounded-lg bg-white dark:bg-gray-800"
          style={{ minHeight: height }}
        />

        {/* Selection rectangle + time-range label (synced across the group) */}
        {selBox && (
          <>
            <div
              className="pointer-events-none absolute top-0 bottom-0 z-40 border-x border-blue-500 bg-blue-500/15"
              style={{ left: `${selBox.leftPx}px`, width: `${selBox.widthPx}px` }}
            />
            <div
              className="pointer-events-none absolute top-1 z-50 -translate-x-1/2 transform whitespace-nowrap rounded-md bg-blue-600 px-2 py-1 text-xs font-semibold text-white shadow-lg"
              style={{ left: `${selBox.leftPx + selBox.widthPx / 2}px` }}
            >
              {xMode === 'time' ? (
                <>
                  {formatSelectionTime(selBox.min)} → {formatSelectionTime(selBox.max)} (
                  {formatDuration(selBox.max - selBox.min)})
                </>
              ) : (
                <>
                  {formatIndexLabel(selBox.min)} → {formatIndexLabel(selBox.max)} (
                  {formatIndexLabel(selBox.max - selBox.min)} samples)
                </>
              )}
            </div>
          </>
        )}
      </div>

      {/* Hover tooltip */}
      {showTooltip && hoveredPoint && (
        <div
          className="pointer-events-none absolute z-50 rounded-lg border border-gray-300 bg-white p-3 shadow-lg dark:border-gray-600 dark:bg-gray-800"
          style={{ left: `${hoveredPoint.x + 20}px`, top: `${hoveredPoint.y + 20}px` }}
        >
          <div className="mb-2 text-sm font-semibold text-gray-900 dark:text-white">
            {xMode === 'time'
              ? formatTimestamp(hoveredPoint.time, xRange, true)
              : `sample ${formatIndexLabel(hoveredPoint.time)}`}
          </div>
          <div className="space-y-1">
            {hoveredPoint.values.map((value, i) => {
              if (!resolvedVisibility[i]) return null;
              return (
                <div key={i} className="flex items-center gap-2 text-sm">
                  <div className="h-3 w-3 rounded-full" style={{ backgroundColor: series[i].color }} />
                  <span className="text-gray-600 dark:text-gray-400">{series[i].label}:</span>
                  <span className="font-medium text-gray-900 dark:text-white">
                    {value !== null ? value.toFixed(2) : 'N/A'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
