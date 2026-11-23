import { useEffect, useMemo, useState } from 'react';
import { errorText, sim } from '../api/client';
import type { SimDevice } from '../api/types';
import { useSim } from '../context/SimContext';
import { Badge, Button, Card, ErrorBanner, inputClass, Spinner, Toggle, type Tone } from '../components/ui';

/** A MAC no real device has: 02 (locally administered), then "SI". */
function newMac(taken: Set<string>): string {
  for (;;) {
    const b = Array.from(crypto.getRandomValues(new Uint8Array(3)), (x) => x.toString(16).padStart(2, '0').toUpperCase());
    const mac = `02-53-49-${b.join('-')}`;
    if (!taken.has(mac)) return mac;
  }
}

const STATE: Record<SimDevice['state'], { label: string; tone: Tone; hint: string }> = {
  off: { label: 'Off', tone: 'gray', hint: 'Powered off: not connected and not reconnecting' },
  joining: { label: 'Joining', tone: 'warning', hint: 'Connecting without a token to ask to join' },
  awaiting_approval: { label: 'Waiting for approval', tone: 'warning', hint: 'Asked to join; approve it in the portal' },
  rejected: { label: 'Rejected', tone: 'error', hint: 'An admin rejected it; it asks again in 10 minutes' },
  connecting: { label: 'Connecting', tone: 'warning', hint: 'Connecting with its token' },
  online: { label: 'Online', tone: 'success', hint: 'Connected' },
};

const PHASE: Record<SimDevice['phase'], { label: string; tone: Tone }> = {
  idle: { label: 'Idle', tone: 'gray' },
  prepared: { label: 'Prepared', tone: 'brand' },
  capturing: { label: 'Capturing', tone: 'brand' },
  uploading: { label: 'Uploading', tone: 'brand' },
};

export default function DevicesPage() {
  const { devices, devicesLoaded, me } = useSim();
  const [error, setError] = useState<string | null>(null);
  const list = useMemo(() => [...devices.values()].sort((a, b) => a.mac.localeCompare(b.mac)), [devices]);
  // Conductors in use, offered when placing a channel.
  const conductors = useMemo(() => [...new Set(list.flatMap((d) => d.conductors).filter(Boolean))].sort(), [list]);

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-xl font-semibold text-gray-900 dark:text-white">Simulated devices</h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            Each one connects to mapper-server over the device protocol, as a real device does. A new one asks to join:
            approve it in the portal's{' '}
            {me ? (
              <a className="text-brand-600 hover:underline dark:text-brand-400" href={`${me.portal_url}/device-approvals`} target="_blank" rel="noreferrer">
                Device approvals
              </a>
            ) : (
              'Device approvals'
            )}{' '}
            page. Channels on the same conductor read the same current, so they match.
          </p>
        </div>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      <NewDevice taken={new Set(devices.keys())} onError={setError} />
      <datalist id="conductors">
        {conductors.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      {!devicesLoaded ? (
        <div className="flex justify-center py-12 text-gray-500">
          <Spinner />
        </div>
      ) : list.length === 0 ? (
        <p className="py-8 text-center text-sm text-gray-500 dark:text-gray-400">No simulated devices yet.</p>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {list.map((d) => (
            <DeviceCard key={d.mac} d={d} onError={setError} />
          ))}
        </div>
      )}
    </div>
  );
}

