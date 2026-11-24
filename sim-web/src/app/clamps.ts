import type { Clamp, Site } from '../api/types';

/** The source a clamp's wire carries, from the site's cable ends ('' when none). */
export function sourceOf(sites: Site[], c: Clamp): string {
  const ce = sites.find((x) => x.external_id === c.site)?.cable_ends.find((x) => x.external_id === c.cable_end);
  return ce?.wires?.[c.wire - 1]?.source ?? '';
}

export const sameClamp = (a: Clamp | null, b: Clamp | null) => (a && b ? a.site === b.site && a.cable_end === b.cable_end && a.wire === b.wire : a === b);

export const clampText = (c: Clamp) => `${c.cable_end} L${c.wire}`;
