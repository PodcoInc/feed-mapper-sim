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
  /** The message's text exactly as it went over the socket; kept for the newest RAW_KEEP entries only. */
  raw?: string;
  /** For ws_open and ws_closed: the socket's URL and, once closed, how it closed. */
  conn?: { url: string; code?: number; reason?: string; wasClean?: boolean };
}

const KEEP = 2000;
/** How many of the newest entries keep their raw text: enough to debug with, little enough to stay quick. */
export const RAW_KEEP = 200;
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
    const next = [...entries, { ...e, seq: ++seq, t: new Date().toISOString() }].slice(-KEEP);
    // The entry that just fell out of the newest RAW_KEEP lets its raw text go.
    const old = next.length - RAW_KEEP - 1;
    if (old >= 0 && next[old].raw !== undefined) next[old] = { ...next[old], raw: undefined };
    entries = next;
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
