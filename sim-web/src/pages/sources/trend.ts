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

type Loaded = Pick<SignalSource, 'phases' | 'load' | 'phase_loads'>;
const perPhase = (s: Loaded) => s.phases === 3 && s.phase_loads?.length === 3;

/** A source's load in a word: "per phase" when the phases have their own. */
export function loadWord(s: Loaded): string {
  return perPhase(s) ? 'per phase' : (LOAD_NAME[s.load.kind] ?? s.load.kind);
}

/** A source's load in full: each phase's when the phases have their own. */
export function loadWords(s: Loaded): string {
  return perPhase(s) ? s.phase_loads!.map((l, k) => `L${k + 1} ${LOAD_NAME[l.kind] ?? l.kind}`).join(', ') : (LOAD_NAME[s.load.kind] ?? s.load.kind);
}
