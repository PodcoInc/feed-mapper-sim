import type { RunSummary } from '../api/app';

/**
 * A run's phase in a colour, the same wherever a run's progress is drawn (the run page's ring, the
 * runs list, the messages dock): bright, a hue each, apart from done (green) and failed (red).
 */
export const PHASE_COLOR: Record<RunSummary['state'], string> = {
  queued: '#eab308',
  preparing: '#06b6d4',
  capturing: '#465fff',
  uploading: '#d946ef',
  matching: '#8b5cf6',
  done: '#12b76a',
  failed: '#f04438',
  cancelled: '#98a2b3',
};

/** The phases a run goes through once it leaves the queue, with what the app calls them. */
export const PHASES: { state: RunSummary['state']; label: string; doing: string }[] = [
  { state: 'preparing', label: 'Prepare', doing: 'Preparing' },
  { state: 'capturing', label: 'Sample', doing: 'Capturing' },
  { state: 'uploading', label: 'Upload', doing: 'Uploading' },
  { state: 'matching', label: 'Compare', doing: 'Matching' },
];
