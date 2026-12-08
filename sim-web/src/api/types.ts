// What the sim-server's /sim/v1 returns (sim-server/internal/...).

/** refused: the server would not let one more device wait for approval from its address (it tries again in 30 s). */
export type DeviceState = 'off' | 'joining' | 'awaiting_approval' | 'rejected' | 'refused' | 'connecting' | 'online' | 'offline';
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

/** Where a CT is: slot 1–3 (L1–L3) of a terminal on a site (simdevice.Clamp). */
export interface Clamp {
  site: string;
  terminal: string;
  slot: number;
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
  /** Its name on mapper-server, given in the portal when it is approved (and renamed there); absent until then. */
  name?: string;
  power: boolean;
  /** What each CT is actually on (null: nothing). */
  clamps: Three<Clamp | null>;
  /** What the app's assignment says each channel is on. */
  assigned: Three<Clamp | null>;
  /**
   * Install's wiring (simulator only): the slot each port reads on that terminal, 0 = not used; the
   * next saved assignment there applies it. Absent: in order.
   */
  wiring?: { site: string; terminal: string; slots: [number, number, number] } | null;
  errors: SimErrors;
  battery: number;
  has_token: boolean;
  state: DeviceState;
  phase: DevicePhase;
  watched: boolean;
  watch_cycles?: number;
  /** Whether it applied the last ct_config; missing before the first. */
  ct_config_ok?: boolean;
  /** Queued faults, each used at the next message it concerns; delay_s: a late one's. */
  faults: { kind: string; delay_s?: number }[];
  pending_uploads: number;
  stats: DeviceStats;
  last_error?: string;
  /** Settings that contradict each other, or are likely not meant. */
  warnings?: string[];
  /** Dropped and staying off the network: until `until`, or (no until) until reconnected. */
  offline?: { until?: string };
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

/** A signal source: a template of a line's current (sources.Source). Lines are its instances on sites. */
export interface SignalSource {
  name: string;
  /** 3: conductors L1–L3 at phase_deg, +120°, +240°. */
  phases: 1 | 3;
  /** Three-phase: each phase's load wanders on its own up to ± this % around the shared load; 0: one load exactly. */
  imbalance_pct?: number;
  /** Three-phase: each phase's own harmonics (L1, L2, L3); null: harmonics on every phase. */
  phase_harmonics?: Harmonic[][] | null;
  /** Three-phase: each phase's own load (L1, L2, L3); null: load on every phase, with imbalance_pct. */
  phase_loads?: SourceLoad[] | null;
  freq_hz: number;
  rms_a: number;
  phase_deg: number;
  harmonics: Harmonic[];
  load: SourceLoad;
}

export interface ListedSource extends SignalSource {
  /** Its instances, "SITE: Feeder A #1". */
  used_by: string[];
  warnings: string[];
}

/** Every source's RMS over a stretch (GET /sources/trend). */
export interface SourcesTrend {
  from_us: number;
  step_ms: number;
  /** rms: one list per conductor. */
  sources: { name: string; seed: number; rms: number[][] }[];
}

/** A stretch of an instance's current, one entry per conductor. */
export interface SourcePreview {
  from_us: number;
  ms: number;
  wave_hz: number;
  lines: {
    /** Amps at wave_hz over the first 200 ms at most. */
    wave: number[];
    /** RMS amps of each cycle over the whole stretch. */
    rms: number[];
  }[];
}

export interface Me {
  /** The signed-in tester; null when sign-in is on and nobody is signed in. */
  name: string | null;
  auth: 'on' | 'off';
  /** mapper-server's address. */
  target: string;
  /** The portal, for links to it. */
  portal_url: string;
  /** Whether mapper-server answered the sim-server's last probe (every 10 s). */
  target_ok?: boolean;
  /** Since when it has not answered. */
  target_down_since?: string;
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
    auto_renew: boolean;
    /** The last automatic renewal failed (it is tried again). */
    renew_error?: string;
  } | null;
}

