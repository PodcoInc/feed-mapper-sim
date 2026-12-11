import { useEffect, type ReactNode } from 'react';

/**
 * Where a sheet sits, by the app frame's width (the layout's `@container/frame`): a phone, over the
 * bottom as before; a tablet (≥ 672 px of frame), a bottom sheet centred and at most 640 px wide; a
 * desktop (≥ 1152 px: room for the map's two columns of ≥ 240 px left of it), a panel on the right,
 * the whole height under the app's header, the map left of it in sight. `app-bar`: the page's bottom bar while it is open (floating buttons sit above it).
 */
export const DOCK_CLASS = [
  'app-bar fixed inset-x-0 bottom-0 z-30 mx-auto w-full max-w-xl',
  '@2xl/frame:max-w-[640px]',
  '@6xl/frame:inset-x-auto @6xl/frame:top-14 @6xl/frame:right-0 @6xl/frame:w-[480px] @6xl/frame:max-w-none',
].join(' ');

/**
 * The sheet itself inside the dock: the phone's rounded bottom sheet, or (desktop) the panel's whole
 * height with a left edge. Its own scroll stays inside (ScrollBody).
 */
export const SHEET_BOX = [
  'flex max-h-[calc(var(--app-h,100dvh)*0.85)] flex-col rounded-t-2xl border-t border-gray-200 bg-white shadow-[0_-8px_24px_rgba(16,24,40,0.14)] dark:border-gray-700 dark:bg-gray-900',
  '@2xl/frame:border-x',
  '@6xl/frame:h-full @6xl/frame:max-h-none @6xl/frame:rounded-none @6xl/frame:border-t-0 @6xl/frame:border-r-0 @6xl/frame:border-l @6xl/frame:shadow-[-8px_0_24px_rgba(16,24,40,0.10)]',
].join(' ');

/** The grip: a phone's only (a tablet's sheet and a desktop's panel are not dragged). */
export const GRIP_CLASS = 'mx-auto mb-2 h-1 w-10 rounded-full bg-gray-300 @2xl/frame:hidden dark:bg-gray-600';

/** Escape closes the sheet. */
export function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !ev.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
}

/** A sheet's place (DOCK_CLASS), with Escape to close it. */
export function SheetDock({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  useEscape(onClose);
  return <div className={DOCK_CLASS}>{children}</div>;
}

/**
 * Whether sheets open as the desktop's side panel now (the frame ≥ 1152 px wide, as @6xl/frame): then
 * the map makes room on its right and an opened card is scrolled into sight.
 */
export function sidePanelNow(): boolean {
  const f = document.querySelector<HTMLElement>('[data-app-frame]');
  return !!f && f.clientWidth >= 1152;
}
