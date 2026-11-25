import type { Clamp, Line, Site } from '../api/types';

/** The line a clamp's slot carries (undefined: nothing, or no such slot). */
export function lineOf(sites: Site[], c: Clamp): Line | undefined {
  const site = sites.find((x) => x.external_id === c.site);
  const slot = site?.terminals.find((t) => t.id === c.terminal)?.slots[c.slot - 1];
  if (!site || !slot?.instance) return undefined;
  return site.lines?.find((l) => l.key === `${site.external_id}/${slot.instance}/${slot.conductor || 1}`);
}

export const sameClamp = (a: Clamp | null, b: Clamp | null) => (a && b ? a.site === b.site && a.terminal === b.terminal && a.slot === b.slot : a === b);

export const clampText = (c: Clamp) => `${c.terminal} L${c.slot}`;
