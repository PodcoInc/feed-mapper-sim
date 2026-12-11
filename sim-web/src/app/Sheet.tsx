import type { ReactNode } from 'react';
import { ScrollBody } from './ScrollBody';
import { GRIP_CLASS, useEscape } from './SheetDock';

/**
 * A sheet over the page's bottom (no dim backdrop: the page stays as it is behind it), with a grip,
 * its title, × to close, and a body that scrolls. `full`: nearly the screen's height (a form, a list
 * of devices). A page bar inside it (`app-bar`, fixed at the bottom) sits on the sheet's bottom.
 */
export function Sheet({ title, extra, onClose, full, children }: { title: ReactNode; extra?: ReactNode; onClose: () => void; full?: boolean; children: ReactNode }) {
  useEscape(onClose);
  return (
    <div
      role="dialog"
      aria-label={typeof title === 'string' ? title : undefined}
      className={[
        'fixed inset-x-0 bottom-0 z-30 mx-auto flex w-full max-w-xl flex-col rounded-t-2xl border border-gray-200 bg-white shadow-[0_-8px_30px_rgba(0,0,0,0.12)] dark:border-gray-700 dark:bg-gray-900',
        // --app-h: the app's height (the phone frame's on a wide screen, else the window's).
        full ? 'top-[calc(var(--app-h,100dvh)*0.05)]' : 'max-h-[calc(var(--app-h,100dvh)*0.86)]',
        // A tablet: centred, at most 640 px; a desktop (≥ 1152 px frame): the right-hand panel, the whole height under the header (SheetDock).
        '@2xl/frame:max-w-[640px]',
        '@6xl/frame:inset-x-auto @6xl/frame:top-14 @6xl/frame:right-0 @6xl/frame:w-[480px] @6xl/frame:max-w-none @6xl/frame:max-h-none @6xl/frame:rounded-none @6xl/frame:border-y-0 @6xl/frame:border-r-0 @6xl/frame:shadow-[-8px_0_24px_rgba(16,24,40,0.10)]',
      ].join(' ')}
    >
      <div className="shrink-0 border-b border-gray-100 px-4 pt-2 pb-2 dark:border-gray-800">
        <div className={GRIP_CLASS} />
        <div className="flex items-center gap-2">
          <b className="min-w-0 truncate text-lg text-gray-900 dark:text-white">{title}</b>
          {extra}
          <button type="button" aria-label="Close" onClick={onClose} className="ml-auto cursor-pointer px-1 text-2xl leading-none text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white">
            ×
          </button>
        </div>
      </div>
      <ScrollBody className="px-4 pt-3 pb-32">{children}</ScrollBody>
    </div>
  );
}
