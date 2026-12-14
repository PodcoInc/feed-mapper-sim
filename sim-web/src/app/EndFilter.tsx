import { inputClass } from '../components/ui';
import { phasesShort } from './PhaseChip';

/** What an end filter keeps: a name containing the text (any case), and one number of phases (null: any). */
export interface EndFilterValue {
  q: string;
  phases: number | null;
}

/** Whether a cable end passes the filter (by its name and id, and its phases). */
export function passesEndFilter(f: EndFilterValue, e: { name: string; id: string; phases?: number | null }): boolean {
  const q = f.q.trim().toLowerCase();
  return (!q || `${e.name} ${e.id}`.toLowerCase().includes(q)) && (f.phases === null || e.phases === f.phases);
}

/**
 * Find a cable end in a long list (Install): a search box with a clear ✕, and a chip per kind of
 * cable when the site has more than one (1-phase, 3-phase…). `shown` of `total` under it.
 */
export function EndFilter({
  value,
  onChange,
  kinds,
  shown,
  total,
}: {
  value: EndFilterValue;
  onChange: (v: EndFilterValue) => void;
  kinds: number[];
  shown: number;
  total: number;
}) {
  return (
    <div className="mb-2 space-y-1.5">
      <div className="relative">
        <input className={`${inputClass} w-full pr-8`} placeholder="Search a cable end" value={value.q} onChange={(e) => onChange({ ...value, q: e.target.value })} />
        {value.q && (
          <button
            type="button"
            aria-label="Clear the search"
            onClick={() => onChange({ ...value, q: '' })}
            className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer px-1 text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white"
          >
            ✕
          </button>
        )}
      </div>
      {kinds.length > 1 && (
        <div className="flex flex-wrap gap-1.5 text-xs">
          {[null, ...kinds].map((k) => (
            <button
              key={k ?? 'all'}
              type="button"
              aria-pressed={value.phases === k}
              onClick={() => onChange({ ...value, phases: k })}
              className={[
                'cursor-pointer rounded-full border px-2.5 py-0.5',
                value.phases === k ? 'border-brand-500 bg-brand-500 text-white' : 'border-gray-300 text-gray-700 dark:border-gray-600 dark:text-gray-200',
              ].join(' ')}
            >
              {k === null ? 'All' : phasesShort(k)}
            </button>
          ))}
        </div>
      )}
      {(value.q || value.phases !== null) && (
        <p className="text-[11px] text-gray-600 dark:text-gray-300">
          {shown} of {total} shown
        </p>
      )}
    </div>
  );
}
