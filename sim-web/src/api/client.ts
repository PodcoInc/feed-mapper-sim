import type { AppUser, ErrorBody, RunVerdict, VerdictSummary, ListedSource, Me, Site, SiteDomain, SignalSource, Clamp, SimDevice, SimErrors, SourcePreview, SourcesTrend, Three } from './types';
import type { ResultList } from './app';

/** On every request that changes something (the sim-server refuses it without, when sign-in is on). */
export const csrfHeaders = { 'X-Requested-With': 'sim-web' };

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(method === 'GET' ? {} : csrfHeaders),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Cannot reach the sim-server', 0, 'network');
  }
  if (res.status === 204) return undefined as T;
  if (!res.ok) {
    let err: ErrorBody['error'] | undefined;
    try {
      err = ((await res.json()) as ErrorBody).error;
    } catch {
      err = undefined;
    }
    throw new ApiError(err?.message ?? `Request failed (${res.status})`, res.status, err?.code ?? `http_${res.status}`);
  }
  return (await res.json()) as T;
}

/** A stretch of an instance: ms of RMS per cycle from `from` (µs since the epoch; default now), the waveform over the first waveMs. */
export interface PreviewOpts {
  ms: number;
  from?: number;
  seed?: number;
  waveMs?: number;
}
const previewQuery = (o: PreviewOpts) =>
  `ms=${o.ms}&seed=${o.seed ?? 1}&wave_ms=${o.waveMs ?? Math.min(o.ms, 200)}${o.from ? `&from=${Math.round(o.from)}` : ''}`;

const dev = (mac: string) => `/sim/v1/devices/${encodeURIComponent(mac)}`;

const site = (id: string) => `/sim/v1/sites/${encodeURIComponent(id)}`;
const user = (id: string) => `/sim/v1/app/users/${encodeURIComponent(id)}`;

