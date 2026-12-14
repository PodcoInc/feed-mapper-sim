import type { DomainState } from '../api/app';

/**
 * A device as people know it, the same on every page (and in the portal and the simulator):
 * "QA-H2 on CB-2"; only the name when it is on none; its MAC only when nothing better is known.
 */
export function deviceLabel(state: DomainState | null | undefined, id: string, name?: string | null): string {
  const dev = state?.devices.find((d) => d.device_id === id);
  const n = dev?.name ?? name ?? id;
  // A name that already says its cable end ("E50 T-23") is not followed by "on T-23".
  const ends = (state?.cable_ends ?? []).filter((c) => c.device_id === id && !n.includes(c.name)).map((c) => c.name);
  return ends.length ? `${n} on ${ends.join(' / ')}` : n;
}

/** The same as a function of the id, for explainFailure and friends. */
export const labeller = (state: DomainState | null | undefined) => (id: string) => deviceLabel(state, id);
