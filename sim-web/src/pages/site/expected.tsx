import { wirePairText } from '../../app/explain';
import type { ReactNode } from 'react';
import type { Expected } from '../../api/types';
import { STATUS, StatusIcon, type Status } from '../../app/StatusChip';

/**
 * What the simulator expects a run to conclude for a tail, in the platform's words and in the
 * StatusChip look, the same on every simulator page (Workspace, Summary, a run's verdict):
 * - found: the run should find this head (blue, as a run's find is on every page);
 * - cannot_tell: heads with the same current, it cannot choose; phases_unclear: one head, but its
 *   phases carry the same load, so which goes with which cannot be told;
 * - no_head: no head carries its current; no_current: its CT reads nothing;
 * - unknown: the simulator cannot judge it.
 */
export type ExpectedKey = 'found' | 'cannot_tell' | 'phases_unclear' | 'no_head' | 'no_current' | 'unknown';

/** Each kind: its word, and the status whose colour (`look`) and icon (`icon`) it takes. */
export const EXPECTED: Record<ExpectedKey, { label: string; look: Status; icon: Status }> = {
  found: { label: 'Found a head', look: 'to_confirm', icon: 'matched' },
  cannot_tell: { label: 'Cannot tell', look: 'cannot_tell', icon: 'cannot_tell' },
  phases_unclear: { label: 'Phases unclear', look: 'phases_unclear', icon: 'phases_unclear' },
  no_head: { label: 'No head', look: 'no_head', icon: 'no_head' },
  no_current: { label: 'No current', look: 'no_head', icon: 'not_tested' },
  unknown: { label: 'Cannot judge', look: 'not_tested', icon: 'not_tested' },
};

/** The order they are counted and listed in. */
export const EXPECTED_ORDER: ExpectedKey[] = ['found', 'cannot_tell', 'phases_unclear', 'no_head', 'no_current', 'unknown'];

/** Its colour for dots and lines. */
export const expectedColor = (k: ExpectedKey) => STATUS[EXPECTED[k].look].color;

/** Which kind an expectation is. */
export function expectedKey(e: Expected): ExpectedKey {
  if (e.kind === 'match') return 'found';
  if (e.kind === 'no_match') return 'no_head';
  if (e.kind === 'inconclusive') {
    // Set by the sim-server when one head's phases carry the same load (sim Q-09).
    if ((e as Expected & { phases_alike?: boolean }).phases_alike) return 'phases_unclear';
    return e.why.includes('no current') ? 'no_current' : 'cannot_tell';
  }
  return 'unknown';
}

const pairs = (p?: [number, number][]) => (p ?? []).map(([a, b]) => `${a}→${b}`).join(', ');

/**
 * What it says beside its word: the head it should find (and the channel pairs when they are not
 * the plain 1→1), or that Cannot tell is right too.
 */
export function expectedDetail(e: Expected, { byWire = false }: { byWire?: boolean } = {}): string {
  const p = e.pairs ?? [];
  const showPairs = p.length > 1 || p.some(([a, b]) => a !== b);
  // The site's answer key pairs the cables' slots, which are their wires (L): "L1→L3 · L2→L1". A run's
  // verdict pairs device channels: "ch 1→3, 2→1".
  const shown = byWire ? wirePairText(p, p.length) : `ch ${pairs(p)}`;
  if (e.kind === 'match') return `${e.head?.name ?? '?'}${showPairs ? ` (${shown})` : ''}${e.either ? ', or Cannot tell' : ''}`;
  if (e.kind === 'no_match' && e.either) return 'or Cannot tell';
  return '';
}

/** One line of text: "Found a head · CB-1", "No head, or Cannot tell". */
export function expectedText(e: Expected): string {
  const d = expectedDetail(e);
  const k = expectedKey(e);
  if (!d) return EXPECTED[k].label;
  return k === 'found' ? `${EXPECTED[k].label} · ${d}` : `${EXPECTED[k].label}, ${d}`;
}

/** A kind as a chip, as StatusChip draws a status; `detail` follows the word, `count` after it. */
export function ExpectedChip({
  k,
  detail,
  count,
  title,
  className = '',
}: {
  k: ExpectedKey;
  detail?: ReactNode;
  count?: number;
  title?: string;
  className?: string;
}) {
  const x = EXPECTED[k];
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${STATUS[x.look].chip} ${className}`}
    >
      <StatusIcon status={x.icon} />
      {x.label}
      {count !== undefined && <b className="font-semibold">{count}</b>}
      {detail != null && detail !== '' && <span className="font-normal">· {detail}</span>}
    </span>
  );
}
