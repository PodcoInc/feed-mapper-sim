import { useCallback, useEffect, useState } from 'react';
import { sim } from '../api/client';
import type { ListedSource } from '../api/types';

/** The signal sources, read again every 5 s (who uses them changes as channels change). */
export function useSources() {
  const [sources, setSources] = useState<ListedSource[] | null>(null);
  const reload = useCallback(() => sim.sources().then(setSources).catch(() => undefined), []);
  useEffect(() => {
    void reload();
    const t = window.setInterval(() => void reload(), 5000);
    return () => window.clearInterval(t);
  }, [reload]);
  return { sources, reload };
}
