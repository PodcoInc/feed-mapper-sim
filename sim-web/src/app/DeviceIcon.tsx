/** A device's state on its icon: the dot at the corner (green online, amber low battery, grey offline). */
export type DeviceDot = 'online' | 'low' | 'offline';

const TILE = {
  head: 'bg-brand-100 text-brand-700 dark:bg-brand-500/25 dark:text-brand-300',
  tail: 'bg-warning-100 text-warning-700 dark:bg-warning-500/20 dark:text-warning-400',
  any: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-200',
  offline: 'bg-gray-200 text-gray-600 dark:bg-gray-700 dark:text-gray-300',
};
const DOT: Record<DeviceDot, string> = { online: 'bg-success-500', low: 'bg-warning-500', offline: 'bg-gray-400' };
const SIZE = {
  sm: { tile: 'size-6 rounded-md', glyph: 'size-4', dot: 'size-2.5 -right-0.5 -bottom-0.5 ring-[1.5px]' },
  md: { tile: 'size-11 rounded-xl', glyph: 'size-7', dot: 'size-3.5 -right-0.5 -bottom-0.5 ring-2' },
  lg: { tile: 'size-12 rounded-xl', glyph: 'size-8', dot: 'size-4 -right-0.5 -bottom-0.5 ring-2' },
};

/** The device glyph: a CT clamp meter, a box with an open clamp ring on top (not a cable end's mark). */
export function DeviceGlyph({ className = 'size-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {/* The clamp: a ring open at the top (its jaws), down to the box. */}
      <path d="M10.6 1.7A5.5 5.5 0 0 0 9.7 12" />
      <path d="M13.4 1.7A5.5 5.5 0 0 1 14.3 12" />
      {/* The box with its display and a button. */}
      <rect x="7" y="12" width="10" height="10.5" rx="1.8" />
      <rect x="9" y="14" width="6" height="2.8" rx="0.6" />
      <circle cx="12" cy="19.8" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

/**
 * A device as a tile: the glyph on its side's tint (head brand, tail orange; `any` neutral), solid
 * grey when offline, with its state's dot at the bottom-right corner.
 */
export function DeviceIcon({ side, dot, size = 'md' }: { side: 'head' | 'tail' | 'any'; dot?: DeviceDot; size?: keyof typeof SIZE }) {
  const s = SIZE[size];
  return (
    <span className={`relative inline-flex shrink-0 items-center justify-center ${s.tile} ${dot === 'offline' ? TILE.offline : TILE[side]}`} aria-hidden>
      <DeviceGlyph className={s.glyph} />
      {dot && <span className={`absolute rounded-full ring-white dark:ring-gray-900 ${s.dot} ${DOT[dot]}`} />}
    </span>
  );
}
