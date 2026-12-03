import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { sim, wsUrl } from '../api/client';
import type { Me, SimDevice, TraceEntry } from '../api/types';

/** Entries kept in the page (the sim-server keeps as many). */
const KEEP = 5000;

interface SimContextValue {
  me: Me | null;
  reloadMe: () => void;
  /** By MAC. */
  devices: Map<string, SimDevice>;
  devicesLoaded: boolean;
  /** Puts a device as an API call returned it. */
  putDevice: (d: SimDevice) => void;
  dropDevice: (mac: string) => void;
  /** The message log, oldest first. */
  entries: TraceEntry[];
  traceConnected: boolean;
  /** The drawer of the message log, and which device it shows. */
  drawer: { open: boolean; device: string };
  setDrawer: (d: { open?: boolean; device?: string }) => void;
}

const SimContext = createContext<SimContextValue | null>(null);

/**
 * One connection to the sim-server's message log feeds the whole page: the log itself, and each
 * device's state as it changes (source sim, kind device). The device list is also read every 5 s,
 * for the counters that do not come as events.
 */
export function SimProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [devices, setDevices] = useState<Map<string, SimDevice>>(new Map());
  const [devicesLoaded, setDevicesLoaded] = useState(false);
  const [entries, setEntries] = useState<TraceEntry[]>([]);
  const [traceConnected, setTraceConnected] = useState(false);
  const [drawer, setDrawerState] = useState(() => ({ open: readDrawerOpen(), device: '' }));
  const buffer = useRef<TraceEntry[]>([]);

  const reloadMe = useCallback(() => {
    sim.me().then(setMe).catch(() => setMe(null));
  }, []);
  useEffect(() => reloadMe(), [reloadMe]);
  // Whether mapper-server answers changes on its own: read again every 15 s.
  useEffect(() => {
    const t = setInterval(reloadMe, 15_000);
    return () => clearInterval(t);
  }, [reloadMe]);

  useEffect(() => {
    let stopped = false;
    const load = () =>
      sim
        .devices()
        .then((list) => {
          if (stopped) return;
          setDevices(new Map(list.map((d) => [d.mac, d])));
          setDevicesLoaded(true);
        })
        .catch(() => undefined);
    load();
    const t = window.setInterval(load, 5000);
    return () => {
      stopped = true;
      window.clearInterval(t);
    };
  }, []);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let closed = false;
    let last = 0;
    let retry: number | undefined;
    let flushing: number | undefined;
    const flush = () => {
      flushing = undefined;
      setEntries([...buffer.current]);
    };
    const connect = () => {
      ws = new WebSocket(wsUrl(`/sim/v1/trace${last ? `?after=${last}` : ''}`));
      ws.onopen = () => setTraceConnected(true);
      ws.onmessage = (ev) => {
        const e = JSON.parse(ev.data as string) as TraceEntry;
        if (e.seq <= last) {
          // The sim-server restarted: its numbers start again.
          buffer.current = [];
        }
        last = e.seq;
        buffer.current.push(e);
        if (buffer.current.length > KEEP) buffer.current.splice(0, buffer.current.length - KEEP);
        if (e.source === 'sim' && e.kind === 'device' && e.state) {
          const s = e.state;
          // The whole snapshot: fields left out (offline, last_error…) are gone, not kept from before.
          setDevices((m) => new Map(m).set(s.mac, s));
        } else if (e.source === 'sim' && e.kind === 'device_deleted' && e.device) {
          const mac = e.device;
          setDevices((m) => {
            const n = new Map(m);
            n.delete(mac);
            return n;
          });
        }
        // Many messages a second while devices are watched: render at most 5 times a second.
        if (flushing === undefined) flushing = window.setTimeout(flush, 200);
      };
      ws.onclose = () => {
        setTraceConnected(false);
        if (!closed) retry = window.setTimeout(connect, 2000);
      };
    };
    connect();
    return () => {
      closed = true;
      window.clearTimeout(retry);
      window.clearTimeout(flushing);
      ws?.close();
    };
  }, []);

  const putDevice = useCallback((d: SimDevice) => setDevices((m) => new Map(m).set(d.mac, d)), []);
  const dropDevice = useCallback(
    (mac: string) =>
      setDevices((m) => {
        const n = new Map(m);
        n.delete(mac);
        return n;
      }),
    [],
  );
  const setDrawer = useCallback((d: { open?: boolean; device?: string }) => {
    setDrawerState((cur) => {
      const next = { open: d.open ?? cur.open, device: d.device ?? cur.device };
      try {
        localStorage.setItem(DRAWER_KEY, next.open ? '1' : '0');
      } catch {
        void 0;
      }
      return next;
    });
  }, []);

  const value = useMemo(
    () => ({ me, reloadMe, devices, devicesLoaded, putDevice, dropDevice, entries, traceConnected, drawer, setDrawer }),
    [me, reloadMe, devices, devicesLoaded, putDevice, dropDevice, entries, traceConnected, drawer, setDrawer],
  );
  return <SimContext.Provider value={value}>{children}</SimContext.Provider>;
}

const DRAWER_KEY = 'feed_mapper_sim_trace_open';

function readDrawerOpen(): boolean {
  try {
    return localStorage.getItem(DRAWER_KEY) === '1';
  } catch {
    return false;
  }
}

export function useSim(): SimContextValue {
  const ctx = useContext(SimContext);
  if (!ctx) throw new Error('useSim outside SimProvider');
  return ctx;
}
