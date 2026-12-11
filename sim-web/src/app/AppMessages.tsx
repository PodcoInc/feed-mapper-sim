import { useMemo, useState } from 'react';
import type { DeviceProgress, RunProgress, RunSummary } from '../api/app';
import { PHASE_COLOR } from './phases';
import { runShort } from './results';
import { useNow } from './UserBar';
import { RAW_KEEP, type SocketEntry, useSocketLog } from './socketLog';
import { time } from '../trace/TraceDrawer';
import { SideBadge } from '../components/ui/rules';

/** Sent every second or so: hidden unless asked for. */
const SHOWN = 300;

/** Where a device is in a run, in a word: its latest step that began. */
function step(d: DeviceProgress): string {
  if (d.problem) return d.problem;
  if (d.upload !== 'pending') return d.upload === 'done' ? 'uploaded' : `upload ${d.upload_pct}%`;
  if (d.capture !== 'pending') return d.capture === 'done' ? 'recorded' : 'recording';
  return d.prepare === 'done' ? 'ready' : 'preparing';
}

/** A run's states in the portal's words, as the run page says them. */
const PHASES: { state: RunSummary['state']; label: string }[] = [
  { state: 'queued', label: 'Queued' },
  { state: 'preparing', label: 'Preparing' },
  { state: 'capturing', label: 'Capturing' },
  { state: 'uploading', label: 'Uploading' },
  { state: 'matching', label: 'Matching' },
  { state: 'done', label: 'Done' },
];

/**
 * The newest run as the messages tell it: a spinner while it goes, its phase among the six, how much
 * of the capture is recorded, and each device's step.
 */
