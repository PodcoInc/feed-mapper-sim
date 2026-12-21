import { useEffect, useState } from 'react';
import { sim } from '../../api/client';
import type { SignalSource, SourceLoad, SourcesTrend } from '../../api/types';

/** Every source's current over the last 10 s (one curve per phase), read again twice a second. */
export function useTrend() {
  const [trend, setTrend] = useState<SourcesTrend | null>(null);
  useEffect(() => {
    let stop = false;
    const load = () =>
      sim
        .sourcesTrend(10000, 125)
        .then((t) => !stop && setTrend(t))
        .catch(() => undefined);
    void load();
    const t = window.setInterval(() => void load(), 500);
    return () => {
      stop = true;
      window.clearInterval(t);
    };
  }, []);
  return trend;
}

const LOAD_NAME: Record<SourceLoad['kind'], string> = { random: 'varying', constant: 'steady', steps: 'steps' };

type Loaded = Pick<SignalSource, 'phases' | 'load' | 'phase_loads' | 'leg_loads'>;
const perPhase = (s: Loaded) => s.phases === 3 && s.phase_loads?.length === 3;
/** Two wires, each with a load of its own on top of the shared one. */
const perWire = (s: Loaded) => s.phases === 2 && s.leg_loads?.length === 2;
const name = (l: SourceLoad) => LOAD_NAME[l.kind] ?? l.kind;

/** A source's load in a word: "per phase" when the phases have their own, "+ per wire" when two wires add their own. */
export function loadWord(s: Loaded): string {
  return perPhase(s) ? 'per phase' : `${name(s.load)}${perWire(s) ? ' + per wire' : ''}`;
}

/** A source's load in full: each phase's when the phases have their own; the shared one and each wire's own on two wires. */
export function loadWords(s: Loaded): string {
  if (perPhase(s)) return s.phase_loads!.map((l, k) => `L${k + 1} ${name(l)}`).join(', ');
  if (perWire(s)) return `${name(s.load)} shared, A ${name(s.leg_loads![0])}, B ${name(s.leg_loads![1])}`;
  return name(s.load);
}
