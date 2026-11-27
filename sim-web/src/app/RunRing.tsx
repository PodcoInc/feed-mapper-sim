import type { DeviceProgress, RunProgress, RunSummary } from '../api/app';
import { useNow } from './UserBar';

const PHASES: { state: RunSummary['state']; label: string }[] = [
  { state: 'preparing', label: 'Sync' },
  { state: 'capturing', label: 'Sample' },
  { state: 'uploading', label: 'Upload' },
  { state: 'matching', label: 'Compare' },
];
const ORDER: RunSummary['state'][] = ['queued', 'preparing', 'capturing', 'uploading', 'matching', 'done'];
const R = 44;
const LEN = 2 * Math.PI * R;

/**
 * A run while it goes, as the app shows it: a ring counting down the capture, the four phases,
 * and one row per device with what it is doing (red with the reason when it has a problem).
 */
export function RunRing({ run, progress }: { run: RunSummary; progress: RunProgress | null }) {
  const now = useNow(250);
  const at = ORDER.indexOf(run.state);
  const cap = progress?.capture;
  const capDone = cap ? Math.min(1, Math.max(0, (now - Date.parse(cap.started_at)) / cap.duration_ms)) : 0;
  const frac = run.state === 'capturing' ? capDone : at > ORDER.indexOf('capturing') ? 1 : 0;
  const left = cap && run.state === 'capturing' ? Math.max(0, Math.ceil((cap.duration_ms * (1 - capDone)) / 1000)) : null;
  const words: Partial<Record<RunSummary['state'], string>> = {
    queued: `in the queue${progress?.position ?? run.queue_position ? ` · ${progress?.position ?? run.queue_position}` : ''}`,
    preparing: 'getting ready',
    capturing: 'recording',
    uploading: 'uploading',
    matching: 'comparing',
  };
  return (
    <div>
      <div className="relative mx-auto my-2 h-44 w-44">
        <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
          <circle cx="50" cy="50" r={R} fill="none" strokeWidth="8" className="stroke-gray-200 dark:stroke-gray-800" />
          <circle
            cx="50"
            cy="50"
            r={R}
            fill="none"
            strokeWidth="8"
            strokeLinecap="round"
            className="stroke-brand-500 transition-[stroke-dashoffset] duration-300"
            strokeDasharray={LEN}
            strokeDashoffset={LEN * (1 - frac)}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <b className="text-4xl text-gray-900 dark:text-white">{left ?? (run.state === 'queued' ? '…' : '')}</b>
          <span className="text-xs text-gray-500 dark:text-gray-400">{words[run.state] ?? run.state}</span>
        </div>
      </div>
      <div className="mb-4 flex">
        {PHASES.map((p) => {
          const k = ORDER.indexOf(p.state);
          const done = at > k;
          const now = run.state === p.state;
          return (
            <span key={p.state} className={['flex-1 text-center text-xs', done ? 'text-success-600 dark:text-success-400' : now ? 'font-semibold text-brand-600 dark:text-brand-400' : 'text-gray-400'].join(' ')}>
              <span
                className={[
                  'mx-auto mb-1 block h-2.5 w-2.5 rounded-full',
                  done ? 'bg-success-500' : now ? 'bg-brand-500 ring-4 ring-brand-500/20' : 'bg-gray-300 dark:bg-gray-700',
                ].join(' ')}
              />
              {p.label}
            </span>
          );
        })}
      </div>
      {progress && progress.devices.length > 0 && (
        <div className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white px-3 dark:divide-gray-800 dark:border-gray-800 dark:bg-gray-900">
          {progress.devices.map((d) => (
            <DeviceRow key={d.device_id} d={d} />
          ))}
        </div>
      )}
    </div>
  );
}

function DeviceRow({ d }: { d: DeviceProgress }) {
  const bad = d.problem || [d.prepare, d.capture, d.upload].includes('failed');
  const what =
    d.upload === 'done'
      ? { t: '✓ done', c: 'text-success-600 dark:text-success-400' }
      : d.upload === 'uploading'
        ? { t: `⬆ uploading ${d.upload_pct}%`, c: 'text-brand-600 dark:text-brand-400' }
        : d.capture === 'recording'
          ? { t: '⏺ recording', c: 'text-brand-600 dark:text-brand-400' }
          : d.capture === 'done'
            ? { t: '⬆ waiting to upload', c: 'text-gray-500' }
            : d.prepare === 'ok'
              ? { t: '✓ ready', c: 'text-gray-500' }
              : { t: `⏳ ${d.prepare}`, c: 'text-gray-500' };
  return (
    <div className="flex items-center gap-2 py-2 text-sm">
      <span className={['h-2 w-2 rounded-full', bad ? 'bg-error-500' : 'bg-success-500'].join(' ')} />
      <span className="truncate">{d.name ?? d.device_id}</span>
      <span className="text-xs text-gray-400">{d.side}</span>
      <span className={['ml-auto text-xs', bad ? 'text-error-600 dark:text-error-400' : what.c].join(' ')}>{bad ? `✕ ${d.problem ?? 'failed'}` : what.t}</span>
    </div>
  );
}
