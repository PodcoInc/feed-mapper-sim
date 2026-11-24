// What the sim-server's /sim/v1 returns (sim-server/internal/...).

export type DeviceState = 'off' | 'joining' | 'awaiting_approval' | 'rejected' | 'connecting' | 'online';
export type DevicePhase = 'idle' | 'prepared' | 'capturing' | 'uploading';

export interface DeviceStats {
  ct_configs: number;
  prepares: number;
  captures: number;
  aborts: number;
  uploads_sent: number;
  upload_ok: number;
  upload_retry: number;
  identifies: number;
  watches: number;
  reconnects: number;
  server_errors: number;
}

/** A wire a CT is on: wire 1–3 (L1–L3) of a site's cable end (simdevice.Clamp). */
export interface Clamp {
  site: string;
  cable_end: string;
  wire: number;
}

/** A device's own measurement error (simdevice.Errors). */
export interface SimErrors {
  clock_ppm: number;
  gain_err_pct: [number, number, number];
  phase_err_deg: [number, number, number];
  offset_a: [number, number, number];
  noise_a: number;
}

export type Three<T> = [T, T, T];

/** A simulated device (devices.View). */
export interface SimDevice {
  mac: string;
  label?: string;
  power: boolean;
  /** What each CT is actually on (null: nothing). */
  clamps: Three<Clamp | null>;
  /** What the app's assignment says each channel is on. */
  assigned: Three<Clamp | null>;
  errors: SimErrors;
  battery: number;
  has_token: boolean;
  state: DeviceState;
  phase: DevicePhase;
  watched: boolean;
  watch_cycles?: number;
  /** Whether it applied the last ct_config; missing before the first. */
  ct_config_ok?: boolean;
  faults: string[];
  pending_uploads: number;
  stats: DeviceStats;
  last_error?: string;
  /** Settings that contradict each other, or are likely not meant. */
  warnings?: string[];
}

export interface Harmonic {
  order: number;
  pct: number;
  phase_deg: number;
}

export interface SourceLoad {
  kind: 'constant' | 'random' | 'steps';
  slot_ms?: number;
  min_pct?: number;
  max_pct?: number;
  seed?: number;
  period_s?: number;
  steps?: { at_s: number; pct: number }[];
}

/** A signal source: one line's current (sources.Source). */
export interface SignalSource {
  name: string;
  /** Off: a tripped breaker; every wire on it reads nothing. */
  on: boolean;
  freq_hz: number;
  rms_a: number;
  phase_deg: number;
  harmonics: Harmonic[];
  load: SourceLoad;
}

export interface ListedSource extends SignalSource {
  /** Wires carrying it, "SITE: CABLE-END L1". */
  used_by: string[];
  warnings: string[];
  /** Other sources with the same parameters: a run cannot tell them apart. */
  twins: string[];
}

export interface SourcePreview {
  from_us: number;
  ms: number;
  wave_hz: number;
  /** Amps at wave_hz over the first 200 ms at most. */
  wave: number[];
  /** RMS amps of each cycle over the whole stretch. */
  rms: number[];
}

export interface Me {
  /** The signed-in tester; null when sign-in is on and nobody is signed in. */
  name: string | null;
  auth: 'on' | 'off';
  /** mapper-server's address. */
  target: string;
  /** The portal, for links to it. */
  portal_url: string;
}

/** One entry of the message log (trace.Entry). */
export interface TraceEntry {
  seq: number;
  t: string;
  source: 'device' | 'app' | 'sim';
  device?: string;
  user?: string;
  /** in: to the device (or app); out: from it; conn: a connection event. */
  dir?: 'in' | 'out' | 'conn';
  kind: string;
  method?: string;
  path?: string;
  status?: number;
  ms?: number;
  msg?: Record<string, unknown>;
  req?: unknown;
  res?: unknown;
  bytes?: number;
  seq_no?: number;
  note?: string;
  /** source sim, kind device: the device's snapshot. */
  state?: SimDevice;
}

export interface ErrorBody {
  error: { code: string; message: string };
}

/** An app user the simulator acts as; the token itself never reaches the browser. */
export interface AppUser {
  id: string;
  name: string;
  ttl_s?: number;
  auto_renew?: boolean;
  token: {
    expires_at: string;
    /** null: every domain. */
    domains: string[] | null;
    /** sites: the sites the user is a member of; all; list: given. */
    scope: 'sites' | 'all' | 'list';
    auto_renew: boolean;
  } | null;
}

export interface SiteCableEnd {
  external_id: string;
  name: string;
  side?: 'head' | 'tail' | '';
  phases: 1 | 3;
  /** The simulator's: one per phase (L1, L2, L3). */
  wires?: Wire[];
}

/** A conductor of a cable end: the source it carries and what this end alone adds. */
export interface Wire {
  source: string;
  scale?: number;
  invert?: boolean;
  noise_a?: number;
  delay_us?: number;
}

/** A site of the app's backend (the sim-server). */
export interface Site {
  external_id: string;
  name: string;
  members: string[];
  cable_ends: SiteCableEnd[];
  created_at: string;
}

/** Whether mapper-server has the site's domain yet. */
export interface SiteDomain {
  exists: boolean;
  name?: string;
  config_version?: number;
  devices: number;
}

/** A cable end as mapper-server shows it (the verdict's copy). */
export interface VerdictEnd {
  id: string;
  side: 'head' | 'tail';
  device_id: string;
  external_id: string;
  name: string;
  user?: { id: string; name?: string };
}

export type VerdictKind = 'wrong' | 'missed' | 'undecided' | 'unexpected' | 'correct' | 'unknown';

/** The simulator's verdict on one tail end. */
export interface EndVerdict {
  cable_end: VerdictEnd;
  expected: { kind: 'match' | 'no_match' | 'inconclusive' | 'unknown'; head?: VerdictEnd; pairs?: [number, number][]; why: string };
  outcome: string;
  reason: string | null;
  matched_end: VerdictEnd | null;
  pairs?: [number, number][];
  verdict: VerdictKind;
  channel_ok?: boolean;
  note: string;
}

export interface RunVerdict {
  run_id: string;
  domain: string;
  user: { id: string; name?: string };
  state: string;
  queued_at: string;
  failure_reason?: string | null;
  counts: Record<VerdictKind, number>;
  ends: EndVerdict[];
}

export interface VerdictSummary {
  run_id: string;
  user: { id: string; name?: string };
  state: string;
  queued_at: string;
  tail_device_ids: string[];
  failure_reason?: string | null;
  counts?: Record<VerdictKind, number>;
  error?: string;
}

