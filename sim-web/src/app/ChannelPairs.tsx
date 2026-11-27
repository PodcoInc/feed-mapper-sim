import { chColor } from './channels';

/**
 * Which head channel goes with which tail channel, each number in its channel's colour: "ch1→ch1"
 * for one channel, "1→1 2→2 3→3" for more.
 */
export function ChannelPairs({ pairs, className = '' }: { pairs: number[][]; className?: string }) {
  const one = pairs.length === 1;
  return (
    <span className={`flex shrink-0 gap-1.5 font-mono text-[11px] ${className}`}>
      {pairs.map(([h, t]) => (
        <span key={h} className="rounded bg-gray-100 px-1 dark:bg-gray-900/70">
          <span style={{ color: chColor(h) }}>{one ? `ch${h}` : h}</span>
          <span className="text-gray-400">→</span>
          <span style={{ color: chColor(t) }}>{one ? `ch${t}` : t}</span>
        </span>
      ))}
    </span>
  );
}
