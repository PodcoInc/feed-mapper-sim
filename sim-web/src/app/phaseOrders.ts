import type { ChannelPair, RunPair } from '../api/app';

/** One phase order of a cable: head channel → tail channel for each phase, and its mean misfit (nrmse). */
export interface PhaseOrder {
  pairs: [number, number][];
  misfit: number;
}

/**
 * A three-phase (or two-phase) pair's best phase order (the run's channel map) and the next best of
 * the others (each channel pair at its own best lag, from the run's channel scores), with whether the
 * next is the best turned by one phase (each tail channel moved along the same way). Null when the
 * run kept no channel scores (older runs) or the cable has one channel.
 */
export function phaseOrders(pair: RunPair | undefined): { best: PhaseOrder; next: PhaseOrder; turned: boolean } | null {
  const map = pair?.channel_map ?? [];
  const grid = pair?.channel_scores ?? [];
  if (map.length < 2 || !grid.length) return null;
  const heads = map.map((c) => c.head.channel);
  const tails = [...new Set(grid.map((c) => c.tail.channel))].sort((a, b) => a - b);
  const cell = (h: number, t: number): ChannelPair | undefined => grid.find((c) => c.head.channel === h && c.tail.channel === t);
  const misfitOf = (c: ChannelPair | undefined) => (c && Number.isFinite(c.nrmse) ? c.nrmse : 2);
  const best: PhaseOrder = {
    pairs: map.map((c) => [c.head.channel, c.tail.channel]),
    misfit: map.reduce((n, c) => n + misfitOf(c), 0) / map.length,
  };
  const key = (o: [number, number][]) => o.map(([h, t]) => `${h}-${t}`).join('|');
  let next: PhaseOrder | null = null;
  for (const perm of permutations(tails)) {
    if (perm.length < heads.length) continue;
    const pairs = heads.map((h, i) => [h, perm[i]] as [number, number]);
    if (key(pairs) === key(best.pairs)) continue;
    const misfit = pairs.reduce((n, [h, t]) => n + misfitOf(cell(h, t)), 0) / pairs.length;
    if (!next || misfit < next.misfit) next = { pairs, misfit };
  }
  if (!next) return null;
  // Turned by one phase: every tail channel moved the same number of places along.
  const idx = (t: number) => tails.indexOf(t);
  const steps = best.pairs.map(([, t], i) => (idx(next!.pairs[i][1]) - idx(t) + tails.length) % tails.length);
  const turned = steps.every((s) => s === steps[0] && s !== 0);
  return { best, next, turned };
}

function permutations(xs: number[]): number[][] {
  if (xs.length <= 1) return [xs];
  return xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));
}
