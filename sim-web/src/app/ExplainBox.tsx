import type { DomainState } from '../api/app';
import type { Explained } from './explain';

/** A device in the words a field user knows it by: the cable ends it measures, else its name. */
export function deviceWords(state: DomainState | null | undefined) {
  return (mac: string) => {
    const ends = (state?.cable_ends ?? []).filter((c) => c.device_id === mac).map((c) => c.name);
    if (ends.length) return `the device on ${ends.join(' / ')}`;
    const name = state?.devices.find((x) => x.device_id === mac)?.name;
    return name ?? `device …${mac.slice(-5)}`;
  };
}

/**
 * What happened and what to do, in plain words; the server's code and detail fold away under
 * "Details" for whoever looks into it. As the portal's (feed-mapper-portal src/components/ui/ExplainBox.tsx).
 */
export function Explain({ x, code, detail, more, tone = 'error' }: { x: Explained; code?: string | null; detail?: unknown; more?: string; tone?: 'error' | 'plain' }) {
  return (
    <div className="text-sm">
      <b className={tone === 'error' ? 'text-error-700 dark:text-error-400' : 'text-gray-800 dark:text-gray-100'}>{x.title}</b>
      {x.why && <p className="mt-0.5 text-gray-600 dark:text-gray-300">{x.why}</p>}
      <p className="mt-1.5 flex gap-1.5 text-gray-800 dark:text-gray-100">
        <span className="shrink-0 font-semibold text-brand-600 dark:text-brand-300">Next</span>
        <span>{x.next}</span>
      </p>
      {/* Only a code: a few characters, shown as they are. */}
      {code && !more && detail == null && <div className="mt-1.5 font-mono text-[11px] text-gray-400 dark:text-gray-500">{code}</div>}
      {(more || detail != null) && (
        <details className="mt-2 text-xs text-gray-500 dark:text-gray-400">
          <summary className="cursor-pointer select-none">Details</summary>
          {code && <div className="mt-1 font-mono">{code}</div>}
          {more && <p className="mt-1">{more}</p>}
          {detail != null && <pre className="mt-1 overflow-x-auto font-mono whitespace-pre-wrap">{JSON.stringify(detail, null, 2)}</pre>}
        </details>
      )}
    </div>
  );
}
