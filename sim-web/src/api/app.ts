// The app API (feed-mapper docs/design/app/app-api.html), called through the sim-server as one app
// user: /app/u/{user}/api/v1/… gets that user's token added there. Only the parts sim-web uses.

import { csrfHeaders, wsUrl } from './client';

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
  channels: ChannelView[];
}

export interface CableEnd {
  id: string;
  side: 'head' | 'tail';
  device_id: string;
  user?: UserRef;
  external_id: string;
  name: string;
  channels: { channel: number; ct: string }[];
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

export interface DomainState {
  domain: DomainRef;
  config_version: number;
  devices: DeviceView[];
  cable_ends: CableEnd[];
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
  cable_ends: { external_id: string; name: string; channels: { channel: number; ct: string }[] }[];
}

export interface Assignment {
  device_id?: string;
  domain: DomainRef | null;
  side: 'head' | 'tail' | null;
  user?: UserRef | null;
  cable_ends: { external_id: string; name: string; id?: string; channels: { channel: number; ct: string }[] }[];
  changed?: boolean;
  config_version?: number;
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
}

export interface EndResult {
  cable_end: EndInfo;
  outcome: 'matched' | 'no_match' | 'inconclusive';
  matched_end: EndInfo | null;
  reason: string | null;
  margin: number | null;
  standing: string | null;
}

export interface RunView extends RunSummary {
  devices: unknown[];
  result: { ends: EndResult[] } | null;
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
  | { type: 'device'; change: 'online' | 'offline'; device: DeviceView }
  | { type: 'warnings'; warnings: Issue[] }
  | { type: 'watch_status'; device_id: string; state: WatchState; reason?: string; run_id?: string }
  | { type: 'live'; device_id: string; start: string; window_ms: number; channels: number[]; count: number; samples: number[][] };

/** mapper-server's error, whole: code, message and the extra fields some codes carry. */
export interface AppErrorBody {
  code: string;
  message: string;
  problems?: { code: string; message: string; device_id?: string; channel?: number; ct?: string; cable_end?: string }[];
  readiness?: { ready: boolean; blocking: Issue[]; warnings: Issue[] };
  conflicts?: unknown[];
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

/** The app API as one user. */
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
      const err = (json as { error?: AppErrorBody } | null)?.error;
      throw new AppError(res.status, err ?? { code: `http_${res.status}`, message: `Request failed (${res.status})` });
    }
    return json as T;
  }
  const dom = (site: string) => `/domains/${encodeURIComponent(site)}`;
  const dev = (mac: string) => `/devices/${encodeURIComponent(mac)}`;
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
    eventsUrl: (site: string) => wsUrl(`${base}${dom(site)}/events`),
  };
}

export type AppApi = ReturnType<typeof appApi>;

/** One line for an error: the code, the message and every problem or blocker. */
export function appErrorText(e: unknown): string {
  if (!(e instanceof AppError)) return e instanceof Error ? e.message : String(e);
  const b = e.body;
  const parts = [`${e.status || ''} ${b.code}: ${b.message}`.trim()];
  for (const p of b.problems ?? []) parts.push(`${p.code}${p.device_id ? ` (${p.device_id})` : ''}${p.channel ? ` ch${p.channel}` : ''}: ${p.message}`);
  for (const p of b.readiness?.blocking ?? []) parts.push(`blocking ${p.kind}${p.device_id ? ` ${p.device_id}` : ''}${p.channels ? ` ch${p.channels.join(',')}` : ''}`);
  for (const p of b.readiness?.warnings ?? []) parts.push(`warning ${p.kind}${p.device_id ? ` ${p.device_id}` : ''}${p.channels ? ` ch${p.channels.join(',')}` : ''}`);
  return parts.join(' · ');
}
