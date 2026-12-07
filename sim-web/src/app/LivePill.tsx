import type { ReactNode } from 'react';

/**
 * Kept the same as the portal's LivePill (feed-mapper-portal src/components/ui/LivePill.tsx).
 * A site's one state pill in a header: a green dot and its word ("Live"; the simulator says "On the portal").
 */
export function LivePill({ children = 'Live', title }: { children?: ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-success-50 px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap text-success-700 dark:bg-success-500/15 dark:text-success-400"
    >
      <span className="size-1.5 rounded-full bg-success-500" aria-hidden />
      {children}
    </span>
  );
}