export const sim = {
  me: () => call<Me>('GET', '/sim/v1/me'),
  login: (name: string, password: string) => call<Me>('POST', '/sim/v1/login', { name, password }),
  logout: () => call<void>('POST', '/sim/v1/logout'),
  users: () => call<AppUser[]>('GET', '/sim/v1/app/users'),
  user: (id: string) => call<AppUser>('GET', user(id)),
  deleteUser: (id: string) => call<void>('DELETE', user(id)),
  issueToken: (id: string, body: { name?: string; ttl_s?: number; auto_renew?: boolean }) =>
    call<AppUser>('POST', `${user(id)}/token`, body),
  dropToken: (id: string) => call<void>('DELETE', `${user(id)}/token`),
  sites: (member?: string) => call<Site[]>('GET', `/sim/v1/sites${member ? `?user=${encodeURIComponent(member)}` : ''}`),
  site: (id: string) => call<Site>('GET', site(id)),
  createSite: (body: Pick<Site, 'external_id' | 'name'>) => call<Site>('POST', '/sim/v1/sites', body),
  updateSite: (id: string, patch: Partial<Pick<Site, 'name' | 'instances' | 'terminals'>>) => call<Site>('PATCH', site(id), patch),
  deleteSite: (id: string) => call<void>('DELETE', site(id)),
  siteDomain: (id: string) => call<SiteDomain>('GET', `${site(id)}/domain`),
  /** The site's results on mapper-server (the portal's), read by the sim-server with the mapping key. */
  siteResults: (id: string) => call<ResultList>('GET', `${site(id)}/results`),
  faults: () => call<string[]>('GET', '/sim/v1/faults'),
  devices: () => call<SimDevice[]>('GET', '/sim/v1/devices'),
  createDevice: (body: { mac: string; label?: string }) =>
    call<SimDevice>('POST', '/sim/v1/devices', body),
  updateDevice: (
    mac: string,
    patch: { label?: string; battery?: number; errors?: Partial<SimErrors> | { ideal: true } | { default: true } },
  ) => call<SimDevice>('PATCH', dev(mac), patch),
  /** Installation mistakes: what each CT is actually on; auto: back to as assigned. */
  setClamps: (mac: string, body: { clamps: Three<Pick<Clamp, 'terminal' | 'slot'> | null> } | { auto: true }) =>
    call<SimDevice>('PUT', `${dev(mac)}/clamps`, body),
  /** Install's wiring (simulator only): stored, applied by the next saved assignment on that terminal. */
  setWiring: (mac: string, body: { site: string; terminal: string; slots: [number, number, number] }) =>
    call<{ site: string; terminal: string; slots: [number, number, number] }>('PUT', `${dev(mac)}/wiring`, body),
  clearWiring: (mac: string) => call<unknown>('DELETE', `${dev(mac)}/wiring`),
  power: (mac: string, on: boolean) => call<SimDevice>('POST', `${dev(mac)}/power`, { on }),
  /** Closes the connection; with for_s or until_reconnected it stays off the network that long first. */
  drop: (mac: string, body: { for_s?: number; until_reconnected?: boolean } = {}) => call<SimDevice>('POST', `${dev(mac)}/drop`, body),
  reconnect: (mac: string) => call<SimDevice>('POST', `${dev(mac)}/reconnect`),
  pushFault: (mac: string, kind: string, delayS?: number) => call<SimDevice>('POST', `${dev(mac)}/faults`, delayS ? { kind, delay_s: delayS } : { kind }),
  clearFaults: (mac: string) => call<SimDevice>('DELETE', `${dev(mac)}/faults`),
  /** Drops queued fault i (0: the first). */
  removeFault: (mac: string, i: number) => call<SimDevice>('DELETE', `${dev(mac)}/faults/${i}`),
  /** What each CT reads: its RMS every step_ms over the last ms (null: on nothing). */
  /** Every instance's current on a site: RMS every step_ms over the last ms, one list per conductor. */
  siteTrend: (id: string, ms = 30000, stepMs = 250) =>
    call<{ from_us: number; step_ms: number; instances: { id: string; on: boolean; rms: number[][]; step_shift?: number; twins: string[] }[] }>(
      'GET',
      `${site(id)}/trend?ms=${ms}&step_ms=${stepMs}`,
    ),
  readings: (mac: string, ms = 30000, stepMs = 500) =>
    call<{ from_us: number; step_ms: number; channels: Three<number[] | null> }>('GET', `${dev(mac)}/readings?ms=${ms}&step_ms=${stepMs}`),
  deleteDevice: (mac: string) => call<void>('DELETE', dev(mac)),
  sources: () => call<ListedSource[]>('GET', '/sim/v1/sources'),
  createSource: (body: Partial<SignalSource> & { name: string; template?: string }) =>
    call<SignalSource[]>('POST', '/sim/v1/sources', body),
  updateSource: (name: string, patch: Partial<SignalSource>) =>
    call<SignalSource>('PATCH', `/sim/v1/sources/${encodeURIComponent(name)}`, patch),
  deleteSource: (name: string) => call<void>('DELETE', `/sim/v1/sources/${encodeURIComponent(name)}`),
  /** Its instances on sites follow the new name. */
  renameSource: (name: string, to: string) => call<SignalSource>('POST', `/sim/v1/sources/${encodeURIComponent(name)}/rename`, { name: to }),
  /** Parameters not saved yet, as they are being edited. */
  previewDraft: (src: Partial<SignalSource>, o: PreviewOpts) => call<SourcePreview>('POST', `/sim/v1/sources/preview?${previewQuery(o)}`, src),
  /** An instance of a saved source. */
  preview: (name: string, o: PreviewOpts) => call<SourcePreview>('GET', `/sim/v1/sources/${encodeURIComponent(name)}/preview?${previewQuery(o)}`),
  /** Every source's RMS over the last ms (each shown with its own seed): the list's moving curves. */
  sourcesTrend: (ms: number, stepMs: number) => call<SourcesTrend>('GET', `/sim/v1/sources/trend?ms=${ms}&step_ms=${stepMs}`),
  /** 202 {state} while the run has not ended. */
  verdict: (domain: string, runId: string) =>
    call<RunVerdict | { state: string }>('GET', `/sim/v1/verdicts/${encodeURIComponent(domain)}/${encodeURIComponent(runId)}`),
  verdicts: (domain: string) => call<VerdictSummary[]>('GET', `/sim/v1/verdicts?domain=${encodeURIComponent(domain)}`),
};

/** The ws:// URL of a path on this origin. */
export function wsUrl(path: string): string {
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${window.location.host}${path}`;
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
