import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { appApi, AppError, type DomainState, type RunProgress, type RunSummary, type ServerMessage, type WatchState } from '../api/app';
import { sim } from '../api/client';
import { socketLog } from './socketLog';
import { RENEWED, SIGNED_OUT } from './UserBar';

/** Live sets kept per watched device (the app's 10 cycles each: 6 a second at 60 Hz, 20 s). */
const LIVE_KEEP = 120;

export type Conn =
  | { kind: 'connecting' }
  | { kind: 'open' }
  /** mapper-server has no domain for this site yet (404): assign the first device. */
  | { kind: 'not_found' }
  /** Closed for good until the tester acts: the token expired, is missing, or does not allow this domain. */
  | { kind: 'stopped'; code: number; reason: string }
  /** Closed; trying again. */
  | { kind: 'retrying'; code: number; reason: string; inMs: number };

/**
 * Why the app cannot show the site as it is now: signed out (no token, or it expired) or the server
 * cannot be reached. Pages then draw nothing that would look like real state (no board, no device
 * list) and every site page shows a banner (SiteHeader).
 */
export type Blocked = 'signed_out' | 'unreachable' | null;

export interface Watch {
  state: WatchState;
  reason?: string;
  run_id?: string;
}

export interface LiveSet {
  t: number;
  amps: number[];
}

/**
 * One site's live state as the app sees it: connect the WebSocket, then read GET /domains/{id},
 * then apply what is pushed (app-api.html, IV.1). Events that arrive before the GET answers wait
 * and are applied after it.
 */
