/**
 * Under this a channel carries no usable current, in amps: the engine's min_amps default
 * (mapper-server run/engine.rs), so the app's own checks agree with what a run can match
 * (user 2026-12-11; was 2 A). A run's own threshold, when it has one, is thresholds.min_amps.
 */
export const MIN_CURRENT_A = 0.5;

/**
 * A reading in amps for the cards and lists: two decimals under 1 A, so one under the threshold never
 * rounds up to it ("0.47 A", not "0.5 A" beside "No current"; full-3 #6), else one.
 */
export const ampsText = (a: number): string => (Math.abs(a) < 1 ? a.toFixed(2) : a.toFixed(1));
