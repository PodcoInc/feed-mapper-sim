import type { ResultRow } from '../api/app';
import { goneKeyOfRow } from './lineStates';
import { statusOfEnd, type Status } from './StatusChip';

/** A tail's place in a site's summary: not installed, no longer counts, or its status. */
export type TailKey = 'uninstalled' | 'gone' | Status;

/**
 * Where a tail stands in a site's summary, the same on the site's map and its card in the Sites list.
 * `device`: a device is on it now; `kept`: none, but it is known with its result kept (cable-end-persist).
 * No device and no result of its own (none, or not tested): not installed. Its result no longer counts
 * (Not right, replaced, cleared): gone. Else its status (replaced but its suggestion still standing: that status).
 */
export function tailKey(r: ResultRow | undefined, where: { device: boolean; kept: boolean }): TailKey {
  if (!where.device && !(where.kept && r && r.status !== 'untested')) return 'uninstalled';
  if (!r || r.status === 'untested') return 'not_tested';
  if (goneKeyOfRow(r)) return 'gone';
  return statusOfEnd(r.status, r.how, r.reason);
}
