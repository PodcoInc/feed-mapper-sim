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

/** What one CT reads (simdevice.Channel). */
export interface SimChannel {
  /** The signal source (line) it reads; empty: no current. */
  source: string;
  /** Off: about 0 A, the source kept (a breaker tripped). */
  current: boolean;
  /** A wrong CT ratio, or part of the current. */
  scale: number;
  /** Clamped the wrong way round. */
  invert: boolean;
  /** auto | no_match | inconclusive | match:MAC:chN */
  expect: string;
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
  channels: Three<SimChannel>;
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
  freq_hz: number;
  rms_a: number;
  phase_deg: number;
  harmonics: Harmonic[];
  load: SourceLoad;
}

export interface ListedSource extends SignalSource {
  /** Channels on it, "MAC:chN". */
  used_by: string[];
  warnings: string[];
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
