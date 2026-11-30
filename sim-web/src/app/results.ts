import type { EndInfo, RunSummary, UserRef } from '../api/app';
import type { Tone } from '../components/ui';

export const who = (u: UserRef | null | undefined) => (u ? (u.name ?? u.id) : '');

export function endLabel(e: EndInfo): string {
  return e.name === e.external_id ? e.name : `${e.name} (${e.external_id})`;
}

/** [[1,1],[2,3]] as "1→1, 2→3" (head channel → tail channel). */
export function pairsText(p: number[][] | null | undefined): string {
  return p && p.length ? p.map(([h, t]) => `${h}→${t}`).join(', ') : '';
}

/**
 * A time, the same everywhere (app and portal): local, in full, 24-hour, e.g. 2026-11-29 13:46:50.
 */
export function when(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/**
 * A run's id, short: its first 12 hex digits (to the millisecond it was made, so runs started close
 * together still differ). The portal's run search takes it as it is.
 */
export const runShort = (id: string) => id.replace(/-/g, '').slice(0, 12);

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
