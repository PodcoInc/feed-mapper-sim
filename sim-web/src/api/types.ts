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

/** A simulated device (simdevice.Snapshot). */
export interface SimDevice {
  mac: string;
  label?: string;
  power: boolean;
  /** Current on channels 1–3. */
  current: [boolean, boolean, boolean];
  /** Conductor of channels 1–3: CTs on the same one read the same current. */
  conductors: [string, string, string];
  battery: number;
  /** Multiplies the conductor current this device reads. */
  scale: number;
  ppm: number;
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
}

export interface Me {
  name: string;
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
