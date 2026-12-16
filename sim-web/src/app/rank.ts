import type { RunPair, RunView } from '../api/app';
import { noneFitsClosely } from './explain';

/** Since engine kxk-9 an end ranks its candidates by their worst wire's nrmse (lower fits better); before, by score (mean r). */
export function ranksByNrmse(run: Pick<RunView, 'result'> | null | undefined): boolean {
  const m = /kxk-(\d+)/.exec(run?.result?.engine_version ?? '');
  return !!m && Number(m[1]) >= 9;
}

/** Sorts a run's candidates best first, as that run ranked them; one without an nrmse goes last. */
export function byRunFit(run: Pick<RunView, 'result'> | null | undefined) {
  const nrmse = ranksByNrmse(run);
  const fit = (p: Pick<RunPair, 'score' | 'nrmse'>) => (nrmse ? (p.nrmse != null && Number.isFinite(p.nrmse) ? -p.nrmse : -10) : (p.score ?? -1));
  return (a: Pick<RunPair, 'score' | 'nrmse'>, b: Pick<RunPair, 'score' | 'nrmse'>) => fit(b) - fit(a);
}

export type Stand = 'alone' | 'ahead' | 'close';

/**
 * How an end stands against its other candidates, for words only. Alone: it fits on every phase with
 * just one candidate (`fits`) and none other came near (`near`), told from the candidates, never from
 * the margin (since kxk-9 a margin with no rival is the nrmse limit minus the fit, not near 1). Ahead:
 * its margin clears the run's. Close: it does not. Null when the run gave it no margin.
 */
export function standOf(c: { fits: number; near: number }, margin: number | null, marginMin: number): Stand | null {
  if (margin === null) return null;
  if (margin < marginMin) return 'close';
  return c.fits === 1 && c.near === 0 ? 'alone' : 'ahead';
}

/**
 * Cannot tell (ambiguous) with no close fit among `heads` (the run's candidates): each one's pair with
 * `tailId` fits more loosely than the run's close-fit limit (kxk-8 on). Said as weak_fit, not as two
 * right answers: its own head may not have been in the run.
 */
export function noneCloseOf(run: Pick<RunView, 'result' | 'thresholds'> | null | undefined, tailId: string, heads: string[]): boolean {
  const pairs = run?.result?.pairs ?? [];
  return noneFitsClosely(
    heads.map((h) => pairs.find((p) => p.head.id === h && p.tail.id === tailId)?.nrmse),
    run?.thresholds?.close_fit_nrmse,
  );
}
