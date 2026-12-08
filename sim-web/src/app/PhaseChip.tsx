import { phasesWord } from './explain';

/**
 * A cable end's phases, "1-phase" / "Split-phase" / "3-phase": information (blue), never a state, so
 * it sits next to the name, apart from the status chip. Nothing when not known. The portal's is the same.
 */
export function PhaseChip({ phases, className = '' }: { phases: number | null | undefined; className?: string }) {
  const w = phasesWord(phases);
  if (!w) return null;
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full bg-brand-50 px-1.5 text-[10.5px] font-semibold text-brand-700 dark:bg-brand-500/15 dark:text-brand-300 ${className}`}>
      {w}
    </span>
  );
}
