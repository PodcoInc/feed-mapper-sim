import type { VerdictKind } from '../../api/types';
import { VERDICT, VERDICTS } from '../../app/Verdicts';

/**
 * The simulator's own score on a run (rule 8, docs/design/app/ui-rules): Correct, Not decided, Wrong
 * answer… are the simulator's judgement, not a tail's status, so they never take the status
 * colours. A violet pill with a small SIM tag; only "Wrong answer" (and "Missed") has red words, as
 * a warning.
 */

/** Each score's mark, in front of its word. */
const MARK: Record<VerdictKind, string> = {
  correct: '✓',
  undecided: '≈',
  unexpected: '≈',
  wrong: '!',
  missed: '!',
  unknown: '?',
};

/** The scores that are a warning (red words). */
export const SIM_WARN: VerdictKind[] = ['wrong', 'missed'];

/** The violet of the simulator's own things, for bars and numbers that go with the pills. */
export const SIM_COLOR = 'var(--color-violet-500)';
export const SIM_COLOR_SOFT = 'var(--color-violet-300)';

/** One score as a pill: "SIM ✓ Correct 5". `tag`: the SIM tag (off when the pills sit under a SIM title). */
export function SimScore({ k, n, tag = true, title }: { k: VerdictKind; n?: number; tag?: boolean; title?: string }) {
  const warn = SIM_WARN.includes(k);
  return (
    <span
      title={title}
      className={[
        'inline-flex items-center gap-1 rounded-full bg-violet-50 py-0.5 pr-2 pl-1 text-[11.5px] font-medium whitespace-nowrap ring-1 ring-violet-200 ring-inset dark:bg-violet-500/15 dark:ring-violet-500/40',
        warn ? 'text-error-700 dark:text-error-300' : 'text-violet-700 dark:text-violet-300',
        tag ? '' : 'pl-2',
      ].join(' ')}
    >
      {tag && <span className="rounded bg-violet-500 px-1 text-[9.5px] font-bold text-white">SIM</span>}
      <span className="font-bold">{MARK[k]}</span>
      {VERDICT[k].label}
      {n !== undefined && <b className="font-bold">{n}</b>}
    </span>
  );
}

/** A run's scores as pills, worst first; nothing when there are none. */
export function SimCounts({ counts, tag = true }: { counts: Partial<Record<VerdictKind, number>>; tag?: boolean }) {
  const shown = VERDICTS.filter((k) => (counts[k] ?? 0) > 0);
  if (!shown.length) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {shown.map((k) => (
        <SimScore key={k} k={k} n={counts[k]} tag={tag} />
      ))}
    </span>
  );
}
