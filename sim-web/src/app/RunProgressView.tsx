import type { RunProgress, RunSummary } from '../api/app';
import { Badge, type Tone } from '../components/ui';
import { useNow } from './UserBar';

const STEPS: { state: RunSummary['state']; label: string }[] = [
  { state: 'preparing', label: 'Sync' },
  { state: 'capturing', label: 'Sample' },
  { state: 'uploading', label: 'Upload' },
  { state: 'matching', label: 'Compare' },
];

const ORDER: RunSummary['state'][] = ['queued', 'preparing', 'capturing', 'uploading', 'matching', 'done'];

export function stateTone(s: RunSummary['state']): Tone {
  if (s === 'done') return 'success';
  if (s === 'failed') return 'error';
  if (s === 'cancelled') return 'gray';
  if (s === 'queued') return 'warning';
  return 'brand';
}

function stepTone(v: string): Tone {
  if (v === 'ok' || v === 'done') return 'success';
  if (v === 'failed') return 'error';
  if (v === 'retrying') return 'warning';
  if (v === 'pending') return 'gray';
  return 'brand';
}

/** A run's progress as the run message gives it: the steps, then one row per device. */
export function RunProgressView({ run, progress }: { run: RunSummary; progress: RunProgress | null }) {
  const now = useNow(250);
  const at = ORDER.indexOf(run.state);
  const capturePct =
    progress?.capture && run.state === 'capturing'
      ? Math.min(100, Math.max(0, ((now - Date.parse(progress.capture.started_at)) / progress.capture.duration_ms) * 100))
      : null;
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={stateTone(run.state)}>{run.state}</Badge>
        {run.state === 'queued' && <span>position {progress?.position ?? run.queue_position ?? '?'} in the queue</span>}
        {run.failure_reason && <Badge tone="error">{run.failure_reason}</Badge>}
        <div className="ml-2 flex items-center gap-1">
          {STEPS.map((s, i) => {
            const k = ORDER.indexOf(s.state);
            const done = at > k || run.state === 'done';
            const current = run.state === s.state;
            return (
              <span key={s.state} className="flex items-center gap-1">
                {i > 0 && <span className="text-gray-300 dark:text-gray-600">→</span>}
                <span
                  className={[
                    'rounded px-1.5 py-0.5 text-xs',
                    current
                      ? 'bg-brand-500 text-white'
                      : done
                        ? 'bg-success-50 text-success-700 dark:bg-success-500/15 dark:text-success-400'
                        : 'text-gray-500 dark:text-gray-400',
                  ].join(' ')}
                >
                  {s.label}
                  {current && s.state === 'capturing' && capturePct !== null ? ` ${Math.round(capturePct)}%` : ''}
                </span>
              </span>
            );
          })}
        </div>
      </div>
      {progress && progress.devices.length > 0 && (
        <table className="text-xs">
          <thead>
            <tr className="text-left text-gray-500 dark:text-gray-400">
              <th className="pr-4 pb-1 font-medium">Device</th>
              <th className="pr-4 pb-1 font-medium">Side</th>
              <th className="pr-4 pb-1 font-medium">Prepare</th>
              <th className="pr-4 pb-1 font-medium">Capture</th>
              <th className="pr-4 pb-1 font-medium">Upload</th>
              <th className="pb-1 font-medium">Problem</th>
            </tr>
          </thead>
          <tbody>
            {progress.devices.map((d) => (
              <tr key={d.device_id}>
                <td className="pr-4 pb-1">
                  {d.name ?? d.device_id} <span className="text-gray-400">{d.name ? d.device_id.slice(-5) : ''}</span>
                </td>
                <td className="pr-4 pb-1">{d.side}</td>
                <td className="pr-4 pb-1">
                  <Badge tone={stepTone(d.prepare)}>{d.prepare}</Badge>
                </td>
                <td className="pr-4 pb-1">
                  <Badge tone={stepTone(d.capture)}>{d.capture}</Badge>
                </td>
                <td className="pr-4 pb-1">
                  <Badge tone={stepTone(d.upload)}>
                    {d.upload}
                    {d.upload === 'uploading' ? ` ${d.upload_pct}%` : ''}
                  </Badge>
                </td>
                <td className="pb-1 text-error-600 dark:text-error-400">{d.problem ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
