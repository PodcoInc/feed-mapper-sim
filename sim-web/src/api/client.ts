import type { ErrorBody, ListedSource, Me, SignalSource, SimChannel, SimDevice, SimErrors, SourcePreview, Three } from './types';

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
      headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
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

export const sim = {
  me: () => call<Me>('GET', '/sim/v1/me'),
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
