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
/** Frequent messages (live readings, each device's status report) keep their own, shorter list, so
 * they never push the rest out of the KEEP history. */
const FREQUENT_KEEP = 300;
/** How many of the newest entries keep their raw text: enough to debug with, little enough to stay quick. */
export const RAW_KEEP = 200;

/** A message that comes every second (live) or every minute per device (status). */
export const isFrequent = (e: { kind: string; msg?: Record<string, unknown> }) =>
  e.kind === 'live' || (e.kind === 'device' && e.msg?.change === 'status');

let entries: SocketEntry[] = [];
let frequent: SocketEntry[] = [];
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
    const entry = { ...e, seq: ++seq, t: new Date().toISOString() };
    if (isFrequent(e)) frequent = pushed(frequent, entry, FREQUENT_KEEP);
    else entries = pushed(entries, entry, KEEP);
    emit();
  },
  setNames(devices: { device_id: string; name?: string | null }[]) {
    const next = { ...names };
    for (const d of devices) if (d.name) next[d.device_id] = d.name;
    names = next;
    emit();
  },
};

/** The list with the entry added, the oldest past `keep` dropped. */
function pushed(list: SocketEntry[], entry: SocketEntry, keep: number): SocketEntry[] {
  const next = [...list, entry].slice(-keep);
  // The entry that just fell out of the newest RAW_KEEP lets its raw text go.
  const old = next.length - RAW_KEEP - 1;
  if (old >= 0 && next[old].raw !== undefined) next[old] = { ...next[old], raw: undefined };
  return next;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** `entries`: everything but the frequent messages, which are in `frequent` (both oldest first). */
export function useSocketLog(): { entries: SocketEntry[]; frequent: SocketEntry[]; names: Record<string, string> } {
  const e = useSyncExternalStore(subscribe, () => entries);
  const f = useSyncExternalStore(subscribe, () => frequent);
  const n = useSyncExternalStore(subscribe, () => names);
  return { entries: e, frequent: f, names: n };
}
