import type { ReactNode } from 'react';

/** A numbered group of settings on an editing page (Signal sources, Devices). */
export function Section({ n, title, right, children }: { n: number; title: ReactNode; right?: ReactNode; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-gray-200 p-3 dark:border-gray-800">
      <div className="mb-2.5 flex flex-wrap items-center gap-2">
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand-500 text-[11px] font-semibold text-white">{n}</span>
        <span className="text-sm font-semibold">{title}</span>
        {right && <span className="ml-auto flex items-center gap-2">{right}</span>}
      </div>
      {children}
    </div>
  );
}
