/**
 * A CT model per port in the simulator's Install (the partner API takes channels[].ct one by one).
 * Step 1 is the model for all ports; a port may have its own (`own[i]`, null: it follows step 1).
 * Pure: the page keeps the state, these say what it means.
 */
export type Own = [string | null, string | null, string | null];

export const NO_OWN: Own = [null, null, null];

/** Each port's model: its own, else step 1; '' for a port without a CT. */
export function portModels(ports: boolean[], step1: string, own: Own): [string, string, string] {
  return [0, 1, 2].map((i) => (ports[i] ? (own[i] ?? step1) : '')) as [string, string, string];
}

/** The ports with a CT whose model is not step 1's (0-based). */
export function differing(ports: boolean[], step1: string, own: Own): number[] {
  return [0, 1, 2].filter((i) => ports[i] && own[i] !== null && own[i] !== step1);
}

/** One port onto a model: the same as step 1 is no model of its own. */
export function setPortModel(own: Own, i: number, model: string, step1: string): Own {
  const next = [...own] as Own;
  next[i] = model === step1 ? null : model;
  return next;
}

/**
 * Step 1 changed: `all` puts every port on it; `old` only the ports on step 1 so far (the others keep
 * their own, unless it is the new step 1). Returns the ports' own models after.
 */
export function changeStep1(own: Own, next: string, mode: 'all' | 'old'): Own {
  if (mode === 'all') return [...NO_OWN];
  return own.map((m) => (m === next ? null : m)) as Own;
}

/** The model most ports use; on a tie the lowest channel's. '' with none. */
export function majorityModel(models: string[]): string {
  const count = new Map<string, number>();
  for (const m of models) if (m) count.set(m, (count.get(m) ?? 0) + 1);
  let best = '';
  for (const m of models) if (m && (count.get(m) ?? 0) > (count.get(best) ?? 0)) best = m;
  return best;
}

/** A saved end again: step 1 the majority model, a port on another model has it as its own. */
export function fromSaved(channels: { channel: number; ct: string }[]): { step1: string; own: Own } {
  const byPort = [1, 2, 3].map((n) => channels.find((c) => c.channel === n)?.ct ?? '');
  const step1 = majorityModel(byPort);
  return { step1, own: byPort.map((m) => (m && m !== step1 ? m : null)) as Own };
}

/** Ports reading more than their own CT measures: channel, amps, model, its maximum. */
export function overRange(models: string[], amps: number[], max: (model: string) => number | undefined): { ch: number; a: number; model: string; max: number }[] {
  const out: { ch: number; a: number; model: string; max: number }[] = [];
  models.forEach((m, i) => {
    const top = m ? max(m) : undefined;
    if (top !== undefined && amps[i] > top) out.push({ ch: i + 1, a: amps[i], model: m, max: top });
  });
  return out;
}
