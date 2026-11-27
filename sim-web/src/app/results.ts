import type { EndInfo, EndResult, EndStatus, RunSummary, Standing, UserRef } from '../api/app';
import type { Tone } from '../components/ui';

export const who = (u: UserRef | null | undefined) => (u ? (u.name ?? u.id) : '');

export function endLabel(e: EndInfo): string {
  return e.name === e.external_id ? e.name : `${e.name} (${e.external_id})`;
}

export function outcomeTone(o: EndResult['outcome']): Tone {
  if (o === 'matched') return 'success';
  if (o === 'inconclusive') return 'warning';
  return 'gray';
}

export function standingTone(s: Standing | null): Tone {
  if (s === 'confirmed') return 'success';
  if (s === 'decided') return 'violet';
  if (s === 'waiting') return 'brand';
  if (s === 'rejected' || s === 'replaced') return 'error';
  return 'gray';
}

export function statusTone(s: EndStatus): Tone {
  if (s === 'matched') return 'success';
  if (s === 'suggested') return 'brand';
  if (s === 'conflict') return 'error';
  if (s === 'inconclusive') return 'warning';
  return 'gray';
}

/** [[1,1],[2,3]] as "1→1, 2→3" (head channel → tail channel). */
export function pairsText(p: number[][] | null | undefined): string {
  return p && p.length ? p.map(([h, t]) => `${h}→${t}`).join(', ') : '';
}

export function when(t: string | null | undefined): string {
  return t ? new Date(t).toLocaleString() : '';
}

export const appBase = (user: string, site: string) => `/app/u/${encodeURIComponent(user)}/sites/${encodeURIComponent(site)}`;

/** A score or margin: three decimals, or scientific when that would show 0.000. */
export function num(v: number): string {
  return v !== 0 && Math.abs(v) < 0.001 ? v.toExponential(1) : v.toFixed(3);
}

export function stateTone(s: RunSummary['state']): Tone {
  if (s === 'done') return 'success';
  if (s === 'failed') return 'error';
  if (s === 'cancelled') return 'gray';
  if (s === 'queued') return 'warning';
  return 'brand';
}
