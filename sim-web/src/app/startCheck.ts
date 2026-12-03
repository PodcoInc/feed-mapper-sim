import type { DomainState, Issue } from '../api/app';

/**
 * Whether this user's test can start now, worked out as the server checks it when the run is sent
 * (mapper-server src/domain/readiness.rs): the run records every head of the site and this user's
 * tails, so it cannot start with no head, with no tail of this user, or with one of those devices
 * offline. Another user's tail being offline does not matter. Warnings (battery low, no current…)
 * do not stop it. Watching a device does not stop it either: the watch pauses during the run.
 */
export interface StartCheck {
  /** Why the test cannot start, in plain sentences; empty: it can start. */
  blocked: string[];
  /** What the user should know but does not stop the test, in plain sentences. */
  warnings: string[];
}

/** Names to say a device by: its cable ends' names and its own name. */
type Names = (deviceId: string) => string;

/** "CB-2's device (XH2)", "CB-2's device", or the device's id when nothing better is known. */
function namesOf(state: DomainState | null): Names {
  return (id) => {
    const dev = state?.devices.find((d) => d.device_id === id);
    const ends = (state?.cable_ends ?? []).filter((c) => c.device_id === id).map((c) => c.name);
    const name = dev?.name ?? null;
    if (ends.length) return `${ends.join(' / ')}'s device${name ? ` (${name})` : ''}`;
    return name ?? id;
  };
}

const chs = (i: Issue) => (i.channels?.length ? ` channel${i.channels.length === 1 ? '' : 's'} ${i.channels.join(', ')}` : '');

/** One issue of the server's check (or of the site's warnings) in a plain sentence. */
export function issueSentence(i: Issue, names: Names): string {
  const dev = i.device_id ? names(i.device_id) : 'A device';
  switch (i.kind) {
    case 'no_heads':
      return 'No head device on this site yet: the test cannot start.';
    case 'no_tails':
      return 'You have no tail device here: install one first.';
    case 'device_offline':
      return `${dev} is offline: the test cannot start. Check its power and Wi-Fi.`;
    case 'low_battery':
      return `${dev}: battery low. Charge it.`;
    case 'no_current':
      return `${dev}: no current on${chs(i)}. Check the clamp is on the cable and the cable carries load.`;
    case 'current_unbound':
      return `${dev}: current on${chs(i)}, which is not assigned. Assign it or take the clamp off.`;
    default:
      return `${dev}: ${i.kind.replace(/_/g, ' ')}${chs(i)}.`;
  }
}

/** The check from the site's state (GET /domains/{id} and its events). */
export function startCheck(state: DomainState | null, user: string): StartCheck {
  if (!state) return { blocked: [], warnings: [] };
  const names = namesOf(state);
  const used = state.devices.filter((d) => d.side === 'head' || d.user?.id === user);
  const blocked: Issue[] = [];
  if (!used.some((d) => d.side === 'head')) blocked.push({ kind: 'no_heads' });
  // No tail of this user: the page already says to install one.
  for (const d of used) if (!d.online) blocked.push({ kind: 'device_offline', device_id: d.device_id });
  return {
    blocked: blocked.map((i) => issueSentence(i, names)),
    // The site's warnings for a user are already only about the devices of their run.
    warnings: state.warnings.map((i) => issueSentence(i, names)),
  };
}

/** A refused start (409 not_ready) in the same sentences, its reasons first, then its warnings. */
export function notReadySentences(readiness: { blocking: Issue[]; warnings: Issue[] }, state: DomainState | null): string[] {
  const names = namesOf(state);
  return [...readiness.blocking, ...readiness.warnings].map((i) => issueSentence(i, names));
}
