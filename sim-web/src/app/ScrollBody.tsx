import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * A sheet's body that scrolls, saying so: its scrollbar always shown (macOS hides it until you
 * scroll), and while there is more below, a fade at the bottom with "▾ More below" (a tap scrolls).
 */
export function ScrollBody({ className = '', children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const check = useCallback(() => {
    const el = ref.current;
    if (el) setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 8);
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    check();
    // The content changes as it loads (charts, a result read again): check again then.
    const ro = new ResizeObserver(check);
    ro.observe(el);
    for (const c of Array.from(el.children)) ro.observe(c);
    const mo = new MutationObserver(check);
    mo.observe(el, { childList: true, subtree: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [check]);
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={ref} onScroll={check} className={`sheet-scroll min-h-0 flex-1 overflow-y-auto ${className}`}>
        {children}
      </div>
      {more && (
        <button
          type="button"
          onClick={() => ref.current?.scrollBy({ top: ref.current.clientHeight * 0.8, behavior: 'smooth' })}
          className="absolute inset-x-0 bottom-0 flex h-10 cursor-pointer items-end justify-center bg-gradient-to-t from-white via-white/85 to-transparent pb-1.5 text-xs font-semibold text-brand-600 dark:from-gray-900 dark:via-gray-900/85 dark:text-brand-400"
        >
          ▾ More below
        </button>
      )}
    </div>
  );
}
