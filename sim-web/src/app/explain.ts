/**
 * Why a run failed, or why a run could not tell a tail's head, in plain words: what happened and
 * what to do next. The codes stay for the details. Kept the same as the portal's explain.ts
 * (feed-mapper-portal src/utils/explain.ts).
 */
export interface Explained {
  title: string;
  why?: string;
  next: string;
}

type Detail = Record<string, unknown> | null | undefined;

const list = (names: string[]) =>
  names.length <= 1 ? (names[0] ?? 'A device') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const RUN_AGAIN = 'then run mapping again from the site.';
const CHECK_DEVICE = `Check its power and Wi-Fi, ${RUN_AGAIN}`;

/**
 * A failed run: `name` turns a device id into the words people know it by ("the device on DB-1");
 * `started`, when known, whether a device had started recording (device_failed: at the start or while recording).
 */
export function explainFailure(
  reason: string | null | undefined,
  detail: Detail,
  name: (id: string) => string = (x) => x,
  started?: (id: string) => boolean | null,
): Explained {
  const x = failure(reason, detail, name, started);
  return { ...x, title: x.title.charAt(0).toUpperCase() + x.title.slice(1) };
}

function failure(reason: string | null | undefined, detail: Detail, name: (id: string) => string, started?: (id: string) => boolean | null): Explained {
  const d = detail ?? {};
  const one = typeof d.device === 'string' ? [d.device] : [];
  const devs = (k: string) => [...strings(d[k]), ...one].map(name);
  switch (reason) {
    case 'device_offline':
      return { title: `${list(devs('devices'))} did not answer`, why: 'It is off or out of Wi-Fi range.', next: CHECK_DEVICE };
    case 'missing_start':
      return d.offline
        ? { title: `${list(devs('missing'))} was offline when the run began`, next: CHECK_DEVICE }
        : {
            title: `${list(devs('missing'))} did not start recording`,
            why: 'Without its recording the others cannot be compared.',
            next: CHECK_DEVICE,
          };
    case 'device_failed': {
      const failed = (d.failed ?? {}) as Record<string, string>;
      const ids = Object.keys(failed);
      const who = list(ids.map(name));
      // no_config: told at the start (capture_start), when the device no longer holds the run (it restarted).
      if (ids.length && ids.every((id) => failed[id] === 'no_config'))
        return {
          title: `${who} could not start recording: it no longer had this run's settings`,
          why: 'It most likely restarted after the run was set up.',
          next: CHECK_DEVICE,
        };
      // When, if known: before recording started, or while recording.
      const when = ids.map((id) => started?.(id) ?? null);
      const stage = when.length && when.every((x) => x === false) ? ' before recording started' : when.length && when.every((x) => x === true) ? ' while recording' : '';
      return {
        title: `${who} stopped with an error${stage}`,
        next: `Restart the device, ${RUN_AGAIN} If it happens again, report the run.`,
      };
    }
    case 'prepare_failed': {
      const who = list(devs('devices'));
      switch (d.code) {
        case 'ct_config_refused':
          return { title: `${who} refused its CT settings`, next: `Check the CT model on the install page, ${RUN_AGAIN}` };
        case 'ct_config_not_applied':
          return { title: `${who} did not take its CT settings in time`, next: CHECK_DEVICE };
        case 'busy':
          return { title: `${who} was busy`, next: `Wait a minute, ${RUN_AGAIN}` };
        case 'low_battery':
          return { title: `${who} has a low battery`, next: `Charge it or plug it in, ${RUN_AGAIN}` };
        case 'adc_error':
          return { title: `${who} cannot measure current`, next: `Restart it, ${RUN_AGAIN} If it keeps happening, replace the device.` };
        default:
          return { title: `${who} could not get ready`, next: CHECK_DEVICE };
      }
    }
    case 'start_spread':
      return {
        title: 'The devices did not start together',
        why: 'They started too far apart, most likely because of a slow network.',
        next: 'Run mapping again. If it keeps happening, check the Wi-Fi signal at the devices.',
      };
    case 'upload_timeout':
      return { title: `The recording of ${list(devs('missing'))} did not arrive`, why: 'The upload took too long.', next: CHECK_DEVICE };
    case 'not_ready': {
      // Its turn came and a device it needs was offline (or the site had no head any more).
      const blocking = ((d.readiness as { blocking?: { kind: string; device_id?: string }[] } | undefined)?.blocking ?? []) as { kind: string; device_id?: string }[];
      const off = blocking.filter((b) => b.kind === 'device_offline' && b.device_id).map((b) => name(b.device_id!));
      if (blocking.some((b) => b.kind === 'no_heads')) return { title: 'The site had no head device when the run’s turn came', next: `Install a head, ${RUN_AGAIN}` };
      return { title: `${off.length ? list(off) : 'A device'} was offline when the run’s turn came`, why: 'The run waited in the queue; by its turn a device it needs had gone.', next: CHECK_DEVICE };
    }
    case 'queue_timeout':
      return { title: 'The run waited too long in the queue', why: 'Other runs on this site kept the devices busy.', next: 'Run mapping again when the site is free.' };
    case 'server_restart':
      return { title: 'The server restarted during the run', next: 'Run mapping again.' };
    case 'internal':
      return { title: 'Something went wrong on the server', next: 'Run mapping again. If it keeps happening, report the run.' };
    default:
      return { title: 'The run failed', next: 'Run mapping again. If it keeps happening, report the run.' };
  }
}

/** A failure's short name with no device in it, for lists and charts that group runs by why they failed. */
export function failureName(reason: string | null | undefined): string {
  switch (reason) {
    case 'device_offline':
      return 'A device did not answer';
    case 'missing_start':
      return 'A device did not start recording';
    case 'device_failed':
      return 'A device stopped with an error';
    case 'prepare_failed':
      return 'A device could not get ready';
    case 'start_spread':
      return 'The devices did not start together';
    case 'upload_timeout':
      return 'A recording did not arrive';
    case 'not_ready':
      return 'A device was offline at its turn';
    case 'queue_timeout':
      return 'Waited too long in the queue';
    case 'server_restart':
      return 'The server restarted';
    case 'internal':
      return 'Something went wrong on the server';
    default:
      return reason ? 'Failed' : 'Failed, no reason given';
  }
}

/** A device's problem in a run's progress (`devices[].problem`), in a few words for its row. */
export function runProblem(code: string | null | undefined): string {
  switch (code) {
    case 'prepare_timeout':
      return 'no answer while getting ready';
    case 'prepare_failed':
      return 'could not get ready';
    case 'start_timeout':
      return 'did not start in time';
    case 'start_failed':
      return 'could not start recording';
    case 'upload_retry':
      return 'sending its recording again';
    default:
      return 'failed';
  }
}

/** No usable reading of an end, in the same words on every page. `minAmps`: the run's thresholds.min_amps. */
export function readingReason(reason: string | null | undefined, minAmps?: number | null): { short: string; title: string; why: string; next: string } | null {
  switch (reason) {
    case 'no_current':
      return {
        short: 'No current on any phase',
        title: 'No current: measure again with the load on',
        why: 'The CTs read almost nothing: the load was off, or a CT is not clamped.',
        next: `Measure again while the load is on${typeof minAmps === 'number' ? ` (under ${minAmps} A here)` : ''}. Check each CT is clamped on the cable.`,
      };
    case 'clipped':
      return {
        short: "Current above the CT's range",
        title: 'Current too high for the CT',
        why: 'The current is more than the CT model can read, so its wave is cut off.',
        next: 'Check the CT model, then measure again.',
      };
    case 'capture_missing':
      return {
        short: 'Its recording did not arrive',
        title: 'Not tested: recording missing',
        why: "The device sent its upload without this end's channels, so the run had nothing to compare.",
        next: 'Measure again.',
      };
    default:
      return null;
  }
}

/** A cable's own wire (not the building's phase): "L" on a 1-phase cable, else L1, L2, L3. */
export function wireName(wire: number, phases: number | null | undefined): string {
  return (phases ?? 1) > 1 ? `L${wire}` : 'L';
}

/** A stored result's [head L, tail L] pairs (phase_pairs); null when not given, never worked out by channel order. */
export function wirePairs(row: { phase_pairs?: number[][] | null }): [number, number][] | null {
  return row.phase_pairs?.length ? row.phase_pairs.map((p) => [p[0], p[1]] as [number, number]) : null;
}

