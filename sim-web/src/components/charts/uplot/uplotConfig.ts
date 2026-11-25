// Copied from feed-mapper-portal (src/components/charts/uplot) 2026-11-25, unchanged.
// Copied from feed-algo-web (src/components/charts/uplot) 2026-11-10, with
// UPlotChart.tsx. Keep in sync with that copy.

import type uPlot from 'uplot';

// Custom styles for dark mode and better visibility
export const chartStyles = `
  /* Hide default legend */
  .u-legend {
    display: none !important;
  }

  /* Hide uPlot's native selection rect — we render our own overlay so it can
     be mirrored across a synced group of charts. */
  .u-select {
    display: none !important;
  }

  /* Dark mode adjustments */
  .dark .u-over,
  .dark .u-under {
    background: transparent !important;
  }

  /* Grid lines in dark mode */
  .dark .u-axis {
    stroke: rgba(156, 163, 175, 0.3) !important;
  }

  /* Cursor line */
  .u-cursor-x,
  .u-cursor-y {
    pointer-events: none;
  }

  .dark .u-cursor-x,
  .dark .u-cursor-y {
    border-color: rgba(156, 163, 175, 0.5) !important;
  }
`;

// Common axis grid configuration
export const createAxisGrid = (show: boolean = true): uPlot.Axis.Grid => ({
  show,
  stroke: 'rgba(100, 116, 139, 0.3)',
  width: 1,
});

// Format timestamp for tooltip/legend (Local time)
export const formatTimestamp = (
  timestamp: number,
  _range: number,
  includeMilliseconds: boolean = false
): string => {
  const date = new Date(timestamp * 1000);
  const year = date.getFullYear();
  const month = (date.getMonth() + 1).toString().padStart(2, '0');
  const day = date.getDate().toString().padStart(2, '0');
  const hours = date.getHours().toString().padStart(2, '0');
  const minutes = date.getMinutes().toString().padStart(2, '0');
  const seconds = date.getSeconds().toString().padStart(2, '0');

  // Local change: with includeMilliseconds (the hover tooltip) always show
  // milliseconds; captures here last seconds, so whole seconds say little.
  if (includeMilliseconds) {
    const ms = date.getMilliseconds().toString().padStart(3, '0');
    return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}.${ms}`;
  }

  // All other ranges: show date + time
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
};

// Full-precision local timestamp for the drag-selection label:
// "YYYY-MM-DD HH:MM:SS.mmm"
export const formatSelectionTime = (timestamp: number): string => {
  const d = new Date(timestamp * 1000);
  const p = (n: number, len = 2) => n.toString().padStart(len, '0');
  return (
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ` +
    `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`
  );
};

// Format timestamp for x-axis labels (more compact, Local time)
export const formatAxisLabel = (timestamp: number, range: number): string => {
  const date = new Date(timestamp * 1000);

  // Sub-second ranges: show milliseconds
  if (range <= 5) {
    const hours = date.getHours().toString().padStart(2, '0');
    const minutes = date.getMinutes().toString().padStart(2, '0');
    const seconds = date.getSeconds().toString().padStart(2, '0');
    const ms = date.getMilliseconds().toString().padStart(3, '0');
    return `${hours}:${minutes}:${seconds}.${ms}`;
  }

  // Very long ranges (> 7 days): show date only (MM/DD)
  if (range > 604800) {
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const day = date.getDate().toString().padStart(2, '0');
    return `${month}/${day}`;
  }

  // Multi-day ranges (1-7 days): show compact date + time (MM/DD HH:MM)
  if (range > 86400) {
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const day = date.getDate().toString().padStart(2, '0');
    const hours = date.getHours().toString().padStart(2, '0');
    const minutes = date.getMinutes().toString().padStart(2, '0');
    return `${month}/${day} ${hours}:${minutes}`;
  }

  // Intraday ranges: show time only (HH:MM:SS)
  const hours = date.getHours().toString().padStart(2, '0');
  const minutes = date.getMinutes().toString().padStart(2, '0');
  const seconds = date.getSeconds().toString().padStart(2, '0');
  return `${hours}:${minutes}:${seconds}`;
};

