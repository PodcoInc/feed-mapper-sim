/**
 * Under this a channel carries no usable current, in amps: the engine's min_amps default
 * (mapper-server run/engine.rs), so the app's own checks agree with what a run can match
 * (user 2026-12-11; was 2 A). A run's own threshold, when it has one, is thresholds.min_amps.
 */
export const MIN_CURRENT_A = 0.5;