/** A run's own wire pairs from the phases it recorded, sorted by the head's; null when one has no phase. */
export function runWirePairs(map: { head: { phase?: number | null }; tail: { phase?: number | null } }[] | null | undefined): [number, number][] | null {
  if (!map?.length || map.some((p) => !p.head.phase || !p.tail.phase)) return null;
  return map.map((p) => [p.head.phase!, p.tail.phase!] as [number, number]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

/** Wire pairs as a key: order does not matter. */
const wireKey = (p: number[][]) => JSON.stringify(p.map((x) => `${x[0]}:${x[1]}`).sort());

export function sameWirePairs(a: number[][], b: number[][]): boolean {
  return wireKey(a) === wireKey(b);
}

/**
 * Whether a run's pairing is the same as a stored result's, as the server judges it: by the wires (L),
 * so a device swap is still the same; by channel only when neither side has phases.
 */
export function sameRunWires(
  map: { head: { channel: number; phase?: number | null }; tail: { channel: number; phase?: number | null } }[] | null | undefined,
  row: { channel_pairs?: number[][] | null; phase_pairs?: number[][] | null },
): boolean {
  const run = runWirePairs(map);
  const kept = wirePairs(row);
  if (run && kept) return sameWirePairs(run, kept);
  const runHasPhase = (map ?? []).some((p) => p.head.phase || p.tail.phase);
  if (runHasPhase || kept) return false;
  return wireKey((map ?? []).map((p) => [p.head.channel, p.tail.channel])) === wireKey(row.channel_pairs ?? []);
}

/** Whether two runs paired a tail the same way, by the same rule as sameRunWires. */
export function sameRunMaps(
  a: { head: { channel: number; phase?: number | null }; tail: { channel: number; phase?: number | null } }[] | null | undefined,
  b: { head: { channel: number; phase?: number | null }; tail: { channel: number; phase?: number | null } }[] | null | undefined,
): boolean {
  const wa = runWirePairs(a);
  const wb = runWirePairs(b);
  if (wa && wb) return sameWirePairs(wa, wb);
  const anyPhase = (m: typeof a) => (m ?? []).some((p) => p.head.phase || p.tail.phase);
  if (anyPhase(a) || anyPhase(b)) return false;
  const chans = (m: typeof a) => (m ?? []).map((p) => [p.head.channel, p.tail.channel]);
  return wireKey(chans(a)) === wireKey(chans(b));
}

/** Each end's wire by channel as a run recorded it (endId → channel → L); null when it recorded no phase. */
export function runWires(
  pairs: { head: { id: string }; tail: { id: string }; channel_map: { head: { channel: number; phase?: number | null }; tail: { channel: number; phase?: number | null } }[] }[],
): Map<string, Map<number, number>> | null {
  const out = new Map<string, Map<number, number>>();
  let any = false;
  const put = (end: string, ch: number, phase: number | null | undefined) => {
    if (!phase) return;
    any = true;
    if (!out.has(end)) out.set(end, new Map());
    out.get(end)!.set(ch, phase);
  };
  for (const p of pairs)
    for (const c of p.channel_map) {
      put(p.head.id, c.head.channel, c.head.phase);
      put(p.tail.id, c.tail.channel, c.tail.phase);
    }
  return any ? out : null;
}

/**
 * A result cleared because the partner system removed its cable end: the rest of the note; null for any
 * other clear. Told only by the server's note ("cable end removed[: <note>]"); its "by" is the partner
 * key's client name (or X-Operator), not a person in Feed Portal.
 */
export function partnerRemoval(note: string | null | undefined): { note: string | null } | null {
  const m = note ? /^cable end removed(?::\s*([\s\S]*))?$/.exec(note) : null;
  return m ? { note: m[1]?.trim() || null } : null;
}

export const PARTNER_REMOVED = 'Cable end removed in the partner system';

/** Why Confirm, Decide or Replace from a tail's latest run is refused now (a row's confirm_blocked, or the 409 code). */
export type ConfirmBlocked = 'result_cleared' | 'config_changed';

export const CONFIG_CHANGED_LINE = 'Settings changed since this run: measure again';

/** A row's status as its run said it, for a cleared result back to that run's answer; null when no run recorded it. */
export function runWordOf(status: string, reason?: string | null): string | null {
  switch (status) {
    case 'suggested':
    case 'conflict':
    case 'matched':
      return 'Matched';
    case 'no_match':
      return 'No head';
    case 'inconclusive':
      return reason === 'channel_ambiguous' ? 'Phases unclear' : 'Cannot tell';
    default:
      return null;
  }
}

/** A cleared result, its end back to the run's answer: "Matched · cleared — measure again to confirm". */
export function clearedLine(word: string | null): string {
  return `${word ? `${word} · cleared` : 'Cleared'} — measure again to confirm`;
}

/** The sentence for a blocked Confirm / Decide / Replace (the row's confirm_blocked, or the 409 of that code). */
export function blockedLine(code: ConfirmBlocked, status?: string, reason?: string | null): string {
  return code === 'config_changed' ? CONFIG_CHANGED_LINE : clearedLine(status ? runWordOf(status, reason) : null);
}

/** Who cleared a confirmed result, as small text: "Confirmed result cleared by Amy, 12-22: “note”." */
export function clearedByText(by: { who: string; at: string; note?: string | null }): string {
  const removed = partnerRemoval(by.note);
  if (removed) return `${PARTNER_REMOVED} (${by.who}), ${by.at}${removed.note ? `: “${removed.note}”` : ''}.`;
  return `Confirmed result cleared by ${by.who}, ${by.at}${by.note ? `: “${by.note}”` : ''}.`;
}

/** A source's (the building's) phase in the simulator: A, B, C; not L, which names a cable's own wires. */
export function sourcePhase(conductor: number | null | undefined): string {
  const n = conductor || 1;
  return 'ABC'[n - 1] ?? String(n);
}

/** Channel names beside wire tags ("L1 ch2"): a grey still 4.5:1 on the cards; one class for app, portal and sim. */
export const WIRE_CH_CLASS = 'text-gray-600 dark:text-gray-300';

/** "L1→L2 · L2→L3": wire pairs in words, by the head's wire ("L→L" on a 1-phase cable). */
export function wirePairText(pairs: number[][], phases?: number | null): string {
  const n = phases ?? pairs.length;
  return [...pairs]
    .sort((x, y) => x[0] - y[0])
    .map(([h, t]) => `${wireName(h, n)}→${wireName(t, n)}`)
    .join(' · ');
}

/** How many wires a card draws: its phases, or more when a result names a higher wire; 0: not known. */
export function wireRows(phases: number | null | undefined, wires: number[]): number {
  return Math.max(phases ?? 0, 0, ...wires);
}

/** An end's number of phases: its cable's own (kept when its device leaves), else its channels. */
export function phaseCount(e: { phases?: number | null; channels?: unknown[] | null }): number {
  return e.phases ?? e.channels?.length ?? 0;
}

/** Whether any end on the other side has this end's number of phases (the cable's: a deviceless end has no channels). */
export function hasSameCount(
  me: { side: string; phases?: number | null; channels?: unknown[] | null },
  ends: { side: string; phases?: number | null; channels?: unknown[] | null }[],
): boolean {
  const k = phaseCount(me);
  return ends.some((o) => o.side !== me.side && phaseCount(o) === k);
}

/** No end on the other side with the same number of phases, so none was compared. */
export function noSameCount(other: 'head' | 'tail', phases?: number): Explained {
  const w = phasesWord(phases);
  return {
    title: `No ${other} with the same number of phases${w ? ` (this one ${phasesIs(phases)})` : ''}`,
    why: `A run compares only ends with the same number of phases, so none was compared.`,
    next: `Check that its ${other} is installed with a CT on each phase, ${RUN_AGAIN}`,
  };
}

/** A cable end's own channels with no current (some of them): "ch3 carried no current: its CT may be on nothing." */
export function deadOwnLine(chs: number[]): string {
  const many = chs.length > 1;
  return `${list(chs.map((c) => `ch${c}`))} carried no current: ${many ? 'their CTs' : 'its CT'} may be on nothing.`;
}

/**
 * A best fit too loose to be sure (`weak_fit`): `other` the side it would be on (head for a tail),
 * `name` the closest one.
 */
export function weakFitWords(other: 'head' | 'tail', name?: string | null): Explained {
  return {
    title: `Not a close fit${name ? ` to ${name}` : ''}`,
    why: `One ${other} looks alike, but not closely enough to be sure it is the same cable. It may be another phase of the same feeder.`,
    next: `Check on site which cable this is (phase marks, colours) and choose its ${other}, or switch on a load on this cable and run again.`,
  };
}

/**
 * Under a pair's waveforms: which few cycles the server showed (the overlay's `window_reason`). Only
 * when it chose them as where head and tail differ most; nothing for the middle or a requested window.
 */
export function windowWords(reason: string | null | undefined, fromMs: number): string | null {
  return reason === 'largest_rms_gap' && Number.isFinite(fromMs) ? `At ${(fromMs / 1000).toFixed(2)} s, where they differ most` : null;
}

/**
 * Whether no candidate fits closely: every one's worst wire (nrmse) above the run's close-fit limit
 * (`close_fit_nrmse`, kxk-8 on; none before, so never). An unknown nrmse counts as not shown loose.
 */
export function noneFitsClosely(nrmses: (number | null | undefined)[], closeFit: number | null | undefined): boolean {
  return closeFit != null && nrmses.length > 0 && nrmses.every((v) => v != null && v > closeFit);
}

/**
 * Cannot tell (ambiguous), but none of `names` fits closely: not two right answers, more likely its own
 * `other` was not in the run. Worded as weak_fit; `taken` adds which of them is matched elsewhere.
 */
export function noneCloseWords(other: 'head' | 'tail', names: string[], taken: string[] = []): Explained {
  const many = names.length > 1;
  return {
    title: many ? `None of ${andList(names)} fits closely` : `Not a close fit${names[0] ? ` to ${names[0]}` : ''}`,
    why: `${many ? `They look alike, but none fits` : `It looks alike, but does not fit`} closely enough to be sure it is the same cable: its ${other} may not be in this run.${taken.length ? ` ${taken.join(' ')}` : ''}`,
    next: `Check on site which ${other} its cable comes from (phase marks, colours) and choose it, or check that its ${other} was recording during the run, and run again.`,
  };
}

/** Why a run left an end without a head: `candidates` the ends it could not choose between, `head` the one it is on. */
export function explainReason(
  reason: string | null | undefined,
  o: {
    candidates?: string[];
    head?: string | null;
    other?: 'head' | 'tail';
    /** No head: none on the other side had its number of channels (`channels`), so none was compared. */
    sameCount?: boolean;
    channels?: number;
    /** The run's thresholds.min_amps: said in the next step for no current. */
    minAmps?: number | null;
  } = {},
): Explained {
  const other = o.other ?? 'head';
  const c = o.candidates ?? [];
  if (reason === 'no_candidate' && o.sameCount === false) return noSameCount(other, o.channels);
  switch (reason) {
    case 'ambiguous':
      return c.length > 1
        ? {
            title: `Same current on ${c.length} ${other}s: ${list(c)}`,
            next: `On site, see which ${other} its cable comes from, and pick it.`,
          }
        : {
            title: `Not sure enough${c[0] ? ` that it is ${c[0]}` : ''}`,
            why: `${c[0] ?? `Its best ${other}`} fits another end just as well.`,
            next: `On site, see which ${other} its cable comes from; confirm if it is ${c[0] ?? 'that one'}.`,
          };
    case 'weak_fit':
      return weakFitWords(other, c[0]);
    case 'channel_ambiguous':
      return {
        title: `On ${o.head ?? c[0] ?? `one ${other}`}, but the phases look alike`,
        why: 'The current on each phase is so alike that which phase goes where is not clear.',
        next: `Check the phase marks (L1 / L2 / L3 or colours) on both sets of CTs, then set which channel goes where.`,
      };
    case 'no_current':
    case 'clipped':
    case 'capture_missing': {
      const x = readingReason(reason, o.minAmps)!;
      return { title: x.title, why: x.why, next: x.next };
    }
    case 'no_candidate':
      return {
        title: `No ${other} has the same current`,
        next: `If it should be connected, check the ${other}'s CTs and switch a load on this line during the run; if not, confirm it is not connected.`,
      };
    default:
      return { title: 'Cannot tell', next: `Check the CTs on site, ${RUN_AGAIN}` };
  }
}

/**
 * No head, but a head with the tail's shape on every phase failed only on size (past `rms_ratio_max`).
 * Up to `soft_above` times apart the words point at the CT model; above it, maybe a different cable.
 */
export interface SizeChannel {
  head_ch: number;
  tail_ch: number;
  head_a: number;
  tail_a: number;
  /** Head ÷ tail current. */
  ratio: number;
}
export interface SizeHead {
  name: string;
  score?: number | null;
  /** The channels that failed on size only. */
  channels: SizeChannel[];
}
export interface SizeMismatch {
  /** Best first, as the run lists them: one, or two too close to tell apart. */
  heads: SizeHead[];
  /** Other heads off only on size, not named ("+N more"). */
  more: number;
  /** The run's rms_ratio_max. */
  ratioMax: number;
  /** The run's soft_above (size_soft_above): further apart than this, the soft words. */
  softAbove: number;
}
export interface SizeWords {
  soft: boolean;
  /** How many times apart, as said (2.0, 13). */
  times: string;
  /** After a status, e.g. "HS-02 same shape, 2.0× the current". */
  short: string;
  /** "HS-02 has the same shape, but 2.0× the current" (no tail name). */
  headline: string;
  /** "TS-02: " + headline. */
  title: string;
  /** The currents, e.g. "HS-02 26.0 A, TS-02 13.0 A; at most 1.5× counts as one cable". */
  amps: string;
  why: string;
  next: string;
}

/** Times apart as said: one decimal under 10, whole above (2.0×, 13×). */
export function timesApart(ratio: number): string {
  const x = ratio >= 1 ? ratio : 1 / ratio;
  return x < 10 ? x.toFixed(1) : String(Math.round(x));
}
const amp = (a: number) => `${a < 10 ? a.toFixed(2) : a.toFixed(1)} A`;
const apart = (r: number) => (r >= 1 ? r : 1 / r);

/** `score`: the engine's r after "rises and falls just like" (the portal's); the app shows no engine numbers. */
export function sizeWords(tail: string, phases: number, m: SizeMismatch, { score = true }: { score?: boolean } = {}): SizeWords | null {
  const heads = m.heads.filter((h) => h.channels.length);
  if (!heads.length) return null;
  const first = heads[0];
  const worst = Math.max(...heads.flatMap((h) => h.channels.map((c) => apart(c.ratio))));
  const soft = worst > m.softAbove;
  const times = timesApart(worst);
  const shown = heads.slice(0, 2).map((h) => h.name);
  const extra = (m.more || 0) + Math.max(0, heads.length - 2);
  const more = extra > 0 ? ` (+${extra} more)` : '';
  const orNames = `${shown.join(' or ')}${more}`;
  const andNames = `${shown.join(' and ')}${more}`;
  const many = shown.length > 1;
  // On a tail of more than one phase, the phases that failed (all of them: not named).
  const chs = phases > 1 && first.channels.length < phases ? first.channels.map((c) => `ch${c.tail_ch}`) : [];
  const chText = chs.length ? `${list(chs)} ` : '';
  const c = first.channels.reduce((a, b) => (apart(b.ratio) > apart(a.ratio) ? b : a));
  const r = score && typeof first.score === 'number' ? ` (r ${first.score.toFixed(3)})` : '';
  // The limit in numbers only in `amps` (the portal's, muted): `why` is the app's too, and the app shows no thresholds.
  const max = `${m.ratioMax}×`;
  const short = `${orNames} ${soft ? 'similar' : 'same'} shape, ${chText}${times}× the current${soft ? ': check the CT' : ''}`;
  let headline: string;
  if (soft) headline = `${andNames} ${many ? 'have' : 'has'} a similar shape, but ${chText}${times}× the current`;
  else if (phases > 1)
    headline = `${andNames} ${many ? 'fit' : 'fits'} on every phase, but ${chs.length ? `${list(chs)} ${chs.length > 1 ? 'read' : 'reads'} ` : ''}${times}× the current`;
  else headline = `${andNames} ${many ? 'have' : 'has'} the same shape, but ${times}× the current`;
  const who = many ? 'they read' : `${first.name} reads`;
  const on = chs.length ? ` on ch${c.tail_ch}` : '';
  const why = soft
    ? `This may be a different cable, or a CT setting may be wrong. The shapes match${r}, but the currents are far apart (${amp(c.head_a)} against ${amp(c.tail_a)}); one cable carries about the same current at both ends.`
    : `${phases > 1 ? `Each phase has the same shape as ${many ? 'theirs' : `${first.name}'s`}` : `${many ? `${list(shown)}'s current rises and falls` : `${first.name}'s current rises and falls`} just like ${tail}'s${r}`}, but${on} ${who} ${amp(c.head_a)} and ${tail} ${amp(c.tail_a)}. A head and its tail carry the same current, so the run allows only a small size difference between the two ends.`;
  const next = soft
    ? `Check the CT first: the model set for ${tail} and how it is clamped. Then measure again.`
    : chs.length
      ? `Check the CT on ${tail} ${list(chs)} (its model and how it is clamped), then measure again.`
      : `Check the CT model set for ${tail} and how its CT is clamped, then measure again. If ${tail} looks right, check ${many ? 'their' : `${first.name}'s`} CT too.`;
  const amps = soft
    ? `${amp(c.head_a)} vs ${amp(c.tail_a)}`
    : `${many ? 'heads' : first.name} ${amp(c.head_a)}, ${tail} ${amp(c.tail_a)}; at most ${max} counts as one cable`;
  return { soft, times, short, headline, title: `${tail}: ${headline}`, amps, why, next };
}

/** A compared pair that failed on size only, as its row in a run's pairs reads. */
export function sizePairLine(ratio: number, ratioMax: number, softAbove: number): { tag: string; soft: boolean; text: string; tail: string } {
  const soft = apart(ratio) > softAbove;
  return {
    tag: 'Closest · size only',
    soft,
    text: `${soft ? 'Similar' : 'Same'} shape, current ${timesApart(ratio)}× apart`,
    tail: `(h/t ${ratio.toFixed(2)}, max ${ratioMax})${soft ? '' : ': CT model or clamp?'}`,
  };
}

/** A no head's size mismatch from the run end's `reason_detail.size_mismatch` or a /results row's; null: none. */
export function sizeMismatchOf(v: unknown): SizeMismatch | null {
  const d = v as { heads?: unknown; more?: unknown; ratio_max?: unknown; soft_above?: unknown } | null | undefined;
  if (!d || typeof d !== 'object' || !Array.isArray(d.heads)) return null;
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const heads: SizeHead[] = [];
  for (const h of d.heads as Record<string, unknown>[]) {
    const end = h?.cable_end as { name?: unknown } | undefined;
    const name = typeof end?.name === 'string' ? end.name : null;
    const channels = (Array.isArray(h?.channels) ? (h.channels as Record<string, unknown>[]) : [])
      .map((c) => ({ head_ch: num(c.head_ch), tail_ch: num(c.tail_ch), head_a: num(c.head_a), tail_a: num(c.tail_a), ratio: num(c.ratio) }))
      .filter((c): c is SizeChannel => Object.values(c).every((x) => x !== null) && (c.ratio as number) > 0);
    if (name && channels.length) heads.push({ name, score: num(h.score), channels });
  }
  if (!heads.length) return null;
  return { heads, more: Math.max(0, Math.round(num(d.more) ?? 0)), ratioMax: num(d.ratio_max) ?? 1.5, softAbove: num(d.soft_above) ?? 4 };
}

/** Every cable end has 1, 2 (two wires: split-phase, or two phases of a three-phase line) or 3 phases, a CT on each; unknown shows nothing. */
export type Phases = 1 | 2 | 3;

export const isPhases = (n: unknown): n is Phases => n === 1 || n === 2 || n === 3;

export function phasesWord(n: number | null | undefined): string | null {
  return n === 1 ? '1-phase' : n === 2 ? '2-wire' : n === 3 ? '3-phase' : null;
}
/** A cable end's phases after its name: "is 1-phase", "has 2 wires", "is 3-phase" (null: not known). */
export function phasesIs(phases: number | null | undefined): string | null {
  const w = phasesWord(phases);
  return w ? (phases === 2 ? 'has 2 wires' : `is ${w.toLowerCase()}`) : null;
}

export function phaseSlots(n: Phases): string[] {
  // A 1-phase cable's one wire is "L" (wireName), not L1.
  return n === 1 ? ['L'] : ['L1', 'L2', 'L3'].slice(0, n);
}

/** How far the CTs are: "T-19 is 3-phase: you clamped 1 of 3. Clamp a CT on L2 and L3."; null when done. */
export function clampedWords(name: string, phases: Phases, clamped: number): string | null {
  if (clamped >= phases) return null;
  const left = phaseSlots(phases).slice(clamped);
  return `${name} ${phasesIs(phases)}: you clamped ${clamped} of ${phases}. Clamp a CT on ${list(left)}.`;
}

/** The one cable end a device clamps, as the install edits it: its device ports (channels) with a CT, in order L1…. */
export interface InstallDraft {
  name: string;
  /** The partner's record (the sim terminal) first, else the server's; null: not known (the user picks). */
  phases: Phases | null;
  ports: number[];
  /** The CT model, the same for every port. */
  ct: string;
}

export interface DraftView {
  canSave: boolean;
  /** Why not, in words; null when it can be saved. */
  words: string | null;
  /** Its slots: L1… each with its port, or null (needs a CT). */
  slots: { label: string; port: number | null }[];
}

/** Whether an install can be saved: a CT model, and a CT on each of the end's phases (no more, no less). */
export function draftView(d: InstallDraft): DraftView {
  const slots = d.phases ? phaseSlots(d.phases).map((label, i) => ({ label, port: d.ports[i] ?? null })) : [];
  const no = (words: string): DraftView => ({ canSave: false, words, slots });
  if (!d.phases) return no(`Choose how many phases ${d.name} has.`);
  if (!d.ct) return no('Choose the CT model first.');
  const left = clampedWords(d.name, d.phases, d.ports.length);
  if (left) return no(left);
  if (d.ports.length > d.phases) return no(`${d.name} ${phasesIs(d.phases)}: take the extra CT off.`);
  return { canSave: true, words: null, slots };
}

/** A port tapped: off if it was on; on while a phase is left without a CT. */
export function tapPort(d: InstallDraft, port: number): InstallDraft {
  if (d.ports.includes(port)) return { ...d, ports: d.ports.filter((p) => p !== port) };
  if (d.phases && d.ports.length >= d.phases) return d;
  return { ...d, ports: [...d.ports, port] };
}

export function sameDraft(a: InstallDraft, b: InstallDraft): boolean {
  const key = (d: InstallDraft) => JSON.stringify([d.phases, [...d.ports].sort(), d.ct]);
  return key(a) === key(b);
}

/** A cable end whose device was taken off; its result stays (the map records the cable). `at`: when, or null. */
export function noDeviceWords(name: string, at: string | null): { short: string; why: string; next: string } {
  return {
    short: 'no device now · result kept',
    why: `No device on it now: its device was taken off${at ? ` (${at})` : ''}. The result stays: it is the cable's, not the device's.`,
    next: `Nothing to do. To check it again, install a device on ${name} with + Install on the site page, then measure.`,
  };
}

/** The no-device line under a sheet with its own Next: only how to measure again, no "Nothing to do". */
export function noDeviceMeasure(name: string, first = false): string {
  return `To measure it${first ? '' : ' again'}, install a device on ${name} with + Install on the site page.`;
}

/** A sheet's grey line for a cable end with no device; `untested`: no result to keep. */
export function noDeviceLine(name: string, at: string | null, untested = false): string {
  return `No device on ${name} now${at ? ` (taken off ${at})` : ''}${untested ? '.' : '; the result stays with the cable.'}`;
}

/** Next for a cable end with no device and no result: put one on (one way in), then a run can find its other end. */
export function noDeviceNext(name: string, side: 'head' | 'tail'): string {
  return `Put a device on ${name} with + Install on the site page; a run can then find its ${side === 'head' ? 'tail' : 'head'}.`;
}

/** One tail found on a head (a result or a suggestion on it), as the head's sheet and panel list it. */
export interface HeadTail {
  name: string;
  /** Confirmed or decided: nothing left to do for it. */
  settled: boolean;
  /** Whose tail it is (who settles it), as the page says them; null: not known. */
  owner: string | null;
  mine: boolean;
}

/**
 * A head's sheet: the headline, Next only for the reader's own unsettled tails (null: no Next box), and
 * a lead when more than one tail is on it. A head is never settled on its own, so its sheet has no buttons.
 */
export function headWords(head: string, tails: HeadTail[]): { title: string; next: string | null; lead: string | null } {
  const n = tails.length;
  // "Now": also when a run found one that was cleared or removed since.
  if (!n) return { title: `No tail on ${head} now`, next: null, lead: null };
  const mine = tails.filter((t) => !t.settled && t.mine).map((t) => t.name);
  return {
    title: `${head} has ${n} tail${n > 1 ? 's' : ''}`,
    next: mine.length ? `Open ${list(mine)} below and settle ${mine.length > 1 ? 'them' : 'it'}.` : null,
    lead: n > 1 ? `Only one of them can be on ${head}.` : null,
  };
}

/** A head's status chip from its tails' statuses (app and portal alike): conflict first, then to confirm; null: no tail. */
export function headStatusOfTails(statuses: string[]): 'conflict' | 'to_confirm' | 'matched' | null {
  if (!statuses.length) return null;
  return statuses.includes('conflict') ? 'conflict' : statuses.includes('suggested') ? 'to_confirm' : 'matched';
}

/**
 * A settled result's line in the site views: who chose it, how they know, when ("Chong chose CB-2 ·
 * “Phase marks” · 12-11 13:11"). A confirmed one has its own footer, so a line only when it replaced another.
 */
export function settledLine(o: { how: 'confirmed' | 'decided'; who: string; head: string | null; note?: string | null; at: string; replaced?: string[] }): string | null {
  const rep = o.replaced?.length ? ` · replaced ${list(o.replaced.map((t) => `${t}'s`))} result${o.replaced.length > 1 ? 's' : ''}` : '';
  if (o.how === 'confirmed' && !rep) return null;
  const what = o.how === 'decided' ? (o.head ? `${o.who} chose ${o.head}` : `${o.who} decided not connected`) : `${o.who} confirmed ${o.head ?? 'not connected'}`;
  return `${what}${o.note ? ` · “${o.note}”` : ''}${rep} · ${o.at}`;
}

/** A result another one replaced: whose result on which tail took its place, and when ("Replaced by Chong's result on T-15B · 12-11 13:40"). */
export function replacedByLine(o: { who: string; tail: string; at: string }): string {
  return `Replaced by ${o.who}'s result on ${o.tail} · ${o.at}`;
}

/** A sheet's one grey hint for a cable end's device: it is changed only from the site page's + Install (one way in). */
export const DEVICE_HINT = 'To change its device, use + Install on the site page.';

/** A run whose answer is what already stands: nothing to settle. `found`: its head (null: none); `by`/`at`: who settled it, when. */
export function agreesWords(a: { found: string | null; by: string; at: string; how?: 'confirmed' | 'decided' }): {
  detail: string;
  line: string;
  next: string;
  fold: string;
} {
  const stands = a.found ?? 'Not connected';
  const verb = a.how === 'decided' ? 'decided' : 'confirmed';
  return {
    detail: 'this run agrees',
    line: `${a.found ? `This run found ${a.found} on the same wires` : 'This run found no head'}, the same as what stands: ${stands}, ${verb} by ${a.by} ${a.at}.`,
    next: 'Nothing to do.',
    fold: a.found ? 'Why it fits' : 'Why no head was found',
  };
}

/** The button that settles a run's answer over what stands, e.g. "✓ Confirm H-07 · replaces H-12"; null head: not connected. */
export function replaceLabel(head: string | null, replaced: (string | null)[]): string {
  const set = head ? `Confirm ${head}` : 'Not connected';
  if (!replaced.length) return `✓ ${set}`;
  const what = replaced.length === 1 ? (replaced[0] ?? 'Not connected') : `${replaced.length} results`;
  return `✓ ${set} · replaces ${what}`;
}

/** The short words for an end with no device now: "result kept" only when it has a result to keep. */
export function noDeviceShort(hasResult: boolean): string {
  return hasResult ? 'no device now · result kept' : 'no device now';
}

/** A device cell for an end with no device now: "— (taken off 12-08 14:27)". */
export function takenOffText(at: string | null): string {
  return at ? `— (taken off ${at})` : '— (taken off)';
}

/** One channel pair in words: "L1 ch1 → L1 ch2" when the server gives its phase pair (multi-phase), else "ch1 → ch2". */
export function pairLabel(pair: number[], phasePair: number[] | null | undefined, phases: number | null | undefined): string {
  const [h, t] = pair;
  if (!phasePair || phasePair.length < 2 || !phases || phases < 2) return `ch${h} → ch${t}`;
  return `L${phasePair[0]} ch${h} → L${phasePair[1]} ch${t}`;
}

/** The phase pair at the same place as a channel pair (phase_pairs follows channel_pairs' order). */
export function phasePairAt(channelPairs: number[][] | null | undefined, phasePairs: number[][] | null | undefined, pair: number[]): number[] | null {
  const i = (channelPairs ?? []).findIndex((p) => p[0] === pair[0] && p[1] === pair[1]);
  return i >= 0 ? (phasePairs?.[i] ?? null) : null;
}

/** A channel's phase on a card of a 2- or 3-phase end ("L1"), from the server's channels[].phase; null otherwise. */
export function phaseTag(phase: number | null | undefined, phases: number | null | undefined): string | null {
  return phase && phases && phases > 1 ? `L${phase}` : null;
}

/** The no-device icon's words (a card whose end has no device now): its hover text, and its legend line. */
export function noDeviceTip(hasResult: boolean): string {
  return hasResult ? 'No device now · result kept' : 'No device now';
}
export const NO_DEVICE_LEGEND = 'No device on this cable end now: its result is kept; + Install puts a device back.';

/** Phases unclear, why (app and portal): by cause, or for several candidates (`others` of `kind`). */
export function phasesUnclearWhy(cause: 'lag' | 'alike' | null | undefined, others: number, kind: 'heads' | 'tails' = 'heads'): string {
  if (others === 2) return `Both ${kind} fit on every phase, but on neither is it sure which phase goes with which, and the run ranks the two too close to choose.`;
  if (others > 2) return `The ${kind} fit on every phase, but on none is it sure which phase goes with which, and the run ranks them too close to choose.`;
  if (cause === 'alike') return 'The phases carry almost the same current, so another phase order fits almost as well.';
  if (cause === 'lag') return 'Each phase fits on its own, but they need different time shifts to fit; the phases of one cable line up together, so which phase goes with which is not sure.';
  return 'Each phase fits, but the run could not tell which phase goes with which: the phases carry currents too alike, or they did not line up at the same time.';
}

/** A candidate head's plain line for an unsettled tail (the portal's Why drawer), from the run's own figures. */
export function candidateLine(c: {
  failing: number;
  phases: number;
  lead: number | null;
  lagsAgree?: boolean | null;
  marginMin: number;
  /** The failing phases have the shape (they miss on size or current only). */
  shapeOk?: boolean;
  /** Head / tail current of a failing phase, when that is outside the run's limit. */
  sizeRatio?: number | null;
  /** A failing phase carries no current (under the run's floor): not compared, not a shape. */
  noCurrent?: boolean;
}): string {
  if (c.failing > 0 && c.noCurrent) return "Doesn't match in this run: no current on a phase, so it could not be compared.";
  // One phase: no other phase to line up with, so no time shifts to speak of.
  const shifts = c.lagsAgree === false && c.phases > 1 ? ', and the phases would need different time shifts' : '';
  const size = c.sizeRatio != null ? `the current is far off (head / tail ${c.sizeRatio.toFixed(2)})` : null;
  if (c.failing > 0 && c.shapeOk && size) return `Doesn't match in this run: the same shape, but ${size}.`;
  if (c.failing > 0 && c.phases === 1) return `Doesn't match in this run: not the same shape${size ? `, and ${size}` : ''}.`;
  if (c.failing > 0)
    return `Doesn't match in this run: ${c.failing === c.phases ? 'no phase has' : `${c.failing} of ${c.phases} phases do not have`} the same shape${size ? `, ${size}` : ''}${shifts}.`;
  if (c.lagsAgree === false) return 'Not sure which phase is which: the phases would need different time shifts.';
  if (c.lead !== null && c.lead < 0) return 'Not sure which phase is which: another channel fits better on some phase.';
  if (c.lead !== null && c.lead < c.marginMin) return `Not sure which phase is which: the weakest phase leads by ${c.lead.toFixed(3)}, needs ${c.marginMin}.`;
  return 'Fits on every phase.';
}

/** Phases unclear, the title (the app and the portal): one head the run found, or the heads it could not choose between. */
export function phasesUnclearTitle(heads: string[]): string {
  if (heads.length === 1) return `Most likely on ${heads[0]}, but which phase is which is not clear`;
  const or = `${heads.slice(0, -1).join(', ')} or ${heads[heads.length - 1]}`;
  return `Maybe on ${or}; the phases are not clear either`;
}

/** Why a cable end matched (app and portal); `rival`: another one fits on every phase too. */
export function matchedWhy(name: string, others: 'heads' | 'tails', phases: number, rival: boolean): string {
  const clear = phases > 1 ? ', which phase goes with which is clear,' : '';
  return rival
    ? `${name} fits on every phase${clear} and it leads the next ${others.slice(0, -1)} that does.`
    : `${name} fits on every phase${clear} and no other ${others.slice(0, -1)} comes near.`;
}

/**
 * A match's last check in plain words: the run's lead over the next candidate that fits on every phase,
 * or, with none (the stored margin is then only the match's own score, not a gap), the closest by score
 * and why it does not match.
 */
export function nextCandidateLine(c: {
  others: 'heads' | 'tails';
  next?: { name: string; lead: number } | null;
  closest?: { name: string; shapeDiff: number | null; failing: number; phases: number } | null;
  /** After a sentence that already says no other fits (matchedWhy without a rival): just the closest. */
  bare?: boolean;
  /** How the run ranked them and took the lead: by score (mean r), or since kxk-9 by fit (nrmse, lower fits better). */
  metric?: 'r' | 'nrmse';
}): string {
  const one = c.others.slice(0, -1);
  const nrmse = c.metric === 'nrmse';
  if (c.next)
    return nrmse
      ? `It fits better (lower nrmse) than the next ${one} that fits on every phase, ${c.next.name}, by ${c.next.lead.toFixed(3)}.`
      : `It leads the next ${one} that fits on every phase, ${c.next.name}, by ${c.next.lead.toFixed(3)}.`;
  if (!c.closest) return `No other ${one} was compared.`;
  const k = c.closest;
  const shape = k.phases <= 1 ? SHAPE_MISS : k.failing === k.phases ? `${SHAPE_MISS} on any phase` : `${k.failing} of ${k.phases} phases don't move together`;
  const sd = k.shapeDiff === null ? '' : ` (${k.shapeDiff < 0.001 ? k.shapeDiff.toFixed(4) : k.shapeDiff.toFixed(3)})`;
  return `${c.bare ? '' : `No other ${one} fits on every phase. `}${nrmse ? 'The closest fit' : 'The closest by score'}, ${k.name}, doesn't match: ${shape}${sd}.`;
}

/** Cannot tell, why (app and portal): several fit just as well, or the one that fits is matched to, or fits, another end. */
export function cannotTellWhy(cands: { name: string; matchedTo?: string | null }[], rival?: string | null): string {
  const and = (n: string[]) => (n.length <= 1 ? (n[0] ?? '') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`);
  if (cands.length > 1)
    return [`${and(cands.map((c) => c.name))} fit just as well: too close to tell.`, ...cands.filter((c) => c.matchedTo).map((c) => `${c.name} is matched to ${c.matchedTo}.`)].join(' ');
  const c = cands[0];
  if (!c) return 'Too close to tell.';
  if (c.matchedTo) return `${c.name} fits, but it is matched to ${c.matchedTo}, which fits it at least as well.`;
  // A tail's one head fits another tail as well (the tail sheet names it).
  return rival ? sharedEndWhy(c.name, rival, 'head') : `${c.name} fits another end just as well.`;
}

/**
 * The one end that fits fits another end equally well, and an end connects to one end of the other side
 * only (app and portal): "A37-H also fits A37-T2 equally well: a head connects to one tail only."
 */
export function sharedEndWhy(best: string, other: string, bestSide: 'head' | 'tail'): string {
  return `${best} also fits ${other} equally well: a ${bestSide} connects to one ${bestSide === 'head' ? 'tail' : 'head'} only.`;
}

/** What to do then: check on site which tail is on the head, then decide (`who`: the portal names the owner, in the app). */
export function sharedHeadNext(head: string, rival: string, who?: string | null): string {
  return `On site, check which tail is on ${head}, this one or ${rival}, then ${who ? `${who} decides it in the app` : 'decide'}.`;
}

/**
 * No match found, why (app and portal): the closest by score with the run's own figure against its
 * limit, facts only, no judgement of how near. A miss on size only goes through sizeWords.
 */
export function noMatchWhy(
  others: 'heads' | 'tails',
  closest: { name: string; shapeDiff: number | null; limit: number | null } | null,
  /** How the run ranked them: by score (mean r), or since kxk-9 by fit (nrmse). */
  metric: 'r' | 'nrmse' = 'r',
): string {
  const one = others.slice(0, -1);
  const by = metric === 'nrmse' ? 'The closest fit' : 'The closest by score';
  if (!closest) return `No ${one} was compared with it.`;
  const { name, shapeDiff: d, limit } = closest;
  const f = (x: number) => (x < 0.001 ? x.toFixed(4) : x.toFixed(3));
  if (d === null || limit === null) return `No ${one} fits on every phase. ${by} is ${name}.`;
  if (d <= limit) return `No ${one} fits on every phase. ${by}, ${name}, moves together with it but misses another check.`;
  return `No ${one} fits on every phase. ${by}, ${name}, ${SHAPE_MISS}: ${f(d)} (the run allows up to ${f(limit)}).`;
}

/**
 * Why one channel of the closest head did not fit, never guessed: no current (under min_amps), shape off
 * (nrmse over nrmse_max), or only size (RMS ratio past rms_ratio_max). `other`: no reason claimed; `same`: fits.
 */
export function channelMiss(
  ch: { same_line: boolean; rms_head: number; rms_tail: number; nrmse: number; rms_ratio?: number },
  t: { minAmps?: number | null; ratioMax?: number | null; nrmseMax?: number | null },
): 'same' | 'noCurrent' | 'shape' | 'size' | 'other' {
  if (ch.same_line) return 'same';
  const minA = t.minAmps ?? 0;
  if (ch.rms_head < minA || ch.rms_tail < minA) return 'noCurrent';
  if (t.nrmseMax == null) return 'other';
  if (ch.nrmse > t.nrmseMax) return 'shape';
  if (t.ratioMax == null) return 'other';
  const ratio = ch.rms_ratio ?? (ch.rms_tail > 0 ? ch.rms_head / ch.rms_tail : Infinity);
  return ratio > t.ratioMax || ratio < 1 / t.ratioMax ? 'size' : 'other';
}

export function closestNoFit(c: { tail: string; head: string; phases: number; shape: number; size: number; noCurrent: number; other?: number }): { title: string; why: string } {
  const title = `The closest head, ${c.head}, doesn't fit`;
  if (c.phases <= 1) {
    const why = c.noCurrent
      ? 'There was no current on its phase, so it could not be compared.'
      : c.shape
        ? `Its current doesn't move together with ${c.tail}'s over the recording.`
        : c.size
          ? `Its current follows ${c.tail}'s but is not the same size.`
          : `It does not fit ${c.tail} on its phase.`;
    return { title, why };
  }
  const of = (n: number) => `${n} of its ${c.phases} phases`;
  const parts = [
    c.shape ? `its current doesn't move together with ${c.tail}'s on ${of(c.shape)}` : '',
    c.size ? `it follows ${c.tail}'s but is not the same size on ${of(c.size)}` : '',
    c.noCurrent ? `no current on ${of(c.noCurrent)}, so ${c.noCurrent === 1 ? 'that one' : 'those'} could not be compared` : '',
    c.other ? `it does not fit on ${of(c.other)}` : '',
  ].filter(Boolean);
  const s = parts.join('; ');
  return { title, why: `${s.charAt(0).toUpperCase()}${s.slice(1)}.` };
}

/**
 * The RMS chart's plain line for the pair shown: the same words as the app's closest-head sheet
 * (closestNoFit / channelMiss), with the head named and no engine words; the caller adds the figures.
 */
export function curveWords(c: {
  head: string;
  tail: string;
  phases: number;
  same: number;
  shape: number;
  size: number;
  noCurrent: number;
  other?: number;
  unclear?: boolean;
  /** Wires that fit, but more loosely than the run's close-fit limit (none for runs without one). */
  loose?: number;
}): string {
  // Phases unclear: every wire fits, but which goes with which is the question; no pairing is claimed.
  if (c.unclear && c.same >= c.phases && c.phases > 1) return `${c.head}'s ${c.phases} wires all move together with ${c.tail}'s: the run can't tell which goes with which.`;
  if (c.same >= c.phases && c.phases > 0 && c.loose) return 'Alike in shape, but not one line on top of the other: not close enough to be sure it is the same current.';
  if (c.same >= c.phases && c.phases > 0) return 'One line on top of the other: the same current.';
  if (c.phases <= 1) {
    if (c.noCurrent) return 'There was no current on one of them, so they could not be compared.';
    if (c.shape) return `${c.head}'s current doesn't move together with ${c.tail}'s over the recording.`;
    if (c.size) return `${c.head}'s current follows ${c.tail}'s but is not the same size.`;
    return `${c.head} does not fit ${c.tail}.`;
  }
  const of = (n: number) => `${n} of its ${c.phases} phases`;
  const parts = [
    c.shape ? `doesn't move together with ${c.tail}'s on ${of(c.shape)}` : '',
    c.size ? `follows ${c.tail}'s but is not the same size on ${of(c.size)}` : '',
    c.noCurrent ? `has no current to compare on ${of(c.noCurrent)}` : '',
    c.other ? `does not fit on ${of(c.other)}` : '',
  ].filter(Boolean);
  return `${c.head}'s current ${parts.join('; ')}.`;
}

/**
 * Cannot tell, the case the run met (the portal, from its stored figures): (a) the best is matched to
 * another end; (d) the best fit is unclear on its phases while a lower one passed; (c) the best two fit
 * about the same (this end's margin under the limit); (b) the best goes to, or fits as well, another end.
 */
export function cannotTellCase(
  c:
    | { k: 'taken'; best: string; other: string }
    | { k: 'unclear'; best: string }
    | { k: 'close'; best: string; second: string; lead: number; marginMin: number; metric?: 'r' | 'nrmse' }
    | { k: 'elsewhere'; best: string; other: string; better: boolean; /** The side `best` is on: says an end connects to one only. */ side?: 'head' | 'tail' },
): string {
  switch (c.k) {
    case 'taken':
      return `${c.best} fits, but it is matched to ${c.other}, which fits it better.`;
    case 'unclear':
      return `The best fit, ${c.best}, is not clear on which phase goes with which.`;
    case 'close':
      // kxk-9: the lead is in nrmse (how much better the best fits); before, in score (mean r).
      return `${c.best} and ${c.second} fit about the same (${c.metric === 'nrmse' ? `${c.best} fits better (lower nrmse) by` : 'lead'} ${c.lead < 0.001 ? 'under 0.001' : c.lead.toFixed(3)}, needs ${c.marginMin}).`;
    case 'elsewhere':
      return c.better ? `${c.best} fits ${c.other} better.` : c.side ? sharedEndWhy(c.best, c.other, c.side) : `${c.best} fits ${c.other} just as well.`;
  }
}

/**
 * A run's match against a confirmed result (app and portal): `other` is what the head or tail is confirmed
 * on (null: not known), or with `on: 'nomatch'` what is confirmed as no match. `review`: the portal's Next.
 */
export function conflictWords(tail: string, head: string, other: string | null, on: 'head' | 'tail' | 'nomatch' = 'head'): { title: string; sub: string; next: string; review: string } {
  if (on === 'nomatch' && other)
    return {
      title: `This run says ${tail} is on ${head}, but ${other} is confirmed as no match`,
      sub: `One of them is wrong: on site, see whether ${tail}'s cable comes from ${head}.`,
      next: `If it does, replace ${other}'s result (say how you know). If not, tap Not right and run again.`,
      review: `${tail}'s owner settles it in the app: replace ${other}'s result if ${tail} is on ${head}, or say this one is not right.`,
    };
  if (!other)
    return {
      title: `This run says ${tail} is on ${head}, but a confirmed result says otherwise`,
      sub: 'One of them is wrong: check on site.',
      next: 'If this run is right, replace that result (say how you know); if not, tap Not right and run again.',
      review: `Its owner settles it in the app: replace that result if this run is right, or say this one is not right.`,
    };
  if (on === 'tail')
    return {
      title: `This run says ${tail} is on ${head}, but ${tail} is confirmed on ${other}`,
      sub: `One of them is wrong: on site, see whether ${tail}'s cable comes from ${head} or ${other}.`,
      next: `If it is ${head}, replace ${tail}'s result (say how you know). If it is ${other}, tap Not right and run again.`,
      review: `${tail}'s owner settles it in the app: replace ${tail}'s result if it is on ${head}, or say this one is not right.`,
    };
  return {
    title: `This run says ${tail} is on ${head}, but ${head} is confirmed on ${other}`,
    sub: `One of them is wrong: on site, see which of ${tail} and ${other} comes from ${head}.`,
    next: `If it is ${tail}, replace ${other}'s result (say how you know). If it is ${other}, tap Not right and run again; if the run points at ${head} again, the two may be on the same feeder: check on site.`,
    review: `${tail}'s owner settles it in the app: replace ${other}'s result if ${tail} is on ${head}, or say this one is not right.`,
  };
}

/**
 * Why one channel pair is not the same line (✕ in the tail sheet): no reading, else size, else shape.
 * Not a score: a pair's agreement figure ignores size, so it is never shown as how well they match.
 */
export function phaseWhy(
  p: { same_line: boolean; rms_head: number; rms_tail: number; rms_ratio?: number },
  read: { head?: { active: boolean; clipped: boolean }; tail?: { active: boolean; clipped: boolean } } = {},
  ratioMax = 1.5,
): string | null {
  if (p.same_line) return null;
  if (read.head && !read.head.active) return 'No current at the head';
  if (read.tail && !read.tail.active) return 'No current at the tail';
  if (read.head?.clipped) return "Above the head CT's range";
  if (read.tail?.clipped) return "Above the tail CT's range";
  const ratio = p.rms_ratio ?? (p.rms_tail > 0 ? p.rms_head / p.rms_tail : NaN);
  if (Number.isFinite(ratio) && (ratio > ratioMax || ratio < 1 / ratioMax)) return `${timesApart(ratio)}× (max ${ratioMax}×)`;
  return 'Different shape';
}

const andList = (names: string[]) => (names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

const orList = (names: string[]) => (names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`);

/** What the tail sheet says, by case; names are the cable ends' names. */
export type SheetCase =
  | { k: 'matched'; tail: string; head: string; how: 'confirmed' | 'decided'; by: string; at: string; note?: string | null }
  | { k: 'not_connected'; tail: string; by: string; at: string; note?: string | null }
  | { k: 'to_confirm'; tail: string; head: string }
  | { k: 'conflict'; tail: string; head: string; other: string | null }
  /** `cause`: lag: no one lag fits every phase; alike: another phase order fits almost as well; null: either. */
  | { k: 'phases_unclear'; heads: string[]; takenBy?: string | null; cause?: 'lag' | 'alike' | null }
  | { k: 'cannot_tell'; heads: { name: string; matchedTo?: string | null }[]; rival?: string | null; loose?: boolean; /** Ambiguous, but none fits closely (noneFitsClosely). */ noneClose?: boolean }
  | { k: 'no_reading'; reason: string; device?: string | null; minAmps?: number | null; tail?: string }
  | {
      k: 'no_head';
      tail: string;
      phases: number;
      sameCount: boolean;
      notCompared: { name: string; why: string }[];
      deadPhases: { name: string; channel: number; why: string }[];
      /** A head failed on size only. */
      size?: SizeWords | null;
      /** Its own channels the run read no current on (some, not all). */
      deadOwn?: number[];
    }
  | { k: 'not_right'; tail: string; head: string | null; by: string }
  | { k: 'not_tested'; notRecorded: boolean; tail?: string; noDevice?: boolean };

/** A head that was not compared, or one of its phases, in words: why. */
export function readingWhy(r: { active: boolean; clipped: boolean } | undefined | null, reason?: string | null): string {
  if (reason === 'capture_missing') return 'its recording did not arrive';
  if (reason === 'clipped' || r?.clipped) return "above its CT's range";
  return 'no current (CT not clamped, or no load)';
}

/**
 * The tail sheet's words, only what the run knows: "most likely" only for one candidate nobody else
 * has, and no closest head for a tail with none (the engine's pairing of unrelated ends means nothing).
 */
export function explainSheet(c: SheetCase): Explained & { sub?: string; foot?: string; note?: string | null } {
  switch (c.k) {
    case 'matched':
      return {
        title: `${c.tail} is on ${c.head}`,
        foot: `${c.how === 'decided' ? 'Decided' : 'Confirmed'} by ${c.by} · ${c.at}`,
        note: c.note ?? null,
        next: 'Nothing to do.',
      };
    case 'not_connected':
      return {
        title: `${c.tail} is not connected to any head`,
        foot: `Confirmed by ${c.by} · ${c.at}`,
        note: c.note ?? null,
        next: 'Nothing to do.',
      };
    case 'to_confirm':
      return {
        title: `This run found ${c.head}`,
        sub: 'Every phase fits, the wires are clear, and no other head fits as well.',
        next: `On site, check that this cable comes from ${c.head}; if it does, confirm.`,
      };
    case 'conflict':
      // Shared with the portal (conflictWords).
      return conflictWords(c.tail, c.head, c.other ?? null);
    case 'phases_unclear': {
      // Only the cause that applies, when the run says which; several heads: both questions.
      const why = phasesUnclearWhy(c.cause, c.heads.length);
      const next =
        'Check the phase marks (L1 / L2 / L3 or colours) on both sets of CTs, then set which phase goes where (say how you know). Or run again when the phases carry different loads; that often settles it.';
      if (c.heads.length === 1 && !c.takenBy)
        return {
          title: `This run found ${c.heads[0]}, but which wire goes with which is not clear`,
          sub: `${c.heads[0]} is the only head whose currents fit on every phase.`,
          why,
          next,
        };
      if (c.heads.length === 1)
        return {
          title: `${c.heads[0]} fits on every phase, but it is matched to ${c.takenBy}; the phases are not clear either`,
          why,
          next: `On site, see which cable comes from ${c.heads[0]}. ${next}`,
        };
      return { title: phasesUnclearTitle(c.heads), why, next: `On site, see which head its cable comes from. ${next}` };
    }
    case 'cannot_tell': {
      const names = c.heads.map((h) => h.name);
      const next = 'On site, see which head its cable comes from, then pick it (say how you know). Or run again while a load on one of them is switched on or off.';
      // The why: shared with the portal (cannotTellWhy).
      if (c.noneClose)
        return noneCloseWords('head', names, c.heads.filter((h) => h.matchedTo).map((h) => `${h.name} is matched to ${h.matchedTo}.`));
      // Several heads: the title says it; the why only adds which of them is matched elsewhere.
      if (c.heads.length > 1) {
        const taken = c.heads.filter((h) => h.matchedTo).map((h) => `${h.name} is matched to ${h.matchedTo}.`);
        return { title: `This run could not choose between ${andList(names)}`, why: taken.length ? taken.join(' ') : undefined, next };
      }
      const h = c.heads[0];
      if (c.loose) return weakFitWords('head', h?.name);
      if (!h) return { title: 'Cannot tell which head', next };
      // Its one head fits another tail as well: which tail is on it is the question.
      return { title: `Maybe on ${h.name}`, why: cannotTellWhy([h], c.rival ?? 'another tail'), next: c.rival ? sharedHeadNext(h.name, c.rival) : next };
    }
    case 'no_reading': {
      // The sheet: a plain headline, and no engine thresholds (the app shows none).
      const x = readingReason(c.reason, null);
      const plain =
        c.tail && c.reason === 'no_current'
          ? `${c.tail} had no current at the run`
          : c.tail && c.reason === 'clipped'
            ? `${c.tail}'s current was too high for its CT at the run`
            : c.tail && c.reason === 'capture_missing'
              ? `${c.tail}'s recording did not arrive`
              : null;
      return x ? { title: plain ?? x.title, why: x.why, next: x.next } : { title: 'No reading', next: `Check the CTs on site, ${RUN_AGAIN}` };
    }
    case 'no_head': {
      if (c.size) return { title: c.size.title, why: c.size.why, next: c.size.next };
      // Never "every head was compared" nor Not connected: a phase with no current was not compared.
      if (c.deadOwn?.length)
        return {
          title: `This run found no head for ${c.tail}`,
          // The ⚠ line above says which channel; here, why that leaves no head.
          why: 'A run compares a cable end on every phase, so no head could fit.',
          next: `Check that each CT of ${c.tail} is on a wire of its cable, or set its phases to the wires it has, then measure again.`,
        };
      if (!c.sameCount)
        return {
          title: `No head has the same number of phases as ${c.tail}`,
          next: 'Check that its head is installed with the right channels, then run mapping again.',
        };
      const dead = [...c.notCompared.map((h) => h.name), ...c.deadPhases.map((h) => `${h.name} ch${h.channel}`)];
      return {
        title: `This run found no head for ${c.tail}`,
        next: dead.length
          ? `Check the CTs of ${list(dead)}, then run again. If ${c.tail} is not connected, confirm Not connected.`
          : `If it should be connected, check its CTs and run again while a load on this line is on. If it is not connected, confirm Not connected.`,
      };
    }
    case 'not_right':
      return {
        title: c.head ? `${c.by} marked “${c.tail} is on ${c.head}” Not right` : `${c.by} marked the run's answer Not right`,
        next: c.by === 'You' ? 'Check the clamps, then run mapping again.' : `Ask ${c.by} to check the clamps and run mapping again.`,
      };
    case 'not_tested':
      return c.notRecorded
        ? { title: 'This run did not record it', next: 'Run mapping again from the site.' }
        : {
            title: c.tail ? `${c.tail} has not been measured yet` : 'Not tested yet',
            next: 'Run mapping from the site.',
          };
  }
}

/** One short line under a list row, so why a tail stands as it does shows without opening it; none for a match. */
export function shortReason(o: {
  status: string;
  /** no_current / clipped / capture_missing, when the run had no reading of the tail. */
  reading?: string | null;
  candidates?: { name: string; matchedTo?: string | null }[];
  /** Cannot tell because the best fit was too loose (`weak_fit`). */
  loose?: boolean;
  /** Cannot tell between several, but none fits closely (noneFitsClosely). */
  noneClose?: boolean;
  /** Where a run's answer went once it no longer counts (lineStates' grey keys). */
  gone?: string | null;
  rejected?: boolean;
  /** No head: false when none on the other side had its number of channels (none was compared). */
  sameCount?: boolean;
  /** The run's thresholds.min_amps, for no current. */
  minAmps?: number | null;
  /** No head, a head failed on size only. */
  size?: SizeWords | null;
}): string | null {
  const c = o.candidates ?? [];
  switch (o.gone) {
    case 'newer_run':
      return 'A newer run of this tail counts';
    case 'replaced':
      return 'Replaced by another result';
    case 'cleared':
      // Not "in Feed Portal": the portal and the admin API clear alike.
      return 'Cleared by an admin';
    case 'not_right':
      return 'Marked not right: check the clamps, run again';
  }
  const rd = readingReason(o.reading, o.minAmps);
  if (rd) return `${rd.short}: ${rd.next}`;
  switch (o.status) {
    case 'cannot_tell': {
      if (o.loose) return `${c[0]?.name ?? 'A head'} looks alike, but not closely enough to be sure`;
      if (o.noneClose && c.length > 1) return `${list(c.slice(0, 3).map((x) => x.name))}${c.length > 3 ? ` and ${c.length - 3} more` : ''}: none fits closely`;
      if (c.length > 1) {
        const names = c.slice(0, 3).map((x) => x.name);
        return `${list(names)}${c.length > 3 ? ` and ${c.length - 3} more` : ''} fit just as well`;
      }
      if (c[0]?.matchedTo) return `${c[0].name} fits, but is matched to ${c[0].matchedTo}`;
      return c[0] ? `${c[0].name} fits another tail just as well` : 'Several heads fit just as well';
    }
    case 'phases_unclear':
      return c.length > 1 ? `${orList(c.map((x) => x.name))}; which phase is which is not clear` : 'Which phase is which is not clear';
    case 'conflict':
      return "Its head is in someone else's confirmed result";
    case 'no_head':
      if (o.rejected) return 'Marked not right: check the clamps, run again';
      // The chip names the head and the times; the line, the step.
      if (o.size) return o.size.soft ? 'May be a different cable: check the CT first, then measure again' : 'Check the CT model and clamp, then measure again';
      return o.sameCount === false ? 'No head with the same number of phases' : 'No head carries the same current';
    default:
      return null;
  }
}

/** The shape reason in a word: the portal's label and the app's short ✕. */
export const SHAPE_MISS = "doesn't move together";

/** One wire's miss against a tail (tail sheet ③): its wire (L1, L for one phase) and why. */
export type WireMiss = { wire: string; kind: 'shape' | 'size' | 'noCurrent' | 'other' };

/** A wire's miss, short (the ✕ in ①). */
export function wireMissShort(kind: WireMiss['kind']): string {
  return kind === 'shape' ? "Doesn't move together" : kind === 'size' ? 'Not the same size' : kind === 'noCurrent' ? 'No current to compare' : 'Does not fit';
}

/**
 * Why a head does not fit a tail, wire by wire, grouped, in L1 · L2 · L3 order (not a pairing): "L1 · L3
 * don't move together with T-45's; L2 follows T-45's but is not the same size". `total`: the tail's wires.
 */
export function wireMissWords(tail: string, misses: WireMiss[], total = misses.length): string {
  const order: WireMiss['kind'][] = ['shape', 'size', 'noCurrent', 'other'];
  const byWire = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
  const say = (k: WireMiss['kind'], who: string, one: boolean) =>
    k === 'shape'
      ? `${who}${one ? "doesn't" : "don't"} move together with ${tail}'s`
      : k === 'size'
        ? `${who}${one ? 'follows' : 'follow'} ${tail}'s but ${one ? 'is' : 'are'} not the same size`
        : k === 'noCurrent'
          ? `${who}had no current to compare`
          : `${who}${one ? 'does' : 'do'} not fit`;
  const kinds = new Set(misses.map((m) => m.kind));
  if (misses.length > 0 && misses.length === total && kinds.size === 1) {
    const k = misses[0].kind;
    return total === 1 ? say(k, '', true) : say(k, `all ${total} wires `, false);
  }
  return order
    .map((k) => {
      const ws = misses.filter((m) => m.kind === k).map((m) => m.wire).sort(byWire);
      return ws.length ? say(k, `${ws.join(' · ')} `, ws.length === 1) : '';
    })
    .filter(Boolean)
    .join('; ');
}

/** The heads that do not fit, named then counted: "H-28 · H-48 · H-39 and 9 more do not fit". */
export function doNotFitWords(names: string[], more: number): string {
  const n = names.length + more;
  return `${names.join(' · ')}${more > 0 ? ` and ${more} more` : ''} ${n === 1 ? 'does' : 'do'} not fit`;
}

/** A step that says to measure or run again says where: the site page's ▶ Measure, the one way in. */
export function measureWhere(next: string, noDevice?: string | null): string {
  // No device on it: the step is to put one on first (+ Install, the one way in), then measure.
  const install = noDevice ? `install a device on ${noDevice} with + Install on the site page, then measure` : null;
  if (/^Run mapping from the site\.?$/.test(next)) return install ? `${install.charAt(0).toUpperCase()}${install.slice(1)}.` : 'Measure with ▶ Measure on the site page.';
  if (install) return next.replace(/\b(run mapping again(?: from the site)?|run again|measure again)\b/i, (m) => (m[0] === m[0].toUpperCase() ? install.charAt(0).toUpperCase() : 'i') + install.slice(1));
  return next.replace(/\b(run mapping again(?: from the site)?|run again|measure again)\b/i, (m) => `${m[0] === m[0].toUpperCase() ? 'M' : 'm'}easure again with ▶ Measure on the site page`);
}

/**
 * The tail sheet's Next for whoever reads it: null when there is nothing to do, or the step is `runner`'s
 * and the reader is someone else. `noDevice`: the end's name when it has no device (put one on first).
 */
export function sheetNextFor(c: SheetCase, runner: string | null, mine: boolean, noDevice?: string | null): string | null {
  if (runner && !mine) return null;
  if (c.k === 'not_tested' && noDevice) return noDeviceNext(noDevice, 'tail');
  const own = measureWhere(explainSheet(c).next, noDevice);
  return /^Nothing to do\.?$/.test(own) ? null : own;
}

/** A cable end removed in the partner system, then added again: a neutral line of its history (not a problem). */
export function removedEarlier(at: string, note: string | null | undefined): string {
  return `Earlier: removed in the partner system (portal) ${at}${note ? `, “${note}”` : ''}; added again since.`;
}
