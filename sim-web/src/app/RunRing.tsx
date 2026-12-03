import type { DeviceProgress, RunProgress, RunSummary } from '../api/app';
import { PHASE_COLOR, PHASES } from './phases';
import { useNow } from './UserBar';
import { deviceLabel } from './names';
import { runProblem } from './explain';
import { useSite } from './SiteLayout';

const ORDER: RunSummary['state'][] = ['queued', 'preparing', 'capturing', 'uploading', 'matching', 'done'];
const R = 44;
const LEN = 2 * Math.PI * R;
/** A quarter of the ring a phase, with a small gap between them. */
const GAP = 3;
const SEG = LEN / 4 - GAP;

/**
 * A run while it goes, as the app shows it: a ring counting down the capture, the four phases,
 * and one row per device with what it is doing (red with the reason when it has a problem).
 */
export function RunRing({ run, progress }: { run: RunSummary; progress: RunProgress | null }) {
  // The site's state: names each device "QA-H2 on CB-2".
  const { state } = useSite();
  const now = useNow(100);
  const at = ORDER.indexOf(run.state);
  const cap = progress?.capture;
  const capDone = cap ? Math.min(1, Math.max(0, (now - Date.parse(cap.started_at)) / cap.duration_ms)) : 0;
  const left = cap && run.state === 'capturing' ? Math.max(0, Math.ceil((cap.duration_ms * (1 - capDone)) / 1000)) : null;
  const devs = progress?.devices ?? [];
  const upPct = devs.length ? Math.round(devs.reduce((n, d) => n + (d.upload === 'done' ? 100 : d.upload_pct), 0) / devs.length) : 0;
  // How much of the phase going now is done: the capture's time, the uploads' bytes; the others
  // have no measure, so their part of the ring sweeps.
  const sweep = (now % 1400) / 1400;
  const part = (state: RunSummary['state']) => {
    const k = ORDER.indexOf(state);
    if (at > k) return 1;
    if (at < k) return 0;
    if (state === 'capturing') return cap ? capDone : sweep;
    if (state === 'uploading') return devs.length ? Math.max(upPct / 100, 0.05) : sweep;
    return sweep;
  };
  const phase = PHASES.find((p) => p.state === run.state);
  const detail =
    run.state === 'queued'
      ? `in the queue${(progress?.position ?? run.queue_position) ? ` · ${progress?.position ?? run.queue_position}` : ''}`
      : run.state === 'capturing' && left !== null
        ? `${left} s left`
        : run.state === 'uploading' && devs.length
          ? `${upPct}%`
          : '';
  return (
    <div>
      <div className="relative mx-auto my-2 h-48 w-48">
        {/* The four phases as four arcs, each in its colour: done ones full, the one going now filling. */}
        <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
          {PHASES.map((p, i) => {
            const off = -(i * (SEG + GAP));
            return (
              <g key={p.state}>
                {/* The track still to go: solid grey, no see-through colour. */}
                <circle cx="50" cy="50" r={R} fill="none" strokeWidth="8" className="stroke-gray-200 dark:stroke-gray-700" strokeDasharray={`${SEG} ${LEN}`} strokeDashoffset={off} />
                <circle
                  cx="50"
                  cy="50"
                  r={R}
                  fill="none"
                  strokeWidth="8"
                  stroke={PHASE_COLOR[p.state]}
                  strokeDasharray={`${SEG * part(p.state)} ${LEN}`}
                  strokeDashoffset={off}
                />
              </g>
            );
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <b className="text-xl" style={{ color: PHASE_COLOR[run.state] }}>
            {phase?.doing ?? (run.state === 'queued' ? 'Queued' : run.state)}
          </b>
          {detail && <span className="mt-0.5 text-2xl font-semibold text-gray-900 tabular-nums dark:text-white">{detail}</span>}
        </div>
      </div>
      <div className="mb-4 flex">
        {PHASES.map((p) => {
          const k = ORDER.indexOf(p.state);
          const done = at > k;
          const going = run.state === p.state;
          return (
            <span
              key={p.state}
              className={['flex-1 text-center text-xs', going ? 'font-semibold' : done ? '' : 'text-gray-400'].join(' ')}
              style={going || done ? { color: PHASE_COLOR[p.state] } : undefined}
            >
              {/* Each phase in its colour once reached; the one going now ringed. */}
              <span
                className={['mx-auto mb-1 block h-2.5 w-2.5 rounded-full', going || done ? '' : 'bg-gray-300 dark:bg-gray-700'].join(' ')}
                style={going || done ? { background: PHASE_COLOR[p.state], boxShadow: going ? `0 0 0 4px ${PHASE_COLOR[p.state]}33` : undefined } : undefined}
              />
              {p.label}
            </span>
          );
        })}
      </div>
      {progress && progress.devices.length > 0 && (
        <div className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white px-3 dark:divide-gray-800 dark:border-gray-800 dark:bg-gray-900">
          {progress.devices.map((d) => (
            <DeviceRow key={d.device_id} d={d} label={deviceLabel(state, d.device_id, d.name)} />
          ))}
        </div>
      )}
    </div>
  );
}

/** A device getting ready, in words ("sent" → "getting ready"). */
const PREPARE_WORDS: Record<string, string> = { sent: 'getting ready', retrying: 'getting ready, asked again', pending: 'waiting' };

function DeviceRow({ d, label }: { d: DeviceProgress; label: string }) {
  const bad = d.problem || [d.prepare, d.capture, d.upload].includes('failed');
  const what: { t: string; c: string; color?: string } =
    d.upload === 'done'
      ? { t: '✓ done', c: 'text-success-600 dark:text-success-400' }
      : d.upload === 'uploading'
        ? { t: `⬆ uploading ${d.upload_pct}%`, c: '', color: PHASE_COLOR.uploading }
        : d.capture === 'recording'
          ? { t: '⏺ recording', c: '', color: PHASE_COLOR.capturing }
          : d.capture === 'done'
            ? { t: '⬆ waiting to upload', c: 'text-gray-500' }
            : d.prepare === 'ok'
              ? { t: '✓ ready', c: 'text-gray-500' }
              : { t: `⏳ ${PREPARE_WORDS[d.prepare] ?? 'getting ready'}`, c: '', color: PHASE_COLOR.preparing };
  return (
    <div className="flex items-center gap-2 py-2 text-sm">
      <span className={['h-2 w-2 rounded-full', bad ? 'bg-error-500' : 'bg-success-500'].join(' ')} />
      <span className="truncate" title={d.device_id}>
        {label}
      </span>
      <span className="text-xs text-gray-400">{d.side}</span>
      <span className={['ml-auto text-xs', bad ? 'text-error-600 dark:text-error-400' : what.c].join(' ')} style={!bad && what.color ? { color: what.color } : undefined}>{bad ? <span title={d.problem ?? undefined}>✕ {runProblem(d.problem)}</span> : what.t}</span>
    </div>
  );
}
