/**
 * Why a run failed, or why a run could not tell a tail's head, in plain words: what happened and
 * what to do next. The codes stay for the details. Kept the same as the portal's explain.ts
 * (feed-mapper-portal src/utils/explain.ts).
 */
export interface Explained {
  /** What happened, short. */
  title: string;
  /** Why, when it helps. */
  why?: string;
  /** What to do next. */
  next: string;
}

type Detail = Record<string, unknown> | null | undefined;

const list = (names: string[]) =>
  names.length <= 1 ? (names[0] ?? 'A device') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const RUN_AGAIN = 'then run mapping again from the site.';
const CHECK_DEVICE = `Check its power and Wi-Fi, ${RUN_AGAIN}`;

/**
 * A failed run: `name` turns a device id into the words people know it by (e.g. "the device on
 * DB-1"); a title that starts with it is capitalised.
 */
export function explainFailure(reason: string | null | undefined, detail: Detail, name: (id: string) => string = (x) => x): Explained {
  const x = failure(reason, detail, name);
  return { ...x, title: x.title.charAt(0).toUpperCase() + x.title.slice(1) };
}

function failure(reason: string | null | undefined, detail: Detail, name: (id: string) => string): Explained {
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
      return {
        title: `${list(Object.keys(failed).map(name))} stopped with an error while recording`,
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
    case 'server_restart':
      return { title: 'The server restarted during the run', next: 'Run mapping again.' };
    case 'internal':
      return { title: 'Something went wrong on the server', next: 'Run mapping again. If it keeps happening, report the run.' };
    default:
      return { title: 'The run failed', next: 'Run mapping again. If it keeps happening, report the run.' };
  }
}

/**
 * Why a run left an end without a head (cannot tell, phases unclear, no head), seen from the end:
 * `candidates` are the names of the ends it could not choose between, `head` the one it is on.
 */
export function explainReason(
  reason: string | null | undefined,
  o: { candidates?: string[]; head?: string | null; other?: 'head' | 'tail' } = {},
): Explained {
  const other = o.other ?? 'head';
  const c = o.candidates ?? [];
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
    case 'channel_ambiguous':
      return {
        title: `On ${o.head ?? c[0] ?? `one ${other}`}, but the phases look alike`,
        why: 'The current on each phase is so alike that which phase goes where is not clear.',
        next: `Check the phase marks (L1 / L2 / L3 or colours) on both sets of CTs, then set which channel goes where.`,
      };
    case 'no_current':
      return {
        title: 'No current on its CTs',
        next: `Check that each CT is clamped on a cable that carries load, ${RUN_AGAIN}`,
      };
    case 'clipped':
      return {
        title: "The current is above the CT's range",
        next: `Choose a CT model with a bigger range on the install page, ${RUN_AGAIN}`,
      };
    case 'capture_missing':
      return { title: 'Its recording did not arrive', next: `Check the device's Wi-Fi, ${RUN_AGAIN}` };
    case 'no_candidate':
      return {
        title: `No ${other} has the same current`,
        next: `If it should be connected, check the ${other}'s CTs and switch a load on this line during the run; if not, confirm it is not connected.`,
      };
    default:
      return { title: 'Cannot tell', next: `Check the CTs on site, ${RUN_AGAIN}` };
  }
}
