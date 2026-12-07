/** A cable end's key on a site: its side and its external id (a terminal of the same side and id is it). */
export const endKey = (e: { side: 'head' | 'tail'; external_id: string }) => `${e.side}:${e.external_id}`;

/**
 * How many of `terminals` have no cable end in `installed` (endKey), matched by side and id, not by
 * counts: a cable end that is not one of the terminals installs none of them.
 */
export function notInstalled(terminals: { id: string; side: 'head' | 'tail' }[], installed: Set<string>): number {
  return terminals.filter((t) => !installed.has(endKey({ side: t.side, external_id: t.id }))).length;
}

/** How many cable ends a site has: its terminals and its cable ends together, each (side and id) once. */
export function allEnds(terminals: { id: string; side: 'head' | 'tail' }[], ends: { side: 'head' | 'tail'; external_id: string }[]): number {
  return new Set([...terminals.map((t) => endKey({ side: t.side, external_id: t.id })), ...ends.map(endKey)]).size;
}
