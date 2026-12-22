import type { ReactNode } from 'react';

/**
 * Kept the same as the portal's StatusChip (feed-mapper-portal src/components/ui/StatusChip.tsx).
 *
 * How a tail end stands, in the words, colours and icons the portal and the app share:
 * - matched: a person confirmed or decided the pair;
 * - to_confirm: a run found a head, not confirmed yet;
 * - cannot_tell: a run could not choose between heads; phases_unclear: one head, but which phase goes
 *   with which is not clear;
 * - conflict: against another confirmed result;
 * - no_head: a run found no head with the same current; not_connected: a person confirmed that;
 * - no_tail: a head that a run compared and found no tail for (heads only: not in the tail counts);
 * - not_tested: no run has compared it yet.
 */
export type Status =
  | 'matched'
  | 'to_confirm'
  | 'cannot_tell'
  | 'phases_unclear'
  | 'conflict'
  | 'no_head'
  | 'no_tail'
  | 'not_connected'
  | 'not_tested';

type Icon = 'check' | 'question' | 'similar' | 'alert' | 'cross' | 'dash';

/** `chip`: the chip's classes; `color`: the status's colour for lines, bars and dots. */
export const STATUS: Record<Status, { label: string; icon: Icon; chip: string; color: string }> = {
  matched: {
    label: 'Matched',
    icon: 'check',
    chip: 'bg-success-50 text-success-700 dark:bg-success-500/15 dark:text-success-400',
    color: 'var(--color-success-500)',
  },
  to_confirm: {
    label: 'To confirm',
    icon: 'question',
    chip: 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300',
    color: 'var(--color-brand-500)',
  },
  cannot_tell: {
    label: 'Cannot tell',
    icon: 'similar',
    chip: 'bg-warning-50 text-warning-700 dark:bg-warning-500/15 dark:text-warning-400',
    color: 'var(--color-warning-500)',
  },
  phases_unclear: {
    label: 'Phases unclear',
    icon: 'similar',
    chip: 'bg-warning-50 text-warning-700 dark:bg-warning-500/15 dark:text-warning-400',
    color: 'var(--color-warning-500)',
  },
  conflict: {
    label: 'Conflict',
    icon: 'alert',
    chip: 'bg-error-50 text-error-700 dark:bg-error-500/15 dark:text-error-300',
    color: 'var(--color-error-500)',
  },
  no_head: {
    label: 'No head',
    icon: 'cross',
    chip: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
    color: 'var(--color-gray-400)',
  },
  no_tail: {
    label: 'No tail',
    icon: 'cross',
    chip: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
    color: 'var(--color-gray-400)',
  },
  not_connected: {
    label: 'Not connected',
    icon: 'cross',
    chip: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
    color: 'var(--color-gray-400)',
  },
  not_tested: {
    label: 'Not tested',
    icon: 'dash',
    chip: 'bg-gray-50 text-gray-500 ring-1 ring-gray-200 ring-inset dark:bg-transparent dark:text-gray-400 dark:ring-gray-700',
    color: 'var(--color-gray-300)',
  },
};

/** The statuses in the order they are counted and listed (charts, filters). */
export const STATUS_ORDER: Status[] = ['matched', 'to_confirm', 'cannot_tell', 'phases_unclear', 'conflict', 'not_connected', 'no_head', 'not_tested'];

/** An end's status as the results say it (`how`: set once a person settled it). */
export function statusOfEnd(status: string, how?: string | null, reason?: string | null, side?: string | null): Status {
  switch (status) {
    case 'matched':
      return 'matched';
    case 'suggested':
      return 'to_confirm';
    case 'conflict':
      return 'conflict';
    case 'inconclusive':
      // Its recording did not arrive: not tested, not a head it could not tell.
      return reason === 'channel_ambiguous' ? 'phases_unclear' : reason === 'capture_missing' ? 'not_tested' : 'cannot_tell';
    case 'no_match':
      return how ? 'not_connected' : side === 'head' ? 'no_tail' : 'no_head';
    default:
      return 'not_tested';
  }
}

