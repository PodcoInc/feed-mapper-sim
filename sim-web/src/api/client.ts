import type { AppUser, ErrorBody, ListedSource, Me, Site, SiteDomain, SignalSource, SimChannel, SimDevice, SimErrors, SourcePreview, Three } from './types';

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
  issueToken: (id: string, body: { name?: string; ttl_s?: number; auto_renew?: boolean; domains?: 'all' | string[] }) =>
    call<AppUser>('POST', `${user(id)}/token`, body),
  dropToken: (id: string) => call<void>('DELETE', `${user(id)}/token`),
  sites: (member?: string) => call<Site[]>('GET', `/sim/v1/sites${member ? `?user=${encodeURIComponent(member)}` : ''}`),
  site: (id: string) => call<Site>('GET', site(id)),
  createSite: (body: Omit<Site, 'created_at'>) => call<Site>('POST', '/sim/v1/sites', body),
  updateSite: (id: string, patch: Partial<Omit<Site, 'external_id' | 'created_at'>>) => call<Site>('PATCH', site(id), patch),
  deleteSite: (id: string) => call<void>('DELETE', site(id)),
  siteDomain: (id: string) => call<SiteDomain>('GET', `${site(id)}/domain`),
  faults: () => call<string[]>('GET', '/sim/v1/faults'),
  devices: () => call<SimDevice[]>('GET', '/sim/v1/devices'),
  createDevice: (body: { mac: string; label?: string; channels?: Three<SimChannel> }) =>
    call<SimDevice>('POST', '/sim/v1/devices', body),
  updateDevice: (
    mac: string,
    patch: { label?: string; channels?: Three<SimChannel>; battery?: number; errors?: Partial<SimErrors> | { ideal: true } | { default: true } },
  ) => call<SimDevice>('PATCH', dev(mac), patch),
  power: (mac: string, on: boolean) => call<SimDevice>('POST', `${dev(mac)}/power`, { on }),
  drop: (mac: string) => call<SimDevice>('POST', `${dev(mac)}/drop`),
  pushFault: (mac: string, kind: string) => call<SimDevice>('POST', `${dev(mac)}/faults`, { kind }),
  clearFaults: (mac: string) => call<SimDevice>('DELETE', `${dev(mac)}/faults`),
  deleteDevice: (mac: string) => call<void>('DELETE', dev(mac)),
  sources: () => call<ListedSource[]>('GET', '/sim/v1/sources'),
  createSource: (body: Partial<SignalSource> & { name: string; template?: string }) =>
    call<SignalSource[]>('POST', '/sim/v1/sources', body),
  updateSource: (name: string, patch: Partial<SignalSource>) =>
    call<SignalSource>('PATCH', `/sim/v1/sources/${encodeURIComponent(name)}`, patch),
  deleteSource: (name: string) => call<void>('DELETE', `/sim/v1/sources/${encodeURIComponent(name)}`),
  preview: (name: string, ms: number, from?: number) =>
    call<SourcePreview>('GET', `/sim/v1/sources/${encodeURIComponent(name)}/preview?ms=${ms}${from ? `&from=${from}` : ''}`),
};

/** The ws:// URL of a path on this origin. */
export function wsUrl(path: string): string {
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${window.location.host}${path}`;
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
