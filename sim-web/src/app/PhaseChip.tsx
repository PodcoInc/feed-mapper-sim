import { phasesWord } from './explain';

/** A cable end's phases: information (blue), never a state, so it sits by the name. The same as the portal's. */
export function PhaseChip({ phases, className = '' }: { phases: number | null | undefined; className?: string }) {
  const w = phasesWord(phases);
  if (!w) return null;
  return (
    <span title={w} className={`inline-flex shrink-0 items-center rounded-full bg-brand-50 px-1.5 text-[10.5px] font-semibold text-brand-700 dark:bg-brand-500/15 dark:text-brand-300 ${className}`}>
      {phasesShort(phases)}
    </span>
  );
}

/** The phases in short for every app chip and label; sentences keep the whole word (phasesWord). */
export function phasesShort(phases: number | null | undefined): string | null {
  return phases === 1 ? '1P' : phases === 2 ? 'Split' : phases === 3 ? '3P' : null;
}
