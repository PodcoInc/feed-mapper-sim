import { phasesIs } from './explain';

/**
 * What the app says for a refused call: one plain sentence with what to do next, by the server's
 * error code (app-api.html). The code and the server's own message stay for Details.
 */
const BY_CODE: Record<string, string> = {
  concurrent_update: 'Someone changed this at the same time: look at it again and try once more.',
  not_run_owner: 'Only the person who ran this test can settle it.',
  not_device_owner: 'This device is someone else’s tail: only they can change it.',
  device_in_other_domain: 'This device is on another site: take it off there first.',
  run_not_done: 'The run has not finished yet: wait for it to end.',
  result_gone: 'This result changed meanwhile: look at it again, then try again.',
  conflicts_changed: 'The results in the way changed meanwhile: look at them again, then try again.',
  confirmed_elsewhere: 'This was settled meanwhile from another run: look at it again.',
  result_cleared: 'Cleared — measure again to confirm.',
  config_changed: 'Settings changed since this run: measure again.',
  not_confirmable: 'This tail cannot be confirmed from this run any more: run mapping again.',
  not_suggested: 'This run did not find a head for this tail: choose one, or run mapping again.',
  not_replaceable: 'This run has no answer for this tail that can be kept: run mapping again.',
  decide_not_allowed: 'This tail is not one to choose a head for here.',
  nothing_to_replace: 'Nothing is in the way any more: confirm it instead.',
  same_as_confirmed: 'This is already what stands: nothing to change.',
  pair_not_in_run: 'That head is not one this run can match: choose one of the run’s heads.',
  matched_end_gone: 'That head is not on this site any more: run mapping again.',
  matched_end_unknown: 'That head is not on this site: choose one of the run’s heads.',
  note_required: 'Write why first (a short note).',
  note_invalid: 'The note is too long: keep it short.',
  channel_pairs_required: 'Set which channel goes where for every phase first.',
  channel_pairs_invalid: 'Each channel can go to one channel only: check the phases.',
  same_side: 'A head and a tail must be on different sides of the cable.',
  replaces_empty: 'Say which result this replaces.',
  admin_cannot_settle: 'Only the person who ran this test can settle it.',
  run_active: 'Your run is still going: wait for it to end.',
  // Cable-end phases: a CT on every phase of the one cable end a device clamps.
  cable_end_phases_mismatch: 'Not saved: every phase needs a CT. Clamp a CT on each phase, then save again.',
  cable_end_phases_required: 'The site has no phase count for this cable end: choose how many phases it has, then save.',
  cable_end_phases_invalid: 'The site has no phase count for this cable end: choose how many phases it has, then save.',
  one_cable_end_per_device: 'One device clamps one cable: use another device for the other cable end.',
};

/** Not found, by what was not found (the server's message names it). */
function notFound(message: string): string {
  if (/run/i.test(message)) return 'This run is not on this site: go back to the runs list.';
  if (/device/i.test(message)) return 'This device is not known here: check its label or QR code.';
  if (/cable end/i.test(message)) return 'This cable end is not on this site any more: go back to the map.';
  if (/domain/i.test(message)) return 'This site has no devices yet: install the first one.';
  return 'Not found here any more: go back and open it again.';
}

/** A refused request's first problem we have words for (422 validation_failed lists them); null when none. */
export function problemSentence(problems: { code: string; [k: string]: unknown }[] | undefined): string | null {
  for (const p of problems ?? []) {
    if (p.code === 'cable_end_phases_mismatch' && typeof p.cable_end === 'string' && typeof p.channels === 'number') {
      // As the server says it: "B has 2 wires but 3 CTs: take the extra CT off."
      const n = typeof p.phases === 'number' ? p.phases : null;
      const cts = `${p.channels} CT${p.channels === 1 ? '' : 's'}`;
      const line = n === 2 ? `${p.cable_end} has 2 wires but ${cts}` : `${p.cable_end} ${phasesIs(n) ?? 'has another number of phases'} but has ${cts}`;
      if (n === null || p.channels < n) return `${line}: clamp a CT on each wire.`;
      const extra = p.channels - n;
      return `${line}: take ${extra === 1 ? 'the extra CT' : `the ${extra} extra CTs`} off.`;
    }
    if (BY_CODE[p.code]) return BY_CODE[p.code];
  }
  return null;
}

/** The sentence for a refused call (status, code and the server's message). */
export function errorSentence(status: number, code: string, message: string): string {
  if (status === 401) return 'Signed out: get a new token to go on.';
  if (status === 0) return 'Cannot reach the server: check the connection and try again.';
  if (status >= 500) return 'The server had a problem: try again in a moment.';
  if (status === 404 || code === 'not_found') return notFound(message);
  if (BY_CODE[code]) return BY_CODE[code];
  if (status === 422) return 'Something entered is not right: check it and try again.';
  // A link with an id that is not one (cut short, mistyped).
  if (status === 400) return 'This link is not right: go back and open it again from the list.';
  return 'This could not be done: try again, and if it keeps happening, report it.';
}
