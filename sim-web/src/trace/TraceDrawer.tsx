import { useEffect, useMemo, useRef, useState } from 'react';
import type { TraceEntry } from '../api/types';
import { useSim } from '../context/SimContext';
import { Badge, Button, inputClass, type Tone } from '../components/ui';

/** Rows drawn at most; older ones stay in memory and come back with a narrower filter. */
const SHOWN = 500;

/** Kinds hidden by default: many a second, rarely what one looks for. */
const NOISY = new Set(['live', 'upload_chunk']);

const SOURCE_TONE: Record<TraceEntry['source'], Tone> = { device: 'brand', app: 'violet', sim: 'gray' };

export function time(t: string): string {
  const d = new Date(t);
  return `${d.toLocaleTimeString([], { hour12: false })}.${String(d.getMilliseconds()).padStart(3, '0')}`;
}

/** The message without its envelope, in one line. */
export function summary(e: TraceEntry): string {
  if (e.kind === 'device' && e.state) return `${e.state.state} · ${e.state.phase}${e.state.watched ? ' · watched' : ''}`;
  if (e.kind === 'upload_chunk') return `seq ${e.seq_no} · ${e.bytes} bytes`;
  if (e.msg) {
    const rest = Object.fromEntries(Object.entries(e.msg).filter(([k]) => !['type', 'id', 're', 'ts'].includes(k)));
    const s = JSON.stringify(rest);
    return s === '{}' ? '' : s;
  }
  // No answer at all (the sim-server could not reach mapper-server): said so, not "undefined".
  if (e.method && !e.status && e.kind === 'error') return `${e.method} ${e.path} → no answer (mapper-server not reachable)`;
  if (e.method) return `${e.method} ${e.path} → ${e.status}${e.ms !== undefined ? ` (${e.ms} ms)` : ''}`;
  return e.note ?? '';
}

export function arrow(e: TraceEntry): string {
  if (e.dir === 'out') return '→';
  if (e.dir === 'in') return '←';
  return '•';
}

/** Whether it went wrong: worth seeing among many. */
export function isProblem(e: TraceEntry): boolean {
  if (e.kind === 'error' || e.kind === 'upload_retry' || e.kind === 'capture_failed' || e.kind === 'capture_abort') return true;
  if (e.kind === 'closed' || e.kind === 'refused' || e.kind === 'ws_refused' || e.kind === 'fault' || e.kind === 'upload_timeout') return true;
  if (e.msg && e.msg.ok === false) return true;
  return (e.status ?? 0) >= 400;
}

/**
 * The message log at the bottom of every page: what each device and (later) each app user sent and
 * received, newest at the bottom. A row opens to its whole message.
 */