/**
 * A row's status as a sentence says the run's answer: one that cannot be confirmed now
 * (`confirm_blocked`) is the run's own word ("Matched"), not "To confirm". Never for a chip (blockedDetail).
 */
export function shownStatus(r: { status: string; confirm_blocked?: string | null }): string {
  return r.status === 'suggested' && r.confirm_blocked ? 'matched' : r.status;
}

/**
 * A run's answer that cannot be confirmed now, as its chip says it (the Needs a new run look, never
 * a green Matched): "found A17-H", "found A17-H · settings changed". Null when it is not blocked.
 */
export function blockedDetail(r: { status: string; confirm_blocked?: string | null; matched_end?: { name: string } | null }): string | null {
  if (!blockedToConfirm(r)) return null;
  const found = `found ${r.matched_end?.name ?? 'a head'}`;
  return r.confirm_blocked === 'config_changed' ? `${found} · settings changed` : found;
}

/** A run's answer that cannot be confirmed now: counted apart from To confirm (it needs measuring again). */
export const blockedToConfirm = (r: { status: string; confirm_blocked?: string | null }) => r.status === 'suggested' && !!r.confirm_blocked;

/** A run's outcome for an end, before anyone settled it: a head found is still to confirm. */
export function statusOfOutcome(outcome: string, reason?: string | null): Status {
  if (outcome === 'matched') return 'to_confirm';
  if (outcome === 'no_match') return 'no_head';
  return reason === 'channel_ambiguous' ? 'phases_unclear' : reason === 'capture_missing' ? 'not_tested' : 'cannot_tell';
}

/**
 * Why, in a few words after the status: "Cannot tell · no current". `heads`: how many it could not
 * tell apart (tails, for a head). None when there is nothing to add.
 */
export function reasonDetail(reason: string | null | undefined, heads = 0, side?: string | null): string | undefined {
  switch (reason) {
    case 'no_current':
      return 'no current';
    case 'clipped':
      return 'current too high for the CT';
    case 'capture_missing':
      return 'recording missing';
    case 'ambiguous':
      return heads > 1 ? `${heads} ${side === 'head' ? 'tails' : 'heads'} look the same` : undefined;
    case 'weak_fit':
      return 'not a close fit';
    default:
      return undefined;
  }
}

const PATHS: Record<Icon, ReactNode> = {
  check: <path d="M3 8.5l3 3 7-7" />,
  question: (
    <>
      <path d="M5.5 6a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.4" />
      <path d="M8 13h.01" />
    </>
  ),
  similar: (
    <>
      <path d="M2.5 6c1.8-1.6 3.7-1.6 5.5 0s3.7 1.6 5.5 0" />
      <path d="M2.5 10.5c1.8-1.6 3.7-1.6 5.5 0s3.7 1.6 5.5 0" />
    </>
  ),
  alert: (
    <>
      <path d="M8 3v6" />
      <path d="M8 12.5h.01" />
    </>
  ),
  cross: <path d="M4 4l8 8M12 4l-8 8" />,
  dash: <path d="M4 8h8" />,
};

export function StatusIcon({ status, className = 'size-3' }: { status: Status; className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={`shrink-0 ${className}`}
    >
      {PATHS[STATUS[status].icon]}
    </svg>
  );
}

/** A status in its word, colour and icon; `detail` follows it in the same chip (e.g. "confirmed", "2 heads"). */
export function StatusChip({
  status,
  detail,
  title,
  className = '',
}: {
  status: Status;
  detail?: ReactNode;
  title?: string;
  className?: string;
}) {
  const s = STATUS[status];
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${s.chip} ${className}`}
    >
      <StatusIcon status={status} />
      {/* The words in one run of text: when the chip may wrap (a narrow card), they wrap as a sentence. */}
      <span className="min-w-0">
        {s.label}
        {detail != null && detail !== '' && <span className="font-normal"> · {detail}</span>}
      </span>
    </span>
  );
}
