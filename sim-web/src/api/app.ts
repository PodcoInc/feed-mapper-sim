// The app API (feed-mapper docs/design/app/app-api.html), called through the sim-server as one app
// user: /app/u/{user}/api/v1/… gets that user's token added there. Only the parts sim-web uses.

import { csrfHeaders, wsUrl } from './client';
import { notReadySentences } from '../app/startCheck';
import { errorSentence, problemSentence } from '../app/errorWords';

export interface UserRef {
  id: string;
  name?: string;
}

export interface DomainRef {
  id: string;
  external_id: string;
  name: string;
}

export interface Binding {
  cable_end_id: string;
  cable_end: string;
  name: string;
  ct: string;
}

export interface ChannelView {
  channel: number;
  binding: Binding | null;
  current: boolean | null;
  rms_a: number | null;
}

export interface DeviceView {
  device_id: string;
  name?: string | null;
  domain: DomainRef;
  side: 'head' | 'tail';
  user?: UserRef;
  online: boolean;
  battery_pct: number | null;
  charging: boolean | null;
  rssi_dbm: number | null;
  last_status_at: string | null;
  /** Someone watches its current now (any app or the portal), also while a run pauses the watch. */
  watched: boolean;
  channels: ChannelView[];
}

export interface CableEnd {
  id: string;
  side: 'head' | 'tail';
  device_id: string;
  user?: UserRef;
  external_id: string;
  name: string;
  /** Each channel's CT and the phase it reads (L1…, the server's). */
  channels: { channel: number; ct: string; phase?: number }[];
  /** 1, 2 (two wires: split-phase, or two phases of a three-phase line) or 3; null: not known (an old end never bound nor run). */
  phases?: number | null;
}

export interface QueuedRun {
  run_id: string;
  user: UserRef;
  position: number;
}

export interface ActiveRun {
  run_id: string;
  user: UserRef;
}

export interface Issue {
  kind: string;
  device_id?: string;
  channels?: number[];
}

/** A known cable end with no device on it now (cable_ends_without_device). */
export interface EndWithoutDevice {
  id: string;
  side: 'head' | 'tail';
  external_id: string;
  name: string;
  phases?: number | null;
  user?: UserRef;
  last_device_id: string;
  device_left_at: string | null;
}

export interface DomainState {
  domain: DomainRef;
  config_version: number;
  devices: DeviceView[];
  /** The cable ends with a device on them now. */
  cable_ends: CableEnd[];
  /** Known cable ends whose device was taken off: they and their results stay (heads first). */
  cable_ends_without_device?: EndWithoutDevice[];
  queue: QueuedRun[];
  active_run: ActiveRun | null;
  warnings: Issue[];
}

export interface DeviceListItem {
  device_id: string;
  name: string | null;
  state: 'active' | 'maintenance';
  domain: string | null;
  domain_name: string | null;
  online: boolean;
}

export interface CtType {
  model: string;
  company?: string;
  max_current: number;
  state: 'active' | 'maintenance' | 'retired';
}

export interface AssignmentBody {
  domain: { external_id: string; name: string };
  side: 'head' | 'tail';
  /** Every cable end on the device (a PUT replaces them all), each with its phases and a CT on each. */
  cable_ends: { external_id: string; name: string; phases: 1 | 2 | 3; channels: { channel: number; ct: string; phase?: number }[] }[];
}

/** GET/PUT /devices/{id}/assignment: the domain, its config version and the device's assignment there. */
export interface Assignment {
  domain: DomainRef | null;
  config_version?: number;
  assignment: {
    device_id: string;
    side: 'head' | 'tail';
    user?: UserRef | null;
    cable_ends: { cable_end_id?: string; external_id: string; name: string; phases?: number | null; channels: { channel: number; ct: string; phase?: number }[] }[];
  } | null;
  /** PUT only: whether anything changed. */
  changed?: boolean;
}

export type RunState = 'queued' | 'preparing' | 'capturing' | 'uploading' | 'matching' | 'done' | 'failed' | 'cancelled';

