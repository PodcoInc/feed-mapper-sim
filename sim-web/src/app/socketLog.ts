import { useSyncExternalStore } from 'react';

/** One message of this tab's site WebSocket, as the messages dock lists it. */
export interface SocketEntry {
  seq: number;
  t: string;
  /** in: from the server; out: from the app; conn: opened or closed. */
  dir: 'in' | 'out' | 'conn';
  kind: string;
  msg?: Record<string, unknown>;
  note?: string;
  path?: string;
}

const KEEP = 2000;
let entries: SocketEntry[] = [];
let seq = 0;
/** Device names by MAC, from the site's state: the dock names devices as the pages do. */
let names: Record<string, string> = {};
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/**
 * What this tab's site WebSocket sent and received (useDomain logs it), for the messages dock: only
 * this tab's, not those of the user's other tabs or browsers.
 */
export const socketLog = {
  add(e: Omit<SocketEntry, 'seq' | 't'>) {
    entries = [...entries, { ...e, seq: ++seq, t: new Date().toISOString() }].slice(-KEEP);
    emit();
  },
  setNames(devices: { device_id: string; name?: string | null }[]) {
    const next = { ...names };
    for (const d of devices) if (d.name) next[d.device_id] = d.name;
    names = next;
    emit();
  },
};

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useSocketLog(): { entries: SocketEntry[]; names: Record<string, string> } {
  const e = useSyncExternalStore(subscribe, () => entries);
  const n = useSyncExternalStore(subscribe, () => names);
  return { entries: e, names: n };
}
