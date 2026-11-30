/**
 * The colour of each channel, the same everywhere (and in the portal): ch1 / L1, ch2 / L2, ch3 / L3:
 * cyan, pink, purple.
 * Chosen apart from the colours that mean something here (orange: tails and warnings, green: fine,
 * red: wrong, brand blue: actions) and checked for colour-blind readers; a label always goes with it.
 */
export const CH_COLORS = ['#0891b2', '#e0458f', '#8b5cf6'];

/** Channel or conductor n (1-based). */
export const chColor = (n: number) => CH_COLORS[(n - 1 + CH_COLORS.length) % CH_COLORS.length];