function RunProgressCard({ run, progress }: { run: RunSummary; progress: RunProgress | null }) {
  const now = useNow(250);
  const going = !['done', 'failed', 'cancelled'].includes(run.state);
  const at = PHASES.findIndex((p) => p.state === run.state);
  const cap = progress?.capture;
  const capPct = cap ? Math.min(100, Math.max(0, ((now - Date.parse(cap.started_at)) / cap.duration_ms) * 100)) : 0;
  return (
    <div className="border-b border-gray-100 px-4 py-3 text-xs dark:border-gray-800">
      <div className="flex items-center gap-2 text-sm">
        {going ? (
          <span
            className="size-4 animate-spin rounded-full border-2 border-gray-200 dark:border-gray-700"
            style={{ borderTopColor: PHASE_COLOR[run.state] }}
            aria-label="Running"
          />
        ) : run.state === 'done' ? (
          <span className="text-success-600 dark:text-success-400">✓</span>
        ) : (
          <span className="text-error-600 dark:text-error-400">✕</span>
        )}
        <b>Run {runShort(run.id)}</b>
        <span className={run.state === 'failed' ? 'text-error-600 dark:text-error-400' : 'text-gray-500 dark:text-gray-400'}>
          {run.state}
          {run.failure_reason ? ` · ${run.failure_reason}` : ''}
        </span>
      </div>
      <div className="mt-2 flex gap-1">
        {PHASES.map((p, i) => (
          <div key={p.state} className="flex-1">
            {/* Each phase in its colour once reached; the one going now pulses. */}
            <div
              className={['h-1.5 rounded-full', i === at && run.state !== 'done' ? 'animate-pulse' : '', i > at && run.state !== 'done' ? 'bg-gray-200 dark:bg-gray-700' : ''].join(' ')}
              style={i <= at || run.state === 'done' ? { background: PHASE_COLOR[p.state] } : undefined}
            />
            <div className={['mt-0.5 text-center text-[10px]', i === at ? 'font-semibold' : 'text-gray-400'].join(' ')} style={i === at ? { color: PHASE_COLOR[p.state] } : undefined}>
              {p.label}
            </div>
          </div>
        ))}
      </div>
      {run.state === 'capturing' && cap && (
        <div className="mt-2">
          <div className="flex justify-between text-[10.5px] text-gray-500">
            <span>Recording</span>
            <span>{Math.max(0, (cap.duration_ms - (now - Date.parse(cap.started_at))) / 1000).toFixed(1)} s left</span>
          </div>
          <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
            <div className="h-full" style={{ width: `${capPct}%`, background: PHASE_COLOR.capturing }} />
          </div>
        </div>
      )}
      {(progress?.devices ?? []).length > 0 && (
        <div className="mt-2 space-y-0.5">
          {progress!.devices.map((d) => (
            <div key={d.device_id} className="flex items-center gap-2">
              <SideBadge side={d.side} />
              <span className="truncate">{d.name ?? d.device_id}</span>
              <span className={['ml-auto shrink-0', d.problem ? 'text-error-600 dark:text-error-400' : 'text-gray-500 dark:text-gray-400'].join(' ')}>
                {step(d)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * What a message says in a word, beside its type: a run's state (in its phase's colour), a device
 * going online or offline, a watch on or off, how many are queued.
 */
function Key({ e }: { e: SocketEntry }) {
  const m = (e.msg ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const chip = (text: string, color?: string) => (
    <span
      className="rounded-full px-1.5 text-[10.5px] font-semibold"
      style={color ? { color, background: `${color}22` } : undefined}
    >
      {text}
    </span>
  );
  switch (e.kind) {
    case 'run':
      return chip(String(m.run?.state ?? ''), PHASE_COLOR[m.run?.state as RunSummary['state']]);
    case 'queue':
      return chip(m.active_run ? 'running' : `${(m.queue ?? []).length} queued`);
    case 'device':
      return chip(String(m.change ?? ''), m.change === 'offline' ? '#f04438' : '#12b76a');
    case 'watch':
      return chip(m.on ? 'on' : 'off');
    case 'watch_status':
      return chip(String(m.state ?? ''), m.state === 'watching' ? '#12b76a' : undefined);
    case 'ws_open':
      return chip('connected', '#12b76a');
    case 'ws_closed':
      return chip('closed', '#98a2b3');
    default:
      return null;
  }
}

/** One line for a message of the app's WebSocket (`/domains/{id}/events`): what changed. */
function gist(e: SocketEntry, name: (mac: string) => string): string {
  const m = (e.msg ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  switch (e.kind) {
    case 'ws_open':
      return `connected ${e.path ?? ''}`;
    case 'ws_closed':
      return `closed (${e.note ?? ''})`;
    case 'run': {
      const devs = (m.progress?.devices ?? []) as DeviceProgress[];
      const steps = devs.length ? ` · ${devs.map((d) => `${d.name ?? d.device_id.slice(-5)} ${step(d)}`).join(', ')}` : '';
      return `run ${runShort(String(m.run?.id ?? ''))}${m.run?.failure_reason ? ` (${m.run.failure_reason})` : ''}${steps}`;
    }
    case 'queue':
      return `${(m.queue ?? []).length} queued${m.active_run ? ` · running: ${m.active_run.user?.name ?? m.active_run.user?.id}` : ' · none running'}`;
    case 'device':
      return `${m.device?.name ?? name(m.device?.device_id ?? '')} ${m.change ?? ''}`;
    case 'warnings':
      return `${(m.warnings ?? []).length} warning${(m.warnings ?? []).length === 1 ? '' : 's'}${(m.warnings ?? []).length ? `: ${(m.warnings as { kind: string }[]).map((w) => w.kind).join(', ')}` : ''}`;
    case 'watch_status':
      return `${name(m.device_id)} ${m.state}${m.reason ? ` (${m.reason})` : ''}`;
    case 'watch':
      return `${name(m.device_id)} ${m.on ? 'on' : 'off'}`;
    case 'live':
      return `${name(m.device_id)} · ${m.count} samples`;
    default: {
      const rest = Object.fromEntries(Object.entries(m).filter(([k]) => k !== 'type'));
      const s = JSON.stringify(rest);
      return s === '{}' ? '' : s;
    }
  }
}

/**
 * JSON pretty-printed, with arrays of plain values on one line (a live reading's samples would
 * otherwise take a line per number). JSON.stringify puts newlines only between values, never inside
 * a string, so joining those lines changes no value.
 */
function prettyJson(v: unknown): string {
  return JSON.stringify(v, null, 2).replace(/\[\n\s*([^[\]{}]*?)\n\s*\]/g, (_, inner: string) => `[${inner.replace(/,\n\s*/g, ', ')}]`);
}

/** A message's text pretty-printed, worked out once per entry (the raw view may show hundreds). */
const pretty = new WeakMap<SocketEntry, { text: string; copy: string; note?: string }>();

/**
 * What the raw view shows for an entry: the text as it went over the socket, pretty-printed (Copy
 * gives it exactly as it went); for the socket opening or closing, which carry no message, the URL
 * and how it closed; for an entry older than the newest RAW_KEEP, the message as the app read it.
 */
function rawOf(e: SocketEntry): { text: string; copy: string; note?: string } {
  const hit = pretty.get(e);
  if (hit) return hit;
  let out: { text: string; copy: string; note?: string };
  if (e.conn) {
    const text = JSON.stringify(e.conn, null, 2);
    out = { text, copy: text, note: 'No message: the browser opening or closing the socket.' };
  } else if (e.raw !== undefined) {
    let text = e.raw;
    try {
      text = prettyJson(JSON.parse(e.raw));
    } catch {
      // Not JSON: shown as it came.
    }
    out = { text, copy: e.raw };
  } else {
    const text = prettyJson(e.msg ?? null);
    out = { text, copy: text, note: `The text as it came is kept for the newest ${RAW_KEEP} messages only: this is the message as the app read it.` };
  }
  pretty.set(e, out);
  return out;
}

/** An entry's raw text, pretty-printed, with a Copy button. */
function RawView({ e }: { e: SocketEntry }) {
  const r = rawOf(e);
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(r.copy).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    });
  };
  return (
    <div className="mt-1 rounded border border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-white/5">
      <div className="flex items-center gap-2 border-b border-gray-200 px-2 py-1 font-sans text-[10.5px] text-gray-500 dark:border-gray-700 dark:text-gray-400">
        <span className="min-w-0 flex-1">{r.note ?? (e.dir === 'in' ? 'As received from the server' : 'As sent by the app')}</span>
        <button
          type="button"
          onClick={copy}
          className={[
            'shrink-0 cursor-pointer rounded border px-1.5 py-0.5 font-semibold',
            copied
              ? 'border-success-300 bg-success-50 text-success-700 dark:border-success-500/40 dark:bg-success-500/15 dark:text-success-400'
              : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-100 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700',
          ].join(' ')}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto p-2 text-[11px] whitespace-pre-wrap break-words text-gray-800 dark:text-gray-100">{r.text}</pre>
    </div>
  );
}

/**
 * The app's WebSocket messages with the server, for checking what the app was told and when (a run's
 * states, devices, the queue): in the SIMULATOR panel beside the app (never inside it), filling the
 * panel's rest, the newest run's progress on top. The simulator's own pages keep the whole message
 * log (HTTP and devices too).
 */
export function AppMessages({ user, site }: { user: string; site?: string }) {
  // This tab's socket only (not the user's other tabs or browsers).
  const { entries, frequent: often, names } = useSocketLog();
  const name = (mac: string) => names[mac] ?? mac;
  const [frequent, setFrequent] = useState(false);
  // Raw: every message shown as its text; a tapped row flips from how the rest are shown.
  const [raw, setRaw] = useState(false);
  const [flipped, setFlipped] = useState<Set<number>>(new Set());
  const flip = (seq: number) =>
    setFlipped((cur) => {
      const next = new Set(cur);
      if (!next.delete(seq)) next.add(seq);
      return next;
    });
  const ws = entries;
  // Live readings and device status reports are kept apart (socketLog); shown only when asked for.
  const shown = useMemo(
    () => (frequent ? [...ws, ...often].sort((a, b) => a.seq - b.seq) : ws).slice(-SHOWN),
    [ws, often, frequent],
  );
  // The devices sending their current now: each one's latest watch status is watching.
  const watching = useMemo(() => {
    const at = new Map<string, SocketEntry>();
    for (const e of ws) if (e.kind === 'watch_status' && e.msg) at.set(String(e.msg.device_id), e);
    return [...at.entries()].filter(([, e]) => e.msg?.state === 'watching').map(([mac, e]) => ({ mac, since: e.t }));
  }, [ws]);
  // Whether the app's socket is open now: its last open or close.
  const last = [...ws].reverse().find((e) => e.kind === 'ws_open' || e.kind === 'ws_closed');
  const connected = last?.kind === 'ws_open';
  // The newest run the server told this app about, with its progress.
  const lastRun = useMemo(() => {
    // Of the site open in the app, when one is.
    const e = [...ws].reverse().find((x) => x.kind === 'run' && x.msg && (!site || (x.msg as { run?: { domain?: string } }).run?.domain === site));
    return e ? (e.msg as unknown as { run: RunSummary; progress: RunProgress | null }) : null;
  }, [ws, site]);
  return (
    <section className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center gap-2 border-b border-gray-100 px-4 py-2.5 text-sm dark:border-gray-800">
            <span className={['h-2 w-2 shrink-0 rounded-full', connected ? 'bg-success-500' : 'bg-error-500'].join(' ')} title={connected ? 'Connected' : 'Not connected'} />
            <b className="text-violet-700 dark:text-violet-300">Messages</b>
            <span className="truncate text-xs text-gray-500 dark:text-gray-400">app ↔ server · WebSocket · this tab · {user}</span>
            <button
              type="button"
              aria-pressed={raw}
              title="Show every message as its raw JSON"
              onClick={() => {
                setRaw(!raw);
                setFlipped(new Set());
              }}
              className={[
                'ml-auto shrink-0 cursor-pointer rounded-full border px-2.5 py-0.5 text-xs font-semibold',
                raw
                  ? 'border-violet-600 bg-violet-600 text-white'
                  : 'border-violet-300 bg-white text-violet-700 hover:bg-violet-50 dark:border-violet-500/50 dark:bg-gray-900 dark:text-violet-300 dark:hover:bg-violet-500/10',
              ].join(' ')}
            >
              {'{ }'} Raw
            </button>
          </div>
          {lastRun && <RunProgressCard run={lastRun.run} progress={lastRun.progress} />}
          {/* Which devices send their current now (a page watching them, e.g. Install). */}
          <div className="flex flex-wrap items-center gap-1.5 border-b border-gray-100 px-4 py-2 text-xs dark:border-gray-800">
            <b className="text-gray-700 dark:text-gray-200">Watching</b>
            {watching.length === 0 ? (
              <span className="text-gray-500 dark:text-gray-400">no device</span>
            ) : (
              watching.map((w) => (
                <span key={w.mac} title={w.mac} className="inline-flex items-center gap-1 rounded-full bg-success-500/15 px-2 py-0.5 text-success-700 dark:text-success-400">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-success-500" />
                  {name(w.mac)}
                  <span className="text-gray-500 dark:text-gray-400">since {time(w.since).slice(0, 8)}</span>
                </span>
              ))
            )}
          </div>
          <div className="flex items-center gap-2 px-4 pt-2 text-xs text-gray-500 dark:text-gray-400">
            <span>
              {shown.length} messages · newest first · ↓ from the server · ↑ from the app · tap one for its raw JSON
            </span>
            <label className="ml-auto flex cursor-pointer items-center gap-1">
              <input type="checkbox" checked={frequent} onChange={(e) => setFrequent(e.target.checked)} />
              live readings and device status
            </label>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 font-mono text-[11.5px]">
            {shown.length === 0 && <p className="py-4 text-center font-sans text-xs text-gray-500">No message yet: open a site to connect.</p>}
            {/* Newest first: what just happened is on top. */}
            {[...shown].reverse().map((e) => (
              <div key={e.seq} className="border-b border-gray-100 py-1.5 dark:border-gray-800">
                <button
                  type="button"
                  className="w-full cursor-pointer text-left"
                  aria-expanded={raw !== flipped.has(e.seq)}
                  onClick={() => flip(e.seq)}
                >
                  <div className="flex items-baseline gap-2">
                    <span className="shrink-0 text-gray-400">{time(e.t)}</span>
                    <span
                      className="shrink-0 text-gray-500 dark:text-gray-400"
                      title={e.dir === 'in' ? 'From the server' : e.dir === 'out' ? 'From the app' : 'The connection'}
                    >
                      {e.dir === 'in' ? '↓' : e.dir === 'out' ? '↑' : '·'}
                    </span>
                    <span className="shrink-0 font-semibold text-violet-700 dark:text-violet-300">{e.kind}</span>
                    <Key e={e} />
                  </div>
                  <div className="break-words text-gray-700 dark:text-gray-200">{gist(e, name)}</div>
                </button>
                {raw !== flipped.has(e.seq) && <RawView e={e} />}
              </div>
            ))}
          </div>
    </section>
  );
}