/** Where a cable starts (head) or ends (tail), as it really is on the site: the simulator's. Its id is the cable end external id the app is offered. */
export interface Terminal {
  id: string;
  name: string;
  side: 'head' | 'tail';
  channels: 1 | 2 | 3;
  /**
   * Its phases, read only (the sim-server's): phases_override if set, else the phases of the source on
   * its first wired slot, else its channels. The partner's record the app installs by.
   */
  phases?: 1 | 2 | 3;
  /** Set by hand (e.g. a single-phase tap off a 3-phase line = 1); absent: from the wiring. */
  phases_override?: 1 | 2 | 3;
  /** One per channel: L1, L2, L3. */
  slots: Slot[];
  x: number;
  y: number;
}

/** A conductor of a terminal: the line it carries and what this end alone adds. */
export interface Slot {
  /** '': nothing. */
  instance: string;
  /** Of a three-phase instance: 1–3. */
  conductor?: number;
  scale?: number;
  invert?: boolean;
  noise_a?: number;
  delay_us?: number;
}

/** One line on a site: a signal source with a seed of its own. */
export interface Instance {
  id: string;
  source: string;
  /** Source #n. */
  n: number;
  seed: number;
  /** Off: the line's breaker tripped. */
  on: boolean;
  color: string;
  x: number;
  y: number;
}

/** A conductor of an instance (sites.Line). */
export interface Line {
  /** SITE/instance/conductor. */
  key: string;
  /** "Feeder A #1", with " L2" on a three-phase one. */
  name: string;
  on: boolean;
}

export interface Expected {
  kind: 'match' | 'no_match' | 'inconclusive' | 'unknown';
  head?: VerdictEnd;
  pairs?: [number, number][];
  why: string;
  /** Cannot be told apart: the heads (terminal ids) with the same current. */
  alike?: string[];
  /** Cannot tell is right too: its load stayed level in the capture, or its line may be alike to a head's (maybe_alike). */
  either?: boolean;
  /** Heads (names) whose line carries the same waveform, with a load that barely changes in a capture: a run may not tell them apart. */
  maybe_alike?: string[];
  /**
   * With kind inconclusive: the phases of one three-phase line that share one load, only 120°
   * apart: which phase is which cannot be told (Phases unclear); head and pairs say how it is wired.
   */
  phases_alike?: boolean;
}

/** A site of the app's backend (the sim-server), with the simulator's workspace. */
export interface Site {
  external_id: string;
  name: string;
  instances: Instance[];
  terminals: Terminal[];
  created_at: string;
  /** What a run should conclude for each tail terminal, with every head in it. */
  /** `with`: other tails on the same line: the answer is for this tail run alone; together, Cannot tell. */
  answers?: { terminal: string; expected: Expected; with?: string[] }[];
  lines?: Line[];
}

/** Whether mapper-server has the site's domain yet. */
export interface SiteDomain {
  exists: boolean;
  name?: string;
  config_version?: number;
  devices: number;
  /** How many tails each app user (id) has installed there. */
  tails?: Record<string, number>;
  /** Each device's name on mapper-server, by its MAC. */
  names?: Record<string, string>;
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
  expected: Expected;
  outcome: string;
  reason: string | null;
  matched_end: VerdictEnd | null;
  pairs?: [number, number][];
  verdict: VerdictKind;
  channel_ok?: boolean;
  note: string;
  /** The server's reason_detail, as it is (a no head's size_mismatch, S-1). */
  reason_detail?: unknown;
  /** Missed: the simulator settings that change the current's size on the tail and its head. */
  settings?: string[];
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
  /** When it ended; absent while queued or running. */
  finished_at?: string;
  tail_device_ids: string[];
  failure_reason?: string | null;
  counts?: Record<VerdictKind, number>;
  error?: string;
  /** The simulated devices recorded nothing for it (it ended before the capture): nothing to judge. */
  unjudged?: string;
  /** Its devices whose CT was on another cable end than the app's assignment says. */
  installed_wrong?: Misplaced[];
}

/** A device clamped on another cable end than the one the app assigned it to. */
export interface Misplaced {
  device_id: string;
  name?: string;
  /** Where the app says it is. */
  cable_end: string;
  /** Where its CT really is ('' = on nothing). */
  clamped_on: string;
}

/** "XT3 is on DB-3 in the app, clamped on DB-1" (or "… clamped on nothing"). */
export const misplacedText = (m: Misplaced) =>
  `${m.name || m.device_id} is on ${m.cable_end} in the app, clamped on ${m.clamped_on || 'nothing'}`;