/** inset: where it starts on the left, so a sidebar does not cover it (e.g. lg:left-60). */
export function TraceDrawer({ inset = '' }: { inset?: string }) {
  const { entries, traceConnected, drawer, setDrawer, devices } = useSim();
  const [showNoisy, setShowNoisy] = useState(false);
  const [kind, setKind] = useState('');
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [openSeq, setOpenSeq] = useState<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);

  const filtered = useMemo(() => {
    const k = kind.trim().toLowerCase();
    const out = entries.filter(
      (e) =>
        (!drawer.device || (drawer.device.startsWith('user:') ? e.user === drawer.device.slice(5) : e.device === drawer.device)) &&
        (showNoisy || !NOISY.has(e.kind)) &&
        (!k || e.kind.toLowerCase().includes(k)) &&
        (!problemsOnly || isProblem(e)),
    );
    return out.slice(-SHOWN);
  }, [entries, drawer.device, showNoisy, kind, problemsOnly]);

  // Follow the newest unless the user scrolled up to read.
  useEffect(() => {
    const el = list.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [filtered, drawer.open]);

  const users = useMemo(() => [...new Set(entries.flatMap((e) => (e.user ? [e.user] : [])))].sort(), [entries]);

  const name = (mac?: string) => {
    if (!mac) return '';
    const name = devices.get(mac)?.name;
    return name ? `${name} (${mac.slice(-5)})` : mac;
  };

  return (
    <div data-sim-bottom-bar className={`fixed inset-x-0 bottom-0 z-30 ${inset}`}>
      <div className="border-t border-gray-200 bg-white shadow-[0_-4px_12px_rgba(0,0,0,0.06)] dark:border-gray-800 dark:bg-gray-900">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm">
        <button
          type="button"
          onClick={() => setDrawer({ open: !drawer.open })}
          className="flex cursor-pointer items-center gap-2 font-medium text-gray-800 dark:text-gray-100"
          aria-expanded={drawer.open}
        >
          <span className={['text-xs transition-transform', drawer.open ? 'rotate-90' : ''].join(' ')}>▶</span>
          Messages
        </button>
        <span
          className={['h-2 w-2 rounded-full', traceConnected ? 'bg-success-500' : 'bg-error-500'].join(' ')}
          title={traceConnected ? 'Connected to the sim-server' : 'Not connected to the sim-server'}
        />
        <span className="text-xs text-gray-500 dark:text-gray-400">{entries.length} kept</span>
        {drawer.open && (
          <>
            <select
              className={`${inputClass} ml-2`}
              value={drawer.device}
              onChange={(e) => setDrawer({ device: e.target.value })}
              aria-label="Device or app user"
            >
              <option value="">Everything</option>
              {users.map((u) => (
                <option key={u} value={`user:${u}`}>
                  app user {u}
                </option>
              ))}
              {[...devices.values()].map((d) => (
                <option key={d.mac} value={d.mac}>
                  {name(d.mac)}
                </option>
              ))}
            </select>
            <input
              className={`${inputClass} w-40`}
              placeholder="Kind, e.g. upload"
              value={kind}
              onChange={(e) => setKind(e.target.value)}
              aria-label="Message kind"
            />
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300">
              <input type="checkbox" checked={problemsOnly} onChange={(e) => setProblemsOnly(e.target.checked)} />
              Problems only
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300">
              <input type="checkbox" checked={showNoisy} onChange={(e) => setShowNoisy(e.target.checked)} />
              Show live and upload chunks
            </label>
            <span className="ml-auto text-xs text-gray-500 dark:text-gray-400">
              {filtered.length === SHOWN ? `last ${SHOWN} shown` : `${filtered.length} shown`}
            </span>
          </>
        )}
      </div>
      {drawer.open && (
        <div
          ref={list}
          onScroll={(e) => {
            const el = e.currentTarget;
            atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          }}
          className="h-[38vh] overflow-y-auto border-t border-gray-100 font-mono text-xs dark:border-gray-800"
        >
          {filtered.length === 0 && <p className="p-4 text-gray-500 dark:text-gray-400">No messages yet.</p>}
          {filtered.map((e) => {
            const open = openSeq === e.seq;
            const problem = isProblem(e);
            return (
              <div key={e.seq} className="border-b border-gray-100 dark:border-gray-800/70">
                <button
                  type="button"
                  onClick={() => setOpenSeq(open ? null : e.seq)}
                  className={[
                    'flex w-full cursor-pointer items-baseline gap-2 px-4 py-1 text-left hover:bg-gray-50 dark:hover:bg-white/[0.04]',
                    problem ? 'text-error-700 dark:text-error-300' : 'text-gray-700 dark:text-gray-300',
                  ].join(' ')}
                >
                  <span className="shrink-0 text-gray-400">{time(e.t)}</span>
                  <Badge tone={SOURCE_TONE[e.source]} className="shrink-0 !px-1.5 !py-0 font-sans">
                    {e.source}
                  </Badge>
                  <span className="w-44 shrink-0 truncate text-gray-500 dark:text-gray-400" title={e.device ?? e.user}>
                    {name(e.device) || (e.user ? `user ${e.user}` : '')}
                  </span>
                  <span className="w-3 shrink-0 text-center">{arrow(e)}</span>
                  <span className="w-36 shrink-0 truncate font-semibold">{e.kind}</span>
                  <span className="min-w-0 flex-1 truncate text-gray-500 dark:text-gray-400">{summary(e)}</span>
                </button>
                {open && <EntryDetail e={e} />}
              </div>
            );
          })}
        </div>
      )}
    </div>
    </div>
  );
}

export function EntryDetail({ e }: { e: TraceEntry }) {
  const text = JSON.stringify(e, null, 2);
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative bg-gray-50 px-4 py-2 dark:bg-gray-950">
      <Button
        variant="secondary"
        size="xs"
        className="absolute top-2 right-4 font-sans"
        onClick={() => {
          void navigator.clipboard.writeText(text).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1200);
          });
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </Button>
      <pre className="overflow-x-auto whitespace-pre text-gray-700 dark:text-gray-300">{text}</pre>
    </div>
  );
}
