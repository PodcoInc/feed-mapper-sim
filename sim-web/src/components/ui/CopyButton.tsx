import { useEffect, useState, type MouseEvent } from 'react';

/**
 * Kept the same as the portal's CopyButton (feed-mapper-portal src/components/ui/CopyButton.tsx).
 * Copies `text`; for pages served over plain http, where the clipboard API is missing. */
async function copy(text: string) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  const el = document.createElement('textarea');
  el.value = text;
  el.style.position = 'fixed';
  el.style.opacity = '0';
  document.body.appendChild(el);
  el.select();
  document.execCommand('copy');
  el.remove();
}

/** A small icon button that copies `text` and shows a tick for a moment. Its click stays its own: a row it sits in is not clicked. */
export function CopyButton({ text, label = 'Copy', className = '' }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(t);
  }, [done]);
  const onClick = async (e: MouseEvent) => {
    e.stopPropagation();
    try {
      await copy(text);
      setDone(true);
    } catch {
      // Nothing to show: the tick does not appear.
    }
  };
  return (
    <button
      type="button"
      onClick={onClick}
      title={done ? 'Copied' : `${label}: ${text}`}
      aria-label={done ? 'Copied' : label}
      className={[
        'inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md',
        done
          ? 'text-success-700 dark:text-success-400'
          : 'text-gray-500 hover:bg-gray-100 hover:text-gray-800 dark:text-gray-400 dark:hover:bg-white/[0.08] dark:hover:text-gray-100',
        className,
      ].join(' ')}
    >
      {done ? (
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M3 8.5l3 3 7-7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : (
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
          <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
          <path d="M10.5 5.5V4a1.5 1.5 0 00-1.5-1.5H4A1.5 1.5 0 002.5 4v5A1.5 1.5 0 004 10.5h1.5" />
        </svg>
      )}
    </button>
  );
}