export function useDomain(user: string, site: string) {
  const api = useMemo(() => appApi(user), [user]);
  const [conn, setConn] = useState<Conn>({ kind: 'connecting' });
  const [state, setState] = useState<DomainState | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [run, setRun] = useState<{ run: RunSummary; progress: RunProgress | null } | null>(null);
  const [watches, setWatches] = useState<Map<string, Watch>>(new Map());
  const [live, setLive] = useState<Map<string, LiveSet[]>>(new Map());
  const [attempt, setAttempt] = useState(0);
  // A call was refused for the token (401): signed out until a new token.
  const [signedOut, setSignedOut] = useState(false);
  const ws = useRef<WebSocket | null>(null);
  // The run followed now, for the reconnect (which reads it again if it ended meanwhile).
  const runRef = useRef<RunSummary | null>(null);
  runRef.current = run?.run ?? null;

  // reload, for a message that changes the site's cable ends (defined below).
  const reloadRef = useRef<() => void>(() => undefined);
  const apply = useCallback((m: ServerMessage) => {
    switch (m.type) {
      case 'cable_end':
        // A cable end was removed: the site again, as after a config change.
        reloadRef.current();
        break;
      case 'device':
        setState((s) => s && { ...s, devices: s.devices.map((d) => (d.device_id === m.device.device_id ? m.device : d)) });
        break;
      case 'warnings':
        setState((s) => s && { ...s, warnings: m.warnings });
        break;
      case 'queue':
        setState((s) => s && { ...s, queue: m.queue, active_run: m.active_run });
        break;
      case 'run':
        setRun({ run: m.run, progress: m.progress });
        break;
      case 'watch_status':
        setWatches((w) => new Map(w).set(m.device_id, { state: m.state, reason: m.reason, run_id: m.run_id }));
        // Stopped (by anyone, or by itself): its readings are not current any more.
        if (m.state === 'stopped')
          setLive((l) => {
            const n = new Map(l);
            n.delete(m.device_id);
            return n;
          });
        break;
      case 'live': {
        const start = Date.parse(m.start);
        const sets = m.samples.map((amps, i) => ({ t: start + i * m.window_ms, amps }));
        setLive((l) => {
          const cur = l.get(m.device_id) ?? [];
          return new Map(l).set(m.device_id, [...cur, ...sets].slice(-LIVE_KEEP));
        });
        break;
      }
    }
  }, []);

  const reload = useCallback(async () => {
    try {
      const s = await api.domain(site);
      setState(s);
      socketLog.setNames(s.devices);
      setLoadError(null);
      setSignedOut(false);
      return s;
    } catch (e) {
      if (e instanceof AppError && e.status === 404) setConn({ kind: 'not_found' });
      if (e instanceof AppError && e.status === 401) setSignedOut(true);
      setLoadError(e);
      return null;
    }
  }, [api, site]);
  reloadRef.current = () => void reload();

  useEffect(() => {
    let closed = false;
    let loaded = false;
    let pending: ServerMessage[] = [];
    let retry: number | undefined;
    setConn({ kind: 'connecting' });
    const sock = new WebSocket(api.eventsUrl(site));
    ws.current = sock;
    sock.onopen = () => {
      setConn({ kind: 'open' });
      socketLog.add({ dir: 'conn', kind: 'ws_open', path: `/domains/${site}/events`, conn: { url: sock.url } });
      void reload().then((s) => {
        loaded = true;
        for (const m of pending) apply(m);
        pending = [];
        // The page may open while this user's run is already going: its progress comes only with
        // the next change, so read it once.
        const mine = s && [...(s.active_run ? [s.active_run] : []), ...s.queue].find((r) => r.user.id === user);
        if (mine) {
          api
            .run(site, mine.run_id)
            .then((r) => setRun((cur) => (cur && cur.run.id === r.id ? cur : { run: r, progress: null })))
            .catch(() => undefined);
        }
        // A run this page follows that ended while the socket was down (a reconnect while it
        // matched): its last message was missed, so read how it ended.
        const followed = runRef.current;
        if (s && followed && !['done', 'failed', 'cancelled'].includes(followed.state) && followed.id !== mine?.run_id) {
          api
            .run(site, followed.id)
            .then((r) => setRun((cur) => (cur && cur.run.id === r.id ? { run: r, progress: cur.progress } : cur)))
            .catch(() => undefined);
        }
      });
    };
    sock.onmessage = (ev) => {
      const raw = typeof ev.data === 'string' ? ev.data : String(ev.data);
      let m: ServerMessage;
      try {
        m = JSON.parse(raw) as ServerMessage;
      } catch {
        socketLog.add({ dir: 'in', kind: 'not_json', raw });
        return;
      }
      socketLog.add({ dir: 'in', kind: m.type, msg: m as unknown as Record<string, unknown>, raw });
      if (loaded) apply(m);
      else pending.push(m);
    };
    sock.onclose = (ev) => {
      socketLog.add({
        dir: 'conn',
        kind: 'ws_closed',
        note: `${ev.code}${ev.reason ? ` ${ev.reason}` : ''}`,
        conn: { url: sock.url, code: ev.code, reason: ev.reason, wasClean: ev.wasClean },
      });
      if (closed) return;
      const code = ev.code;
      const reason = ev.reason;
      if (code === 4404) {
        // The domain does not exist yet (or the sim-server refused: sim_*).
        if (reason === 'not_found') setConn({ kind: 'not_found' });
        else setConn({ kind: 'stopped', code, reason });
        return;
      }
      if (code === 4401) {
        // The token expired or is missing. With auto renew the sim-server has a new one: go on.
        void sim
          .user(user)
          .then((u) => {
            if (closed) return;
            if (u.token && Date.parse(u.token.expires_at) > Date.now() + 5000) setAttempt((a) => a + 1);
            else setConn({ kind: 'stopped', code, reason: reason || 'token_expired' });
          })
          .catch(() => setConn({ kind: 'stopped', code, reason }));
        return;
      }
      if (code === 4403 || code === 4422 || code === 4400) {
        setConn({ kind: 'stopped', code, reason });
        return;
      }
      // 4002 lagged: at once. Anything else: back off.
      const inMs = code === 4002 ? 0 : 2000;
      setConn({ kind: 'retrying', code, reason, inMs });
      retry = window.setTimeout(() => setAttempt((a) => a + 1), inMs);
    };
    return () => {
      closed = true;
      window.clearTimeout(retry);
      sock.close();
      if (ws.current === sock) ws.current = null;
      // Watches end with the connection.
      setWatches(new Map());
    };
  }, [api, site, user, attempt, apply, reload]);

  /**
   * Starts a device's watch or stops it. A watch is the device's, not this page's (app-api.html
   * "Live current"): `off` stops it for everyone, and it is not sent again after a reconnect
   * (whether it is on comes with the device, `watched`).
   */
  const watch = useCallback((mac: string, on: boolean) => {
    const sock = ws.current;
    if (sock && sock.readyState === WebSocket.OPEN) send(sock, { type: 'watch', device_id: mac, on });
    if (!on) setLive((l) => {
      const n = new Map(l);
      n.delete(mac);
      return n;
    });
  }, []);

  const reconnect = useCallback(() => setAttempt((a) => a + 1), []);

  // Any call of this user refused for the token says so; a new token connects again.
  useEffect(() => {
    const out = (ev: Event) => {
      if ((ev as CustomEvent<string>).detail === user) setSignedOut(true);
    };
    const renewed = () => {
      setSignedOut(false);
      setAttempt((a) => a + 1);
    };
    window.addEventListener(SIGNED_OUT, out);
    window.addEventListener(RENEWED, renewed);
    return () => {
      window.removeEventListener(SIGNED_OUT, out);
      window.removeEventListener(RENEWED, renewed);
    };
  }, [user]);

  const tokenGone = conn.kind === 'stopped' && (conn.code === 4401 || conn.reason === 'sim_no_token' || conn.reason === 'token_expired');
  const down =
    conn.kind === 'retrying' ||
    (loadError instanceof AppError && (loadError.status === 0 || loadError.status >= 500));
  const blocked: Blocked = signedOut || tokenGone ? 'signed_out' : down ? 'unreachable' : null;

  // The socket is up but the site could not be read (the server did not answer): read it again
  // every few seconds until it does.
  const readFailed = conn.kind === 'open' && loadError instanceof AppError && (loadError.status === 0 || loadError.status >= 500);
  useEffect(() => {
    if (!readFailed) return;
    const t = window.setInterval(() => void reload(), 3000);
    return () => window.clearInterval(t);
  }, [readFailed, reload]);

  return { api, conn, state, loadError, reload, run, setRun, watches, live, watch, reconnect, blocked };
}

/** Sends a message on the site's socket, and logs it for the messages dock. */
function send(sock: WebSocket, m: Record<string, unknown>) {
  const raw = JSON.stringify(m);
  sock.send(raw);
  socketLog.add({ dir: 'out', kind: String(m.type), msg: m, raw });
}
