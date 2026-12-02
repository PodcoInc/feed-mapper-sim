import { when } from './results';

/**
 * What a device's current is: a reading of its last status report (about every minute), or live
 * while it is watched. The same words in the app and the portal (portal utils/reading.ts).
 */

/** Past this, a report is late: shown on the card, not only on hover. */
export const LATE_MS = 120_000;

export interface Reading {
  /** For the title of the numbers. */
  title: string;
  /** Shown beside them when the report is late or the device offline. */
  note: { text: string; tone: 'late' | 'offline' } | null;
}

/** How long ago, for a recent time (under a day); an older one in full. */
function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return when(iso);
}

export function readingOf(
  d: { online: boolean; watched?: boolean; last_status_at: string | null } | undefined,
  now = Date.now(),
): Reading {
  if (!d) return { title: '', note: null };
  const at = d.last_status_at;
  const whenText = at ? `${ago(at, now)} (${when(at).slice(11)})` : 'never';
  if (!d.online)
    return {
      title: `Last report ${whenText}; the device is offline.`,
      note: { text: at ? `offline · ${ago(at, now)}` : 'offline', tone: 'offline' },
    };
  if (d.watched) return { title: 'Live: read every second while watched.', note: null };
  const late = !at || now - Date.parse(at) > LATE_MS;
  return {
    title: `Reported ${whenText}. Devices report about every minute; Watch for every second.`,
    note: late ? { text: at ? ago(at, now) : 'no report yet', tone: 'late' } : null,
  };
}

/** The colour of a note: orange when late, grey text when offline (no fading). */
export const noteClass = (tone: 'late' | 'offline') =>
  tone === 'late' ? 'text-warning-600 dark:text-warning-400' : 'text-gray-500 dark:text-gray-400';
