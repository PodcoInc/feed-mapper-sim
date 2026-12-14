/**
 * Under this a channel carries no usable current, in amps: the engine's min_amps default
 * (mapper-server run/engine.rs), so the app's own checks agree with what a run can match.
 * A run's own threshold, when it has one, is thresholds.min_amps.
 */
export const MIN_CURRENT_A = 0.5;

/** Two decimals under 1 A, so a reading under the threshold never rounds up to it ("0.47 A", not "0.5 A" beside "No current"). */
export const ampsText = (a: number): string => (Math.abs(a) < 1 ? a.toFixed(2) : a.toFixed(1));
