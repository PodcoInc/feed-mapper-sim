import type { Standing } from '../api/app';

/**
 * Where a tail's conclusion in a run stands (the server's standing), in the words of every page
 * (the portal's utils/standing has the same): one capitalised set.
 */
export const STANDING_LABEL: Record<Standing, string> = {
  waiting: 'To settle',
  confirmed: 'Confirmed',
  decided: 'Decided',
  rejected: 'Not right',
  outdated: 'Not settled · a newer run',
  replaced: 'Replaced later',
  cleared: 'Cleared',
};
