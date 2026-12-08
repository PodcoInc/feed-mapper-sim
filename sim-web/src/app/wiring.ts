/**
 * Which phase (terminal slot) each device port reads, in the simulator's Install (simulator only: in
 * the field a CT is where it is plugged). slots[i]: the slot port i+1 reads, 1… ; 0: not used. The
 * sim-server keeps it as the device's wiring (PUT /sim/v1/devices/:mac/wiring) and the next saved
 * assignment applies it; without one the ports go on the phases in order.
 */
export type Slots = [number, number, number];

/** In order: the ports with a CT, from ch1 up, on L1, L2… (no more than the phases). */
export function defaultSlots(ports: boolean[], phases: number): Slots {
  let k = 0;
  return [0, 1, 2].map((i) => (ports[i] && k < phases ? ++k : 0)) as Slots;
}

/** The chosen slots if they still fit the ports with a CT (each on its own phase), else in order. */
export function effectiveSlots(ports: boolean[], phases: number, chosen: Slots | null): Slots {
  const def = defaultSlots(ports, phases);
  if (!chosen) return def;
  const on = [0, 1, 2].filter((i) => def[i] > 0);
  const used = on.map((i) => chosen[i]);
  const fits = used.every((s) => s >= 1 && s <= phases) && new Set(used).size === used.length && [0, 1, 2].every((i) => def[i] > 0 || chosen[i] === 0);
  return fits ? chosen : def;
}

export const sameSlots = (a: Slots, b: Slots) => a.every((s, i) => s === b[i]);

/** Port i (0-based) onto a phase: when another port is on it, the two swap (that port's index). */
export function pickSlot(cur: Slots, i: number, slot: number): { slots: Slots; swapped: number | null } {
  const j = cur.findIndex((s, k) => k !== i && s === slot);
  const next = [...cur] as Slots;
  if (j >= 0) next[j] = cur[i];
  next[i] = slot;
  return { slots: next, swapped: j >= 0 ? j : null };
}

/** "L1→ch3, L2→ch1, L3→ch2": each phase and the port on it. */
export function wiringWords(s: Slots): string {
  return s
    .map((slot, i) => ({ slot, ch: i + 1 }))
    .filter((x) => x.slot > 0)
    .sort((a, b) => a.slot - b.slot)
    .map((x) => `L${x.slot}→ch${x.ch}`)
    .join(', ');
}
