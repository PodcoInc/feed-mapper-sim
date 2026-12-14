/**
 * The colour of each channel, the same everywhere (and in the portal). Chosen apart from the colours
 * that mean something here and checked for colour-blind readers; a label always goes with it.
 */
export const CH_COLORS = ['#0891b2', '#e0458f', '#8b5cf6'];

/** Channel or conductor n (1-based). */
export const chColor = (n: number) => CH_COLORS[(n - 1 + CH_COLORS.length) % CH_COLORS.length];
