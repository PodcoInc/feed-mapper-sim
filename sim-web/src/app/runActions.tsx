import type { PriorResult, RunAction } from '../api/app';
import { shortWhen } from '../components/ui/rules';
import { PARTNER_REMOVED, partnerRemoval } from './explain';
import { who } from './results';

/**
 * The chip of an action taken from a run's answer. Keep the words in step with the portal's
 * (feed-mapper-portal src/admin/runActionRows.ts, actionChip): the same action reads the same in both.
 */
export function actionChip(a: RunAction): { text: string; tone: 'ok' | 'no' | 'replace' | 'clear' } {
  switch (a.kind) {
    case 'not_right':
      return { text: '✕ Not right', tone: 'no' };
    case 'cleared':
      return partnerRemoval(a.note) ? { text: `⊘ ${PARTNER_REMOVED}`, tone: 'clear' } : { text: '⊘ Cleared', tone: 'clear' };
    case 'decided':
      return { text: a.replaced.length ? '⇄ Decided, replacing' : '✎ Decided', tone: a.replaced.length ? 'replace' : 'ok' };
    default:
      if (a.replaced.length) return { text: '⇄ Confirmed, replacing', tone: 'replace' };
      return { text: a.matched_end ? '✓ Confirmed' : '✓ Confirmed not connected', tone: 'ok' };
  }
}

const TONE: Record<ReturnType<typeof actionChip>['tone'], string> = {
  ok: 'bg-success-50 text-success-700 ring-success-200 dark:bg-success-500/15 dark:text-success-400 dark:ring-success-500/30',
  no: 'bg-error-50 text-error-700 ring-error-200 dark:bg-error-500/15 dark:text-error-400 dark:ring-error-500/30',
  replace: 'bg-brand-50 text-brand-700 ring-brand-200 dark:bg-brand-500/15 dark:text-brand-300 dark:ring-brand-500/30',
  clear: 'bg-gray-100 text-gray-700 ring-gray-300 dark:bg-white/5 dark:text-gray-300 dark:ring-gray-600',
};

/**
 * What a result replaced, for the viewer: the same tail's own earlier result ("replaced your earlier
 * DB-5 ↔ CB-5", or "FX Cat's earlier …"), or another tail's ("replaced DB-3 ↔ CB-3, yours" / "FX Cat's").
 * The portal says the same without "your" (runActionRows.ts, replacedWords).
 */
export function replacedWords(p: PriorResult, tailId: string, user: string): string {
  const pair = `${p.cable_end.name} ↔ ${p.matched_end?.name ?? 'not connected'}`;
  const whose = p.user.id === user ? 'your' : `${who(p.user)}'s`;
  if (p.cable_end.id === tailId) return `replaced ${whose} earlier ${pair}`;
  return `replaced ${pair}, ${p.user.id === user ? 'yours' : `${who(p.user)}'s`}`;
}

/** The portal's "After the run" tag: what happened with the run's answer, not what the run found. */
export const AFTER_THE_RUN_CLASS =
  'rounded-md bg-sky-50 px-1.5 py-px text-[10.5px] font-semibold tracking-wide text-sky-700 ring-1 ring-sky-300 ring-inset dark:bg-sky-500/15 dark:text-sky-300 dark:ring-sky-400/40';

/**
 * Under a tail of a run's page: each thing people did with the run's answer for it, oldest first,
 * as fixed history ("You" for the viewer). Where the tail stands now is its sheet's and the map's.
 */
export function RunActionLines({ actions, user }: { actions: RunAction[]; user: string }) {
  if (!actions.length) return null;
  return (
    <div className="space-y-1.5 text-xs">
      {actions.map((a, i) => {
        const chip = actionChip(a);
        const removed = a.kind === 'cleared' ? partnerRemoval(a.note) : null;
        const note = removed ? removed.note : a.note;
        const by = a.by.id === user ? 'You' : who(a.by);
        return (
          <div key={i}>
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
              <span className={AFTER_THE_RUN_CLASS}>After the run</span>
              <span className={`inline-flex rounded-full px-2 py-px font-semibold ring-1 ring-inset ${TONE[chip.tone]}`}>{chip.text}</span>
              {a.matched_end && a.kind !== 'cleared' && <b className="text-gray-800 dark:text-white/90">{a.kind === 'not_right' ? a.matched_end.name : `→ ${a.matched_end.name}`}</b>}
              <span className="text-gray-600 dark:text-gray-300">
                {by} · {shortWhen(a.at)}
                {note && <i> · “{note}”</i>}
              </span>
            </div>
            {a.replaced.map((p) => (
              <div key={p.id} className="mt-0.5 pl-1 text-gray-500 dark:text-gray-400">
                {replacedWords(p, a.tail.id, user)}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
