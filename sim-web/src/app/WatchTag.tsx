/**
 * That the device's watch is on (`watched`, whoever started it): green while readings come, amber
 * while a run pauses it. `small`: on a drawn device or card.
 */
export function WatchTag({ state = 'watching', small }: { state?: 'watching' | 'paused'; small?: boolean }) {
  const [label, dot, tone] =
    state === 'paused'
      ? ['Paused', 'bg-warning-500', 'bg-warning-500/15 text-warning-700 dark:text-warning-400']
      : ['Watching', 'bg-success-500 animate-pulse', 'bg-success-500/15 text-success-700 dark:text-success-400'];
  return (
    <span
      title={
        state === 'paused'
          ? 'Its watch is on, paused while a run uses the device'
          : 'Its current is being watched: the device sends a reading about every second. Anyone may stop it.'
      }
      className={['inline-flex shrink-0 items-center gap-1 rounded-full font-semibold tracking-wide uppercase', small ? 'px-1.5 text-[9.5px]' : 'px-2 py-0.5 text-[11px]', tone].join(' ')}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {label}
    </span>
  );
}
