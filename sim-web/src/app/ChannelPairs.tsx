import { chColor } from './channels';

/**
 * Which head channel goes with which tail channel: a dot in each channel's colour beside its number,
 * the numbers in plain text so they read on any card ("● ch2 → ● ch2" for one channel, "● 1 → ● 1"
 * a pair for more).
 */
export function ChannelPairs({ pairs, className = '' }: { pairs: number[][]; className?: string }) {
  const one = pairs.length === 1;
  const ch = (n: number) => (
    <span className="inline-flex items-center gap-0.5">
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: chColor(n) }} />
      {one ? `ch${n}` : n}
    </span>
  );
  return (
    <span className={`flex shrink-0 flex-wrap gap-1 font-mono text-[11px] text-gray-700 dark:text-gray-200 ${className}`}>
      {pairs.map(([h, t]) => (
        <span key={h} className="inline-flex items-center gap-0.5 rounded bg-gray-100 px-1 dark:bg-white/10">
          {ch(h)}
          <span className="text-gray-400">→</span>
          {ch(t)}
        </span>
      ))}
    </span>
  );
}