export interface RunSummary {
  id: string;
  domain: string;
  user: UserRef;
  state: RunState;
  queue_position?: number;
  request_id: string;
  tail_device_ids: string[];
  duration_ms: number;
  failure_reason: string | null;
  failure_detail: unknown;
  queued_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface EndInfo {
  id: string;
  side: 'head' | 'tail';
  device_id: string;
  external_id: string;
  name: string;
  user?: UserRef;
  /** 1, 2 (two wires: split-phase, or two phases of a three-phase line) or 3; in a run, as the run recorded it; null: not known. */
  phases?: number | null;
  /** False: no device on it now (device_id is the last one); its result stays. */
  installed?: boolean;
  /** When its device was taken off (installed false). */
  device_left_at?: string | null;
}

export interface Candidate {
  cable_end: EndInfo;
  score: number;
  matched_to?: EndInfo;
  channel_margin?: number | null;
  /** When the channels are unclear: the run's best guess of which channel goes with which. */
  channel_map?: ChannelPair[];
  /** weak_fit: how loosely its worst wire fit (nrmse). */
  nrmse?: number;
}

export type Standing = 'waiting' | 'confirmed' | 'decided' | 'rejected' | 'outdated' | 'replaced' | 'cleared';

/** Why a run left an end as it did, in more detail (the server's reason_detail). */
export interface ReasonDetail {
  candidates?: Candidate[];
  /** weak_fit: the run's close-fit limit its one candidate fit more loosely than. */
  close_fit_nrmse?: number;
  /** A no head tail: heads with its shape on every phase, off only on size; read with sizeMismatchOf. */
  size_mismatch?: unknown;
}

export interface EndResult {
  cable_end: EndInfo;
  outcome: 'matched' | 'no_match' | 'inconclusive';
  matched_end: EndInfo | null;
  reason: string | null;
  /** ambiguous / channel_ambiguous / weak_fit: the candidates; no head: a head off only on size. */
  reason_detail: ReasonDetail | null;
  margin: number | null;
  standing: Standing | null;
  /** Matched: which head channel goes with which tail channel; null otherwise. */
  channel_map: ChannelPair[] | null;
}

/** One recorded channel of a run (result.detail.channels). */
export interface RunChannelReading {
  device_id: string;
  channel: number;
  rms_a: number;
  /** Carried current above the run's floor (thresholds.min_amps). */
  active: boolean;
  /** Above the CT's range. */
  clipped: boolean;
}

/** One compared (head, tail) pair of a run, at its best channel pairing. */
export interface RunPair {
  head: EndInfo;
  tail: EndInfo;
  channel_map: ChannelPair[];
  /** Mean r over the channel map: how a run ranked the heads of a tail before engine kxk-9. */
  score: number;
  /** The channel map's worst nrmse (lower fits better): how a run ranks the heads of a tail since kxk-9. */
  nrmse?: number | null;
  passed: boolean;
  matched: boolean;
  channel_margin?: number | null;
  /** Every head channel against every tail channel, each at its own best lag (absent on older runs). */
  channel_scores?: ChannelPair[];
  /** The channel map's pairs share one lag (whole mains periods aside); false: they do not. */
  lags_agree?: boolean | null;
  cable_lag_ms?: number | null;
}

/** One channel's waveform over a window: every sample, or min/max per bucket; `view=cycle_rms`: one RMS per mains cycle (its middle at `t_ms`). */
export type Wave =
  | { mode: 'raw'; t_ms: number[]; amps: number[] }
  | { mode: 'min_max'; bucket_ms: number; t_ms: number[]; min: number[]; max: number[] }
  | { mode: 'cycle_rms'; t_ms: number[]; rms: number[] };

/** GET …/runs/{run}/tails/{tail}/overlay?head=: a compared pair's channels, lined up as the run did. */
export interface Overlay {
  run_id: string;
  head_end_id: string;
  tail_end_id: string;
  period_ms: number;
  from_ms: number;
  to_ms: number;
  /** Why this window (no from/to asked): the 3 cycles where head and tail differ most, else the middle. Absent for view=cycle_rms. */
  window_reason?: 'requested' | 'largest_rms_gap' | 'middle';
  /** `view=cycle_rms` only: the mains frequency the cycles follow, and one cycle's length. */
  mains_hz?: number;
  cycle_ms?: number;
  channels: {
    head: { device_id: string; channel: number };
    tail: { device_id: string; channel: number };
    same_line: boolean | null;
    /** Both on the head's time axis, in amps (not scaled to each other). */
    head_wave: Wave;
    tail_wave: Wave;
    /** `view=cycle_rms` only: what the tail's RMS was multiplied by to be sized to the head. */
    tail_gain?: number;
  }[];
}

/** The app doc's fields plus optional thresholds, pairs and channels the tail sheet reads to say why. */
export interface RunView extends RunSummary {
  /** `engine_version`: m3-direct-kxk-N; since kxk-9 an end ranks its candidates by `nrmse`, before by `score`. */
  result: { ends: EndResult[]; pairs?: RunPair[]; detail?: { channels?: RunChannelReading[] } | null; engine_version?: string } | null;
  thresholds?: { rms_ratio_max?: number; min_amps?: number; margin_min?: number; nrmse_max?: number; close_fit_nrmse?: number } | null;
}

export interface ChannelRef {
  device_id: string;
  channel: number;
  ct: string;
  /** Which wire (L1…) the channel reads, as the run recorded it. */
  phase?: number;
}

export type EndStatus = 'untested' | 'suggested' | 'matched' | 'conflict' | 'inconclusive' | 'no_match';

/** One row of GET …/results. */
export interface ResultRow {
  cable_end: EndInfo;
  status: EndStatus;
  /** When inconclusive: why (channel_ambiguous = phases unclear, ambiguous, no_current…). */
  reason: string | null;
  /** When inconclusive: the heads that run could not tell apart, best first. */
  candidates: EndInfo[];
  /** No head: heads off only on size, as the newest run found; null otherwise. Read with sizeMismatchOf. */
  size_mismatch?: unknown;
  matched_end: EndInfo | null;
  channel_pairs: number[][] | null;
  /** The same pairs as phases, [head L, tail L], in channel_pairs' order. */
  phase_pairs?: number[][] | null;
  /** The pair's channel map in full: each channel pair's currents and scores, from its run. */
  channel_map: ChannelPair[] | null;
  /** The run these numbers come from (the confirmed or suggesting run, or the run an unsettled status came from). */
  from_run_id: string | null;
  how: 'confirmed' | 'decided' | null;
  decided_by: UserRef | null;
  decided_at: string | null;
  run_id: string | null;
  conflict: boolean;
  disagrees: boolean;
  rejected: boolean;
  /** Its confirmed result was replaced by another (Replace), and it has none in force. */
  replaced: boolean;
  /** Its confirmed result was cleared in Feed Portal, and it has none in force; its status is the runs' answer again. */
  cleared?: boolean;
  /** A tail: why Confirm, Decide and Replace from its owner's latest run (`run_id`) would be refused (the 409 code). */
  confirm_blocked?: 'result_cleared' | 'config_changed' | null;
}

export interface ResultList {
  domain: string;
  counts: Record<EndStatus, number>;
  ends: ResultRow[];
}

/** One thing a person did with a run's answer for a tail (GET …/runs/{run_id}/actions). */
export interface RunAction {
  tail: EndInfo;
  /** cleared: an admin's clear, or the partner removed the cable end (its note says so). */
  kind: 'confirmed' | 'decided' | 'not_right' | 'cleared';
  at: string;
  by: UserRef;
  note: string | null;
  /** The result's head, or the head of the suggestion marked Not right; null: not connected. */
  matched_end: EndInfo | null;
  phase_pairs: [number, number][] | null;
  result_id: string | null;
  /** What writing the result replaced (confirmed, decided). */
  replaced: PriorResult[];
}

export interface PriorResult {
  id: string;
  cable_end: EndInfo;
  matched_end: EndInfo | null;
  user: UserRef;
  from_run_id: string;
  decided_at: string;
}

export interface ChannelPair {
  head: ChannelRef;
  tail: ChannelRef;
  r: number;
  accuracy_pct: number;
  nrmse: number;
  same_line: boolean;
  /** The current on each side over the part compared, amperes (diagnostic). */
  rms_head: number;
  rms_tail: number;
  /** rms_head / rms_tail; absent on older rows. */
  rms_ratio?: number;
  lag_ms?: number;
}

export interface Confirmed {
  id: string;
  outcome: 'matched' | 'no_match';
  matched_end: EndInfo | null;
  channel_map: ChannelPair[] | null;
  from_run_id: string;
  how: 'confirmed' | 'decided';
  note: string | null;
  user: UserRef;
  decided_at: string;
}

/** GET …/results/{cable_end_id}, and end in the answers of the four actions. */
export interface ResultDetail extends ResultRow {
  channels: ChannelRef[];
  config_changed: boolean;
  confirmed: Confirmed | null;
  conflict_with: PriorResult[];
  disagreements: { run: { id: string; user: UserRef; finished_at: string }; suggests: EndInfo }[];
  /** Replace only: the result that took its place. */
  replaced_by: { user: UserRef; at: string; note: string | null; result: PriorResult } | null;
  /** While `cleared`: who cleared its confirmed result (also the partner removing the cable end: see its note). */
  cleared_by?: { user: UserRef; at: string; note: string | null } | null;
  /** A tail: the results a Confirm of its owner's latest conclusion would replace (Replace sends them). */
  would_replace?: PriorResult[];
}

export interface ActionAnswer {
  end: ResultDetail;
  changed: ResultRow[];
  replaced: PriorResult[];
}

export interface HistoryEntry {
  id: string;
  outcome: 'matched' | 'no_match';
  matched_end: EndInfo | null;
  channel_map: ChannelPair[] | null;
  from_run_id: string;
  how: 'confirmed' | 'decided';
  note: string | null;
  user: UserRef;
  decided_at: string;
  cleared_at: string | null;
  cleared_by: UserRef | null;
  replaced_by_id: string | null;
}

export interface DecideBody {
  run_id: string;
  matched_end_id: string;
  channel_pairs?: number[][];
  note: string;
}

export interface ReplaceBody {
  run_id: string;
  matched_end_id: string | null;
  channel_pairs?: number[][];
  replaces: string[];
  note: string;
}

export interface DeviceProgress {
  device_id: string;
  name?: string;
  side: 'head' | 'tail';
  prepare: string;
  capture: string;
  upload: string;
  upload_pct: number;
  problem: string | null;
}

export interface RunProgress {
  position: number | null;
  capture: { started_at: string; duration_ms: number } | null;
  devices: DeviceProgress[];
}

export type WatchState = 'watching' | 'paused' | 'refused' | 'stopped';

export type ServerMessage =
  | { type: 'run'; run: RunSummary; progress: RunProgress }
  | { type: 'queue'; queue: QueuedRun[]; active_run: ActiveRun | null }
  // status: each status report (about every minute) and CTs applied: last_status_at and the amps.
  | { type: 'device'; change: 'online' | 'offline' | 'watch' | 'status'; device: DeviceView }
  | { type: 'warnings'; warnings: Issue[] }
  | { type: 'watch_status'; device_id: string; state: WatchState; reason?: string; run_id?: string }
  | { type: 'live'; device_id: string; start: string; window_ms: number; channels: number[]; count: number; samples: number[][] }
  /** A known cable end was removed: the site is read again. */
  | { type: 'cable_end'; change: 'removed'; config_version: number; cable_end: EndInfo & { removed_at?: string } };

/** mapper-server's error, whole: code, message and the extra fields some codes carry. */
export interface AppErrorBody {
  code: string;
  message: string;
  problems?: { code: string; message: string; device_id?: string; channel?: number; ct?: string; cable_end?: string }[];
  readiness?: { ready: boolean; blocking: Issue[]; warnings: Issue[] };
  conflicts?: PriorResult[];
  newer_run_id?: string;
  [k: string]: unknown;
}

export class AppError extends Error {
  status: number;
  body: AppErrorBody;
  constructor(status: number, body: AppErrorBody) {
    super(body.message);
    this.name = 'AppError';
    this.status = status;
    this.body = body;
  }
}

function query(q: Record<string, string | number | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

export function appApi(user: string) {
  const base = `/app/u/${encodeURIComponent(user)}/api/v1`;
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(base + path, {
        method,
        headers: {
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(method === 'GET' ? {} : csrfHeaders),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new AppError(0, { code: 'network', message: 'Cannot reach the sim-server' });
    }
    if (res.status === 204) return undefined as T;
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    if (!res.ok) {
      // Refused for the token: every page of this user shows it is signed out (useDomain).
      if (res.status === 401) window.dispatchEvent(new CustomEvent('sim:signed-out', { detail: user }));
      const err = (json as { error?: AppErrorBody } | null)?.error;
      throw new AppError(res.status, err ?? { code: `http_${res.status}`, message: `Request failed (${res.status})` });
    }
    return json as T;
  }
  const dom = (site: string) => `/domains/${encodeURIComponent(site)}`;
  const dev = (mac: string) => `/devices/${encodeURIComponent(mac)}`;
  const res = (site: string, end: string) => `${dom(site)}/results/${encodeURIComponent(end)}`;
  return {
    domain: (site: string) => call<DomainState>('GET', dom(site)),
    devices: () => call<DeviceListItem[]>('GET', '/devices'),
    device: (mac: string) => call<DeviceListItem>('GET', dev(mac)),
    ctTypes: () => call<CtType[]>('GET', '/ct-types'),
    assignment: (mac: string) => call<Assignment>('GET', `${dev(mac)}/assignment`),
    assign: (mac: string, body: AssignmentBody) => call<Assignment>('PUT', `${dev(mac)}/assignment`, body),
    unassign: (mac: string) => call<Assignment>('DELETE', `${dev(mac)}/assignment`),
    release: (macs: string[]) => call<unknown>('POST', '/devices/release', { device_ids: macs }),
    startRun: (site: string, tails: string[]) =>
      call<RunView>('POST', `${dom(site)}/runs`, { request_id: crypto.randomUUID(), tail_device_ids: tails }),
    cancelQueued: (site: string, runId: string) => call<RunView>('POST', `${dom(site)}/runs/${encodeURIComponent(runId)}/cancel-queued`),
    run: (site: string, runId: string) => call<RunView>('GET', `${dom(site)}/runs/${encodeURIComponent(runId)}`),
    /** What people did with the run's answers, oldest first (any user on the site). */
    runActions: (site: string, runId: string) => call<{ run_id: string; actions: RunAction[] }>('GET', `${dom(site)}/runs/${encodeURIComponent(runId)}/actions`),
    /** `view: 'cycle_rms'`: each channel's RMS per cycle over the whole run, the tail sized to the head (410: the run kept no curves). */
    overlay: (site: string, runId: string, tail: string, head: string, view?: 'cycle_rms') =>
      call<Overlay>('GET', `${dom(site)}/runs/${encodeURIComponent(runId)}/tails/${encodeURIComponent(tail)}/overlay${query({ head, view })}`),
    runs: (site: string, q: { user?: string; limit?: number; before?: string } = {}) =>
      call<RunSummary[]>('GET', `${dom(site)}/runs${query(q)}`),
    results: (site: string, q: { user?: string } = {}) => call<ResultList>('GET', `${dom(site)}/results${query(q)}`),
    result: (site: string, end: string) => call<ResultDetail>('GET', res(site, end)),
    history: (site: string, end: string) => call<{ cable_end: EndInfo; entries: HistoryEntry[] }>('GET', `${res(site, end)}/history`),
    /** Every done run that recorded a cable end (tail or head), newest first (app-api: …/results/{id}/runs). */
    endRuns: (site: string, end: string, q: { limit?: number; before?: string } = {}) =>
      call<{ cable_end: EndInfo; runs: { run: { id: string; user: UserRef; finished_at: string } }[] }>('GET', `${res(site, end)}/runs${query(q)}`),
    confirm: (site: string, end: string, body: { run_id: string; note?: string }) => call<ActionAnswer>('POST', `${res(site, end)}/confirm`, body),
    reject: (site: string, end: string, body: { run_id: string; note?: string }) => call<ActionAnswer>('POST', `${res(site, end)}/reject`, body),
    decide: (site: string, end: string, body: DecideBody) => call<ActionAnswer>('POST', `${res(site, end)}/decide`, body),
    replace: (site: string, end: string, body: ReplaceBody) => call<ActionAnswer>('POST', `${res(site, end)}/replace`, body),
    eventsUrl: (site: string) => wsUrl(`${base}${dom(site)}/events`),
  };
}

export type AppApi = ReturnType<typeof appApi>;

/** A refused call in one plain sentence with what to do next; the code and server words are in appErrorDetails. */
export function appErrorText(e: unknown): string {
  if (!(e instanceof AppError)) return 'Something went wrong: try again.';
  const b = e.body;
  // A refused start says why in plain words, as the Map does before the tap.
  if (b.code === 'not_ready' && b.readiness) return notReadySentences(b.readiness, null).join(' ');
  // A refused request: the first of its problems we have words for.
  if (b.code === 'validation_failed') {
    const w = problemSentence(b.problems);
    if (w) return w;
  }
  return errorSentence(e.status, b.code, b.message ?? '');
}

/** The code, the server's message and every problem, for Details (not for the sentence). */
export function appErrorDetails(e: unknown): string {
  if (!(e instanceof AppError)) return e instanceof Error ? e.message : String(e);
  const b = e.body;
  const parts = [`${e.status || 'no answer'} ${b.code}: ${b.message}`];
  for (const p of b.problems ?? []) parts.push(`${p.code}${p.device_id ? ` (${p.device_id})` : ''}${p.channel ? ` ch${p.channel}` : ''}: ${p.message}`);
  for (const p of b.readiness?.blocking ?? []) parts.push(`blocking ${p.kind}${p.device_id ? ` ${p.device_id}` : ''}${p.channels ? ` ch${p.channels.join(',')}` : ''}`);
  for (const p of b.readiness?.warnings ?? []) parts.push(`warning ${p.kind}${p.device_id ? ` ${p.device_id}` : ''}${p.channels ? ` ch${p.channels.join(',')}` : ''}`);
  return parts.join('\n');
}
