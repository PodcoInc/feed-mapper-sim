import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';

/** The sticky line under the top bar (lg:top-20) and the gap kept above the Messages bar, px. */
const STICK = 80;
const GAP = 12;

/**
 * The list column of a master-detail page (Sites, Sources, Devices, App users): its head (the search
 * box) stays put and only the list scrolls. From lg it is kept in view beside the detail (sticky
 * under the top bar) and reaches down to just above the Messages bar (folded or open), measured as
 * the page moves, so no row hides under it; the detail scrolls with the page. Narrower, it is capped
 * and scrolls too. `scrollRef`: the scrolling element (positioned: a row's offsetTop is measured in it).
 */
export function ScrollList({ head, children, scrollRef }: { head?: ReactNode; children: ReactNode; scrollRef?: Ref<HTMLDivElement> }) {
  const box = useRef<HTMLDivElement>(null);
  const [max, setMax] = useState<number | null>(null);
  const fit = () => {
    const el = box.current;
    if (!el || !window.matchMedia('(min-width: 1024px)').matches) return setMax(null);
    const bar = document.querySelector<HTMLElement>('[data-sim-bottom-bar]');
    const bottom = bar ? bar.getBoundingClientRect().top : window.innerHeight;
    setMax(Math.max(160, Math.floor(bottom - GAP - Math.max(el.getBoundingClientRect().top, STICK))));
  };
  useLayoutEffect(fit);
  useEffect(() => {
    window.addEventListener('scroll', fit, { passive: true });
    window.addEventListener('resize', fit);
    // The Messages bar opens and folds: follow its height.
    const bar = document.querySelector<HTMLElement>('[data-sim-bottom-bar]');
    const ro = bar ? new ResizeObserver(fit) : null;
    if (bar) ro!.observe(bar);
    return () => {
      window.removeEventListener('scroll', fit);
      window.removeEventListener('resize', fit);
      ro?.disconnect();
    };
  }, []);
  return (
    <div
      ref={box}
      style={max !== null ? { maxHeight: max } : undefined}
      className="flex max-h-[45vh] flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white lg:sticky lg:top-20 dark:border-gray-800 dark:bg-gray-900"
    >
      {head && <div className="shrink-0 border-b border-gray-100 dark:border-gray-800">{head}</div>}
      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {children}
      </div>
    </div>
  );
}
