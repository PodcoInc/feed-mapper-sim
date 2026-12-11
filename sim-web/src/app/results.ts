import type { EndInfo, ResultDetail, ResultRow, RunSummary, Standing, UserRef } from '../api/app';
import type { Tone } from '../components/ui';

export const who = (u: UserRef | null | undefined) => (u ? (u.name ?? u.id) : '');

/** Who did something, as the viewer reads it: "You" for themselves, else their name. */
export const whoTo = (u: UserRef | null | undefined, viewer: string) => (u && u.id === viewer ? 'You' : who(u));

/**
 * A run's answer for a tail that waits, in conflict with a confirmed result, as Results says it:
 * the server says so, or a result in the way is someone else's (not the tail owner's own older one).
 */
/**
 * A replaced result whose run's suggestion still stands on the server (P2, 2026-12-07): `conflict`
 * (its head is confirmed to another tail: it can be put back) or `suggested` (its head is free
 * again: it can be confirmed). Drawn and settled by that status, with a "Replaced later" tag; a
 * cleared one is not (it no longer counts).
 */
export function replacedLive(r: { replaced?: boolean; cleared?: boolean; status: string } | null | undefined): boolean {
  return !!r && !!r.replaced && !r.cleared && (r.status === 'conflict' || r.status === 'suggested');
}

export function waitingInConflict(standing: Standing | null | undefined, d: ResultDetail | null | undefined): boolean {
  if (standing !== 'waiting' || !d) return false;
  const owner = d.cable_end.user?.id;
  return d.status === 'conflict' || d.conflict || d.conflict_with.length > 0 || (d.would_replace ?? []).some((r) => r.user.id !== owner);
}

/**
 * A user's tails to settle (the same everywhere, as the portal counts them): tested by a run and
 * without a confirmed result yet: to confirm, conflict, cannot tell / phases unclear, or no head not
 * settled (Not connected ✓, or marked not right: run again). Settled + to settle + not tested = all.
 */
export function toSettle(rows: ResultRow[], user: string): number {
  return settleRows(rows, user).length;
}

/** The rows `toSettle` counts, in the board's order (by external id, numbers as numbers). */
/** The server's newer_agrees on a settled tail's row: true, the owner's newer run found the same; false, something else; else null. */
const newerOf = (r: ResultRow | undefined): boolean | null | undefined => (r as (ResultRow & { newer_agrees?: boolean | null }) | undefined)?.newer_agrees;

/** A settled tail its owner's newer run (`runId`, when given) agrees with: nothing to settle (full-4 #2). */
export const newerAgrees = (r: ResultRow | undefined, runId?: string): boolean => !!r && newerOf(r) === true && (!runId || r.run_id === runId);

/** A settled tail whose owner's newer run found something else: that run waits to be settled. */
export const newerDisagrees = (r: ResultRow): boolean => !!r.how && newerOf(r) === false;

export function settleRows(rows: ResultRow[], user: string): ResultRow[] {
  return rows
    // Its recording missing counts as not tested (P3), not as one to settle. A settled one whose owner's
    // newer run found something else is to settle too (as its run page says); one it agrees with is not.
    .filter(
      (r) =>
        r.cable_end.side === 'tail' &&
        r.cable_end.user?.id === user &&
        ((!r.how && r.status !== 'untested' && r.status !== 'matched' && !(r.status === 'inconclusive' && r.reason === 'capture_missing')) || newerDisagrees(r)),
    )
    .sort((a, b) => a.cable_end.external_id.localeCompare(b.cable_end.external_id, undefined, { numeric: true }));
}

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

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** A run's state as every badge says it (the portal's words): Queued, Preparing, … Done, Failed, Cancelled. */
export const runStateLabel = (s: string) => cap(s);

/** A simulated device's state as a badge says it: Off (no power), Online, or its state (Joining, Awaiting approval…). */
export const deviceStateLabel = (power: boolean, state: string) => (!power ? 'Off' : cap(state.replace(/_/g, ' ')));

/** How long ago, for a recent time (under a day); an older one in full (`when`). As the portal's ago(). */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '—';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return when(iso);
}