function NewDevice({ taken, onError }: { taken: Set<string>; onError: (e: string | null) => void }) {
  const { putDevice } = useSim();
  const [mac, setMac] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    onError(null);
    try {
      putDevice(await sim.createDevice({ mac: mac.trim() || newMac(taken), label: label.trim() || undefined }));
      setMac('');
      setLabel('');
    } catch (e) {
      onError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <label className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-300">
          MAC
          <input className={`${inputClass} w-52 font-mono`} placeholder="New one if left empty" value={mac} onChange={(e) => setMac(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-300">
          Label (only here)
          <input className={`${inputClass} w-52`} placeholder="e.g. MDB feeder 1" value={label} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <Button type="submit" loading={busy}>
          New device
        </Button>
      </form>
    </Card>
  );
}

function DeviceCard({ d, onError }: { d: SimDevice; onError: (e: string | null) => void }) {
  const { putDevice, dropDevice, me, setDrawer } = useSim();
  const [busy, setBusy] = useState<string | null>(null);
  const [faults, setFaults] = useState<string[]>([]);
  const [fault, setFault] = useState('');

  useEffect(() => {
    sim.faults().then((f) => {
      setFaults(f);
      setFault(f[0] ?? '');
    }).catch(() => undefined);
  }, []);

  const act = async (what: string, fn: () => Promise<SimDevice | void>) => {
    setBusy(what);
    onError(null);
    try {
      const r = await fn();
      if (r) putDevice(r);
    } catch (e) {
      onError(`${d.mac}: ${errorText(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const st = d.power ? STATE[d.state] : STATE.off;
  const ph = PHASE[d.phase];
  return (
    <Card
      header={
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm font-semibold text-gray-900 dark:text-white">{d.mac}</span>
          <Badge tone={st.tone} title={st.hint}>
            {st.label}
          </Badge>
          {d.state === 'online' && d.power && <Badge tone={ph.tone}>{ph.label}</Badge>}
          {d.watched && d.power && <Badge tone="violet" title="Someone watches its live current">Watched · {d.watch_cycles} cycles</Badge>}
          {d.ct_config_ok === false && (
            <Badge tone="error" title="It refused the last ct_config and reads with the CTs it had">
              CT settings refused
            </Badge>
          )}
          {d.pending_uploads > 0 && <Badge tone="warning">{d.pending_uploads} to upload</Badge>}
          <span className="ml-auto flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
            Power
            <Toggle
              on={d.power}
              label={d.power ? 'Power off' : 'Power on'}
              disabled={busy !== null}
              onChange={(on) => void act('power', () => sim.power(d.mac, on))}
            />
          </span>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <LabelInput d={d} onSave={(label) => act('label', () => sim.updateDevice(d.mac, { label }))} />
          <Button variant="secondary" size="sm" loading={busy === 'drop'} disabled={!d.power} onClick={() => void act('drop', () => sim.drop(d.mac))} title="Close the connection; it reconnects">
            Drop
          </Button>
          <Button variant="soft" size="sm" onClick={() => setDrawer({ open: true, device: d.mac })}>
            Messages
          </Button>
          {me && d.has_token && (
            <a
              className="text-sm text-brand-600 hover:underline dark:text-brand-400"
              href={`${me.portal_url}/devices/${encodeURIComponent(d.mac)}`}
              target="_blank"
              rel="noreferrer"
            >
              Portal ↗
            </a>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto"
            loading={busy === 'delete'}
            onClick={() => {
              if (!window.confirm(`Delete the simulated device ${d.mac}? Its record on mapper-server stays.`)) return;
              void act('delete', async () => {
                await sim.deleteDevice(d.mac);
                dropDevice(d.mac);
              });
            }}
          >
            Delete
          </Button>
        </div>

        {d.state === 'awaiting_approval' && d.power && (
          <p className="rounded-lg bg-warning-50 px-3 py-2 text-sm text-warning-700 dark:bg-warning-500/10 dark:text-warning-400">
            Asked to join.{' '}
            {me && (
              <a className="font-medium underline" href={`${me.portal_url}/device-approvals`} target="_blank" rel="noreferrer">
                Approve it in the portal
              </a>
            )}
            .
          </p>
        )}

        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-gray-500 dark:text-gray-400">
              <th className="w-16 pb-1 font-medium">Channel</th>
              <th className="w-20 pb-1 font-medium">Current</th>
              <th className="pb-1 font-medium">Conductor</th>
            </tr>
          </thead>
          <tbody>
            {[0, 1, 2].map((i) => (
              <tr key={i}>
                <td className="py-1 text-gray-700 dark:text-gray-300">ch{i + 1}</td>
                <td className="py-1">
                  <Toggle
                    on={d.current[i]}
                    label={d.current[i] ? `Turn ch${i + 1}'s current off` : `Turn ch${i + 1}'s current on`}
                    disabled={busy !== null}
                    onChange={(on) => {
                      const current = [...d.current] as SimDevice['current'];
                      current[i] = on;
                      void act('current', () => sim.updateDevice(d.mac, { current }));
                    }}
                  />
                </td>
                <td className="py-1">
                  <ConductorInput
                    value={d.conductors[i]}
                    onSave={(c) => {
                      const conductors = [...d.conductors] as SimDevice['conductors'];
                      conductors[i] = c;
                      return act('conductor', () => sim.updateDevice(d.mac, { conductors }));
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="flex flex-wrap items-center gap-4 text-sm">
          <NumberInput label="Battery %" value={d.battery} min={0} max={100} step={1} onSave={(battery) => act('battery', () => sim.updateDevice(d.mac, { battery }))} />
          <NumberInput
            label="Current ×"
            title="Multiplies the conductor current this device reads (1: as is)"
            value={d.scale}
            min={0.01}
            max={100}
            step={0.1}
            onSave={(scale) => act('scale', () => sim.updateDevice(d.mac, { scale }))}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-xs text-gray-500 dark:text-gray-400" title="Applied to the next message it concerns">
            Fault
          </span>
          <select className={inputClass} value={fault} onChange={(e) => setFault(e.target.value)} aria-label="Fault">
            {faults.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
          <Button variant="secondary" size="sm" disabled={!fault} loading={busy === 'fault'} onClick={() => void act('fault', () => sim.pushFault(d.mac, fault))}>
            Queue
          </Button>
          {d.faults.map((f, i) => (
            <Badge key={`${f}-${i}`} tone="warning">
              {f}
            </Badge>
          ))}
          {d.faults.length > 0 && (
            <Button variant="ghost" size="xs" onClick={() => void act('clear', () => sim.clearFaults(d.mac))}>
              Clear
            </Button>
          )}
        </div>

        <p className="text-xs text-gray-500 dark:text-gray-400">
          ct_config {d.stats.ct_configs} · prepares {d.stats.prepares} · captures {d.stats.captures} · aborts {d.stats.aborts} ·
          uploads {d.stats.upload_ok}/{d.stats.uploads_sent} (retries {d.stats.upload_retry}) · watches {d.stats.watches} ·
          reconnects {d.stats.reconnects} · clock {d.ppm > 0 ? '+' : ''}
          {d.ppm} ppm
          {d.last_error && <span className="block text-error-700 dark:text-error-300">Last error: {d.last_error}</span>}
        </p>
      </div>
    </Card>
  );
}

/** Saved on Enter or when it loses focus, only if changed. */
function useDraft<T>(value: T) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return [draft, setDraft] as const;
}

function LabelInput({ d, onSave }: { d: SimDevice; onSave: (label: string) => Promise<void> }) {
  const [draft, setDraft] = useDraft(d.label ?? '');
  const save = () => {
    if (draft.trim() !== (d.label ?? '')) void onSave(draft.trim());
  };
  return (
    <input
      className={`${inputClass} w-44`}
      placeholder="Label (only here)"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => e.key === 'Enter' && save()}
      aria-label="Label"
    />
  );
}

function ConductorInput({ value, onSave }: { value: string; onSave: (c: string) => Promise<void> }) {
  const [draft, setDraft] = useDraft(value);
  const save = () => {
    if (draft.trim() !== value) void onSave(draft.trim());
  };
  return (
    <input
      className={`${inputClass} w-full font-mono`}
      list="conductors"
      placeholder="No conductor: no current"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => e.key === 'Enter' && save()}
      aria-label="Conductor"
    />
  );
}

function NumberInput({
  label,
  title,
  value,
  min,
  max,
  step,
  onSave,
}: {
  label: string;
  title?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onSave: (v: number) => Promise<void>;
}) {
  const [draft, setDraft] = useDraft(String(value));
  const save = () => {
    const v = Number(draft);
    if (Number.isFinite(v) && v >= min && v <= max && v !== value) void onSave(v);
    else setDraft(String(value));
  };
  return (
    <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300" title={title}>
      {label}
      <input
        type="number"
        className={`${inputClass} w-20`}
        min={min}
        max={max}
        step={step}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === 'Enter' && save()}
      />
    </label>
  );
}