// "Nice" tick intervals in seconds, ascending.
const TIME_INCREMENTS = [
  0.01, 0.05, 0.1, 0.2, 0.5, // sub-second
  1, 2, 5, 10, 15, 30, // seconds
  60, 120, 300, 600, 1800, // minutes
  3600, 7200, 14400, 43200, // hours
  86400, 259200, 604800, // days
];

// Pick the smallest nice interval that fits within maxLabels across the range.
// Width-aware: narrow charts pass a small maxLabels, so labels never overlap.
export const pickTimeIncrement = (rangeSeconds: number, maxLabels: number): number => {
  const target = Math.max(1, maxLabels);
  for (const incr of TIME_INCREMENTS) {
    if (rangeSeconds / incr <= target) return incr;
  }
  return TIME_INCREMENTS[TIME_INCREMENTS.length - 1];
};

// Calculate adaptive time intervals for axis ticks
export const calculateTimeIncrement = (rangeSeconds: number): number => {
  // Sub-second
  if (rangeSeconds <= 0.1) return 0.01; // 10ms
  if (rangeSeconds <= 0.5) return 0.05; // 50ms
  if (rangeSeconds <= 1) return 0.1; // 100ms
  if (rangeSeconds <= 2) return 0.2; // 200ms
  if (rangeSeconds <= 5) return 0.5; // 500ms

  // Seconds
  if (rangeSeconds <= 15) return 1; // 1 second
  if (rangeSeconds <= 30) return 2; // 2 seconds
  if (rangeSeconds <= 60) return 5; // 5 seconds
  if (rangeSeconds <= 120) return 10; // 10 seconds
  if (rangeSeconds <= 300) return 30; // 30 seconds

  // Minutes
  if (rangeSeconds <= 600) return 60; // 1 minute
  if (rangeSeconds <= 1800) return 300; // 5 minutes
  if (rangeSeconds <= 3600) return 600; // 10 minutes

  // Hours
  if (rangeSeconds <= 10800) return 1800; // 30 minutes
  if (rangeSeconds <= 21600) return 3600; // 1 hour
  if (rangeSeconds <= 43200) return 7200; // 2 hours
  if (rangeSeconds <= 86400) return 14400; // 4 hours

  // Days
  if (rangeSeconds <= 259200) return 43200; // 12 hours
  if (rangeSeconds <= 604800) return 86400; // 1 day
  if (rangeSeconds <= 2592000) return 259200; // 3 days

  return 604800; // 7 days
};

// --- Local additions for feed-algo-web: index x-axis mode ---

// Pick a "nice" numeric tick interval (1/2/5 x 10^n) fitting maxLabels.
export const pickIndexIncrement = (range: number, maxLabels: number): number => {
  const rough = range / Math.max(1, maxLabels);
  const mag = Math.pow(10, Math.floor(Math.log10(Math.max(1, rough))));
  for (const m of [1, 2, 5, 10]) {
    if (m * mag >= rough) return m * mag;
  }
  return 10 * mag;
};

export const formatIndexLabel = (v: number): string =>
  Math.round(v).toLocaleString('en-US');

// Format duration in a human-readable way
export const formatDuration = (seconds: number): string => {
  const absSeconds = Math.abs(seconds);

  // Less than 1 second: show milliseconds
  if (absSeconds < 1) {
    return `${Math.round(absSeconds * 1000)} ms`;
  }

  // Less than 60 seconds: show seconds with 1 decimal
  if (absSeconds < 60) {
    return `${absSeconds.toFixed(1)} s`;
  }

  // Less than 1 hour: show minutes and seconds
  if (absSeconds < 3600) {
    const minutes = Math.floor(absSeconds / 60);
    const secs = Math.floor(absSeconds % 60);
    return `${minutes}m ${secs}s`;
  }

  // 1 hour or more: show hours, minutes, seconds
  const hours = Math.floor(absSeconds / 3600);
  const minutes = Math.floor((absSeconds % 3600) / 60);
  const secs = Math.floor(absSeconds % 60);
  return `${hours}h ${minutes}m ${secs}s`;
};
