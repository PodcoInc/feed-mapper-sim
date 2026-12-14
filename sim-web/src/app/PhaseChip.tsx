import { phasesWord } from './explain';

/**
 * A cable end's phases, "1P" / "Split" / "3P" (phasesShort): information (blue), never a state, so
 * it sits next to the name, apart from the status chip. Nothing when not known. The portal's is the same.
 */
export function PhaseChip({ phases, className = '' }: { phases: number | null | undefined; className?: string }) {
  const w = phasesWord(phases);
  if (!w) return null;
  return (
    <span title={w} className={`inline-flex shrink-0 items-center rounded-full bg-brand-50 px-1.5 text-[10.5px] font-semibold text-brand-700 dark:bg-brand-500/15 dark:text-brand-300 ${className}`}>
      {phasesShort(phases)}
    </span>
  );
}

/**
 * The phases in short, "1P" / "Split" / "3P" (the whole word on hover): every chip and label in the app
 * says it so. Sentences keep the whole word (phasesWord): "T-3 is 3-phase".
 */
export function phasesShort(phases: number | null | undefined): string | null {
  return phases === 1 ? '1P' : phases === 2 ? 'Split' : phases === 3 ? '3P' : null;
}
