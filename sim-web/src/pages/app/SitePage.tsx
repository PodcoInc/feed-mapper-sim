import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { appErrorText, type DeviceView, type Issue } from '../../api/app';
import { errorText, sim } from '../../api/client';
import type { Site } from '../../api/types';
import { appBase } from '../../app/results';
import { RunProgressView } from '../../app/RunProgressView';
import { type Conn, useDomain } from '../../app/useDomain';
import { UserBar } from '../../app/UserBar';
import { Badge, Button, Card, ErrorBanner, Spinner } from '../../components/ui';
import { useSim } from '../../context/SimContext';
import { useConfirm } from '../../components/ui/Confirm';

/**
 * Steps 2, 6 and 8 of the app at one site, as one app user: the devices (live over the
 * WebSocket), warnings, the queue, this user's run; Run mapping, Install a device, take off.
 */
export default function SitePage() {
  const confirm = useConfirm();
  const { user = '', site = '' } = useParams();
  const navigate = useNavigate();
  const d = useDomain(user, site);
  const [siteRec, setSiteRec] = useState<Site | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());

  useEffect(() => {
    sim.site(site).then(setSiteRec).catch((e) => setError(errorText(e)));
  }, [site]);

  const state = d.state;
  const mine = useMemo(() => (state?.devices ?? []).filter((x) => x.side === 'tail' && x.user?.id === user), [state, user]);
  // Own tails are chosen for the next run unless unticked.
  useEffect(() => {
    setChosen((c) => {
      const n = new Set([...c].filter((m) => mine.some((x) => x.device_id === m)));
      for (const x of mine) if (!c.has(`-${x.device_id}`)) n.add(x.device_id);
      return n;
    });
  }, [mine]);

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
      await d.reload();
    } catch (e) {
      setError(appErrorText(e));
    } finally {
      setBusy(null);
    }
  };

  const tails = mine.filter((x) => chosen.has(x.device_id)).map((x) => x.device_id);
  const ownRun = d.run && d.run.run.domain === site && d.run.run.user.id === user ? d.run : null;
  const runGoing = ownRun && !['done', 'failed', 'cancelled'].includes(ownRun.run.state);
  const heads = (state?.devices ?? []).filter((x) => x.side === 'head');
  const releasable = [...heads, ...mine].map((x) => x.device_id);
  const installUrl = `/app/u/${encodeURIComponent(user)}/sites/${encodeURIComponent(site)}/install`;

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <UserBar user={user} site={site} onRenewed={d.reconnect} />
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold text-gray-900 dark:text-white">{state?.domain.name ?? siteRec?.name ?? site}</h1>
        <span className="text-sm text-gray-500">{site}</span>
        <ConnBadge conn={d.conn} />
        {state && <span className="text-xs text-gray-500">config_version {state.config_version}</span>}
        <span className="ml-auto flex items-center gap-2">
          <Link to={`${appBase(user, site)}/runs`} className="text-sm text-brand-600 hover:underline dark:text-brand-400">
            Runs
          </Link>
          <Link to={`${appBase(user, site)}/results`} className="mr-2 text-sm text-brand-600 hover:underline dark:text-brand-400">
            Results
          </Link>
          <Button size="sm" variant="secondary" onClick={() => navigate(installUrl)}>
            + Install a device
          </Button>
          <Button
            size="sm"
            disabled={!state}
            loading={busy === 'run'}
            title={runGoing ? 'You have a run going: the server will answer run_pending' : 'POST /domains/{id}/runs with the ticked tails'}
            onClick={() =>
              void act('run', async () => {
                const r = await d.api.startRun(site, tails);
                d.setRun({ run: r, progress: null });
              })
            }
          >
            Run mapping{tails.length ? ` (${tails.length} tail${tails.length > 1 ? 's' : ''})` : ''}
          </Button>
        </span>
      </div>

      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      <ConnProblem conn={d.conn} onReconnect={d.reconnect} installUrl={installUrl} />

      {ownRun && (
        <Card
          header={
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-medium">Your run</span>
              <span className="font-mono text-xs text-gray-500">{ownRun.run.id}</span>
              <span className="ml-auto flex gap-2">
                {ownRun.run.state === 'queued' && (
                  <Button size="xs" variant="secondary" loading={busy === 'cancel'} onClick={() => void act('cancel', () => d.api.cancelQueued(site, ownRun.run.id))}>
                    Cancel
                  </Button>
                )}
                <Link
                  className="text-sm text-brand-600 hover:underline dark:text-brand-400"
                  to={`/app/u/${encodeURIComponent(user)}/sites/${encodeURIComponent(site)}/runs/${ownRun.run.id}`}
                >
                  {ownRun.run.state === 'done' ? 'Results →' : 'Open →'}
                </Link>
              </span>
            </div>
          }
        >
          <RunProgressView run={ownRun.run} progress={ownRun.progress} />
        </Card>
      )}

      {state && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card header={<span className="font-medium">Queue</span>}>
            <div className="space-y-1 text-sm">
              <div>
                Running:{' '}
                {state.active_run ? (
                  <>
                    <b>{state.active_run.user.name ?? state.active_run.user.id}</b>{' '}
                    <span className="font-mono text-xs text-gray-500">{state.active_run.run_id.slice(-8)}</span>
                  </>
                ) : (
                  <span className="text-gray-500">nothing</span>
                )}
              </div>
              {state.queue.length === 0 ? (
                <div className="text-gray-500">Nobody queued.</div>
              ) : (
                state.queue.map((q) => (
                  <div key={q.run_id}>
                    {q.position}. <b>{q.user.name ?? q.user.id}</b> <span className="font-mono text-xs text-gray-500">{q.run_id.slice(-8)}</span>
                  </div>
                ))
              )}
            </div>
          </Card>
          <Card header={<span className="font-medium">Warnings</span>}>
            {state.warnings.length === 0 ? (
              <p className="text-sm text-gray-500">None.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {state.warnings.map((w, i) => (
                  <li key={i}>
                    <Badge tone="warning">{w.kind}</Badge> {deviceName(state.devices, w.device_id)}
                    {w.channels ? ` · ch ${w.channels.join(', ')}` : ''}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      {state && (
        <div className="space-y-3">
          <div className="flex items-center gap-3">
            <h2 className="font-semibold text-gray-900 dark:text-white">Mappers ({state.devices.length})</h2>
            <Button
              size="xs"
              variant="secondary"
              className="ml-auto"
              disabled={releasable.length === 0}
              loading={busy === 'release'}
              title="POST /devices/release with every head and your own tails"
              onClick={() =>
                void confirm({ title: `Take off all ${releasable.length}?`, message: 'The heads and your own tails (POST /devices/release).', confirm: 'Take off all', danger: true }).then(
                  (ok) => {
                    if (ok) void act('release', () => d.api.release(releasable));
                  },
                )
              }
            >
              Pick up all
            </Button>
          </div>
          {state.devices.length === 0 && <p className="text-sm text-gray-500">No devices at this site.</p>}
          <div className="grid gap-3 lg:grid-cols-2">
            {state.devices.map((x) => (
              <DeviceCard
                key={x.device_id}
                d={x}
                user={user}
                issues={state.warnings.filter((w) => w.device_id === x.device_id)}
                chosen={chosen.has(x.device_id)}
                onChoose={(on) =>
                  setChosen((c) => {
                    const n = new Set(c);
                    if (on) {
                      n.add(x.device_id);
                      n.delete(`-${x.device_id}`);
                    } else {
                      n.delete(x.device_id);
                      n.add(`-${x.device_id}`);
                    }
                    return n;
                  })
                }
                editUrl={`${installUrl}?mac=${encodeURIComponent(x.device_id)}`}
                busy={busy === `rm:${x.device_id}`}
                onRemove={() =>
                  void confirm({ title: `Take off ${x.name ?? x.device_id}?`, message: 'DELETE its assignment.', confirm: 'Take off', danger: true }).then(
                    (ok) => {
                    if (ok) void act(`rm:${x.device_id}`, () => d.api.unassign(x.device_id));
                  },
                  )
                }
              />
            ))}
          </div>
        </div>
      )}
      {!state && d.conn.kind === 'connecting' && <Spinner />}
    </div>
  );
}

function deviceName(list: DeviceView[], mac?: string): string {
  if (!mac) return '';
  const x = list.find((d) => d.device_id === mac);
  return x?.name ? `${x.name} (${mac})` : mac;
}

function ConnBadge({ conn }: { conn: Conn }) {
  switch (conn.kind) {
    case 'open':
      return <Badge tone="success">live</Badge>;
    case 'connecting':
      return <Badge tone="gray">connecting…</Badge>;
    case 'not_found':
      return <Badge tone="warning">no domain yet</Badge>;
    case 'retrying':
      return <Badge tone="warning">reconnecting (closed {conn.code})</Badge>;
    case 'stopped':
      return <Badge tone="error">closed {conn.code}</Badge>;
  }
}

function ConnProblem({ conn, onReconnect, installUrl }: { conn: Conn; onReconnect: () => void; installUrl: string }) {
  const navigate = useNavigate();
  if (conn.kind === 'not_found') {
    return (
      <Card>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span>
            mapper-server has no domain for this site yet (GET 404): it makes one when the first device is assigned. Install a device, then this page
            connects.
          </span>
          <Button size="sm" onClick={() => navigate(installUrl)}>
            + Install a device
          </Button>
        </div>
      </Card>
    );
  }
  if (conn.kind === 'stopped') {
    const what: Record<string, string> = {
      token_expired: 'The token expired (WebSocket closed 4401). Get a new token, then reconnect.',
      sim_no_token: 'This user has no token. Get one, then reconnect.',
      domain_forbidden: 'The token does not allow this domain (403 domain_forbidden). Add the user to the site and get a new token.',
      user_mismatch: 'The token is for another user (403 user_mismatch).',
    };
    return (
      <ErrorBanner>
        <span className="flex flex-wrap items-center gap-3">
          <span>
            {what[conn.reason] ?? 'The connection was closed.'} <span className="font-mono text-xs">close {conn.code} {conn.reason}</span>
          </span>
          <Button size="xs" variant="secondary" onClick={onReconnect}>
            Reconnect
          </Button>
        </span>
      </ErrorBanner>
    );
  }
  return null;
}

function DeviceCard({
  d,
  user,
  issues,
  chosen,
  onChoose,
  editUrl,
  busy,
  onRemove,
}: {
  d: DeviceView;
  user: string;
  issues: Issue[];
  chosen: boolean;
  onChoose: (on: boolean) => void;
  editUrl: string;
  busy: boolean;
  onRemove: () => void;
}) {
  const { devices: simDevices } = useSim();
  const simulated = simDevices.get(d.device_id);
  const own = d.side === 'head' || d.user?.id === user;
  const end = d.channels.find((c) => c.binding)?.binding;
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900">
      <div className="flex flex-wrap items-center gap-2">
        {d.side === 'tail' && d.user?.id === user && (
          <input type="checkbox" checked={chosen} onChange={(e) => onChoose(e.target.checked)} title="Include in the next run" />
        )}
        <span className="font-semibold text-gray-900 dark:text-white">{d.name ?? d.device_id}</span>
        <span className="font-mono text-xs text-gray-500">{d.device_id}</span>
        <Badge tone={d.side === 'head' ? 'brand' : 'violet'}>{d.side}</Badge>
        {d.side === 'tail' && <span className="text-xs text-gray-500">of {d.user?.name ?? d.user?.id}</span>}
        <Badge tone={d.online ? 'success' : 'error'}>{d.online ? 'online' : 'offline'}</Badge>
        {simulated && (
          <Badge tone="gray" title="Simulator: this is one of the sim-server's devices (not something the app sees)">
            sim: {simulated.label || 'unnamed'}
          </Badge>
        )}
      </div>
      <div className="mt-2 text-sm text-gray-700 dark:text-gray-300">
        {end ? (
          <>
            <b>{end.name}</b> <span className="text-gray-500">({end.cable_end})</span>
          </>
        ) : (
          <span className="text-gray-500">no cable end</span>
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-3 text-xs text-gray-600 dark:text-gray-300">
        {d.channels.map((c) => (
          <span key={c.channel} className={c.binding ? '' : 'text-gray-400'}>
            ch{c.channel}
            {c.binding ? ` ${c.binding.ct}` : ''}: {c.rms_a === null ? '—' : `${c.rms_a.toFixed(2)} A`}
          </span>
        ))}
        <span>battery {d.battery_pct ?? '—'}%{d.charging ? ' (charging)' : ''}</span>
        <span>signal {d.rssi_dbm ?? '—'} dBm</span>
      </div>
      {issues.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {issues.map((w, i) => (
            <Badge key={i} tone="warning">
              {w.kind}
              {w.channels ? ` ch${w.channels.join(',')}` : ''}
            </Badge>
          ))}
        </div>
      )}
      <div className="mt-3 flex gap-2">
        <Link to={editUrl} className="text-xs text-brand-600 hover:underline dark:text-brand-400">
          Check / change
        </Link>
        <Button size="xs" variant="ghost" loading={busy} onClick={onRemove} title={own ? 'DELETE its assignment' : "Another user's tail: the server will refuse"}>
          Take off
        </Button>
      </div>
    </div>
  );
}
