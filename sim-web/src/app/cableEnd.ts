/**
 * How a cable end is drawn, the same in the workspace, the app and the portal: a head has square
 * corners and a thick stripe on its left, a tail round corners and the stripe on its right, each on
 * a soft fill of its colour (brand blue, orange). One without a device is a grey dashed outline.
 */
export const endBox = (side: 'head' | 'tail') =>
  side === 'head'
    ? 'rounded-md border-[1.5px] border-l-[6px] border-brand-500 bg-[#eef1ff] dark:bg-brand-500/20'
    : 'rounded-2xl border-[1.5px] border-r-[6px] border-warning-500 bg-[#fff4e5] dark:bg-warning-500/20';

/**
 * Not installed: the thin edge dashed, the side's thick bar (head left, tail right) kept solid, so the
 * card reads as its side, whole, and only the edge says "no device yet".
 */
export const notInstalledEdge = (side: 'head' | 'tail') =>
  side === 'head' ? 'border-dashed [border-left-style:solid]' : 'border-dashed [border-right-style:solid]';

/** A cable end's name in a line of text: blue for a head, orange for a tail. */
export const sideText = (side: 'head' | 'tail') =>
  side === 'head' ? 'font-semibold text-brand-600 dark:text-brand-300' : 'font-semibold text-warning-600 dark:text-warning-400';

/** A cable end without a device: the same shape and stripe, on a plain card (no fill of its colour). */
export const idleBox = (side: 'head' | 'tail') =>
  side === 'head'
    ? 'rounded-md border border-l-[6px] border-gray-200 border-l-brand-500 bg-white dark:border-gray-700 dark:border-l-brand-500 dark:bg-gray-800/70'
    : 'rounded-2xl border border-r-[6px] border-gray-200 border-r-warning-500 bg-white dark:border-gray-700 dark:border-r-warning-500 dark:bg-gray-800/70';
