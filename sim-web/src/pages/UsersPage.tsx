import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { errorText, sim } from '../api/client';
import type { AppUser, Site, SiteDomain, VerdictSummary } from '../api/types';
import { left, useNow } from '../app/UserBar';
import { Badge, Button, ErrorBanner, fullWhen, inputClass, RunId, runName, shortWhen, Spinner, Toggle } from '../components/ui';
import { useConfirm } from '../components/ui/Confirm';
import { runStateLabel } from '../app/results';
import { failureName } from '../app/explain';
import { runTone, TONE_TEXT, verdictLine } from '../app/Verdicts';

/**
 * App users, like Devices and Sites: the users on the left (their token at a glance), the chosen
 * one on the right: the token, what they did on each site, their last runs. The simulator gets
 * each user a token (with the mapping key) and keeps it; the browser never sees it.
 */
export default function UsersPage() {
  const { user: id } = useParams();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const adding = params.get('new') !== null;
  const [users, setUsers] = useState<AppUser[] | null>(null);
  const [sites, setSites] = useState<Site[]>([]);
  // Per site: its domain on mapper-server (tails per user) and its runs.
  const [domains, setDomains] = useState<Map<string, SiteDomain>>(new Map());
  const [runs, setRuns] = useState<Map<string, VerdictSummary[]>>(new Map());
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    sim.users().then(setUsers).catch((e) => setError(errorText(e)));
    sim
      .sites()
      .then((list) => {
        setSites(list);
        for (const s of list) {
          sim
            .siteDomain(s.external_id)
            .then((d) => setDomains((m) => new Map(m).set(s.external_id, d)))
            .catch(() => undefined);
          sim
            .verdicts(s.external_id)
            .then((v) => setRuns((m) => new Map(m).set(s.external_id, v)))
            .catch(() => undefined);
        }
      })
      .catch((e) => setError(errorText(e)));
  }, []);
  useEffect(() => {
    reload();
    const t = window.setInterval(reload, 15000);
    return () => window.clearInterval(t);
  }, [reload]);

  // Each user's runs, newest first, with the site they were on.
  const runsOf = useMemo(() => {
    const m = new Map<string, (VerdictSummary & { site: string })[]>();
    for (const [site, list] of runs) for (const v of list) m.set(v.user.id, [...(m.get(v.user.id) ?? []), { ...v, site }]);
    for (const l of m.values()) l.sort((a, b) => b.queued_at.localeCompare(a.queued_at));
    return m;
  }, [runs]);
  const tailsOf = (u: string) => [...domains.values()].reduce((n, d) => n + (d.tails?.[u] ?? 0), 0);
  const chosen = users?.find((u) => u.id === id) ?? (id ? undefined : users?.[0]);
  const go = (u: string) => nav(`/users/${encodeURIComponent(u)}`);

  return (
    <div className="space-y-4">
      {/* As the portal's title bars: the title and a count, the button at the right, what it is below. */}
      <div>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold text-gray-900 dark:text-white">
            App users{users?.length != null ? <span className="ml-2 text-base font-normal text-gray-500 dark:text-gray-400">{users?.length}</span> : null}
          </h1>
          <Button className="ml-auto" onClick={() => nav('/users?new')}>
            + New user
          </Button>
        </div>
        <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">The simulator gets each user a token and keeps it; open a site as them in the app.</p>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {users === null ? (
        <Spinner />
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[290px_minmax(0,1fr)]">
          <UserList users={users} chosen={adding ? undefined : chosen?.id} tailsOf={tailsOf} runsOf={runsOf} onChoose={go} />
          {adding ? (
            <NewUser
              onCancel={() => nav(chosen ? `/users/${encodeURIComponent(chosen.id)}` : '/users')}
              onDone={(u) => {
                reload();
                go(u);
              }}
            />
          ) : chosen ? (
            <UserDetail
              key={chosen.id}
              u={chosen}
              sites={sites}
              domains={domains}
              runs={runsOf.get(chosen.id) ?? []}
              onChange={reload}
              onForgotten={() => {
                reload();
                nav('/users');
              }}
            />
          ) : (
            <Panel>
              <p className="p-5 text-sm text-gray-500 dark:text-gray-400">{id ? `No app user ${id}.` : 'No app users yet: + New user.'}</p>
            </Panel>
          )}
        </div>
      )}
    </div>
  );
}

const Panel = ({ children }: { children: ReactNode }) => (
  <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">{children}</div>
);

/** The token in a badge: how long it has left (auto: renewed by itself), or that there is none. */
function TokenBadge({ u }: { u: AppUser }) {
  const now = useNow();
  if (!u.token) return <Badge tone="error">no token</Badge>;
  const ms = Date.parse(u.token.expires_at) - now;
  if (u.token.renew_error)
    return (
      <Badge tone={ms <= 0 ? 'error' : 'warning'} title={u.token.renew_error}>
        renewing failed: trying again
      </Badge>
    );
  if (ms <= 0) return <Badge tone="error">token expired</Badge>;
  return (
    <Badge tone={ms < 120000 && !u.token.auto_renew ? 'warning' : 'success'}>
      {u.token.auto_renew ? 'auto · ' : ''}
      {left(ms)} left
    </Badge>
  );
}

/** A run's outcome in a few words: green when every answer was right, red when one was wrong or it failed. */
function verdictWords(v: VerdictSummary): { text: string; tone: 'success' | 'error' | 'warning' | 'gray' } {
  // Failed in words (the code is the run's, on its page), the state as every page says it.
  if (v.state === 'failed') return { text: `Failed · ${failureName(v.failure_reason)}`, tone: 'error' };
  if (v.state !== 'done') return { text: runStateLabel(v.state), tone: 'gray' };
  return { text: verdictLine(v.counts ?? {}) || 'no ends', tone: runTone(v.state, v.counts) as 'success' | 'error' | 'warning' | 'gray' };
}

function UserList({
  users,
  chosen,
  tailsOf,
  runsOf,
  onChoose,
}: {
  users: AppUser[];
  chosen?: string;
  tailsOf: (u: string) => number;
  runsOf: Map<string, VerdictSummary[]>;
  onChoose: (id: string) => void;
}) {
  const [q, setQ] = useState('');
  const shown = users.filter((u) => !q.trim() || `${u.name} ${u.id}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Panel>
      <div className="border-b border-gray-100 p-2.5 dark:border-gray-800">
        <input className={`${inputClass} w-full`} placeholder="Search name or id" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {shown.length === 0 && <p className="p-4 text-sm text-gray-500 dark:text-gray-400">No app users{q ? ' match' : ''}.</p>}
      {shown.map((u) => {
        const on = u.id === chosen;
        const n = tailsOf(u.id);
        const last = runsOf.get(u.id)?.[0];
        const w = last && verdictWords(last);
        return (
          <button
            key={u.id}
            type="button"
            onClick={() => onChoose(u.id)}
            className={[
              'block w-full cursor-pointer border-b border-l-[3px] border-b-gray-100 py-2.5 pr-3 pl-[13px] text-left last:border-b-0 dark:border-b-gray-800',
              on ? 'border-l-brand-500 bg-brand-100 dark:bg-brand-500/25' : 'border-l-transparent hover:bg-gray-50 dark:hover:bg-gray-800/50',
            ].join(' ')}
          >
            <div className="flex items-center gap-2">
              <span className={['truncate text-sm', on ? 'font-semibold text-brand-700 dark:text-white' : 'font-medium'].join(' ')}>{u.name}</span>
              <span className="font-mono text-[11px] text-gray-500 dark:text-gray-400">{u.id}</span>
              <span className="ml-auto shrink-0">
                <TokenBadge u={u} />
              </span>
            </div>
            <div className="mt-0.5 flex flex-wrap gap-x-2.5 text-xs text-gray-500 dark:text-gray-400">
              <span>
                {n} tail{n === 1 ? '' : 's'} installed
              </span>
              {w ? (
                <span className={TONE_TEXT[w.tone]}>
                  last run {shortWhen(last!.queued_at, { relative: false })}: {w.text}
                </span>
              ) : (
                <span>no runs yet</span>
              )}
            </div>
          </button>
        );
      })}
    </Panel>
  );
}

const TTLS: [number, string][] = [
  [300, '5 minutes'],
  [3600, '1 hour'],
  [8 * 3600, '8 hours'],
  [12 * 3600, '12 hours'],
];

/** How long a token lasts: mapper-server allows 300–43200 s (5 minutes to see one run out). */
function TtlSelect({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const list = TTLS.some(([s]) => s === value) ? TTLS : [...TTLS, [value, `${value} s`] as [number, string]];
  return (
    <select className={inputClass} value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {list.map(([s, l]) => (
        <option key={s} value={s}>
          {l}
        </option>
      ))}
    </select>
  );
}

/** A new token (for every site): how long, auto renew. */
function TokenForm({
  initial,
  submitLabel,
  extra,
  onSubmit,
  onCancel,
}: {
  initial: { ttl: number; autoRenew: boolean };
  submitLabel: string;
  extra?: ReactNode;
  onSubmit: (v: { ttl_s: number; auto_renew: boolean }) => Promise<void>;
  onCancel?: () => void;
}) {
  const [ttl, setTtl] = useState(initial.ttl);
  const [autoRenew, setAutoRenew] = useState(initial.autoRenew);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await onSubmit({ ttl_s: ttl, auto_renew: autoRenew });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-end gap-3 text-sm">
      {extra}
      <label className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-300">
        Valid for
        <TtlSelect value={ttl} onChange={setTtl} />
      </label>
      <label className="flex items-center gap-2 pb-1.5" title="Renewed when under 60 s are left, as an app would">
        <Toggle on={autoRenew} onChange={setAutoRenew} label="Auto renew" />
        Auto renew
      </label>
      <Button size="sm" loading={busy} onClick={() => void submit()}>
        {submitLabel}
      </Button>
      {onCancel && (
        <Button size="sm" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      )}
    </div>
  );
}

function NewUser({ onCancel, onDone }: { onCancel: () => void; onDone: (id: string) => void }) {
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Panel>
      <div className="border-b border-gray-100 px-5 py-3.5 text-lg font-semibold dark:border-gray-800">New app user</div>
      <div className="space-y-3 p-5">
        <TokenForm
          initial={{ ttl: 3600, autoRenew: true }}
          submitLabel="Create and get a token"
          onCancel={onCancel}
          extra={
            <>
              <label className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-300">
                Id
                <input className={`${inputClass} w-36`} value={id} onChange={(e) => setId(e.target.value)} placeholder="ken" />
              </label>
              <label className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-300">
                Name
                <input className={`${inputClass} w-44`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ken" />
              </label>
            </>
          }
          onSubmit={async (v) => {
            setError(null);
            try {
              await sim.issueToken(id.trim(), { ...v, name: name.trim() || undefined });
              onDone(id.trim());
            } catch (e) {
              setError(errorText(e));
            }
          }}
        />
                {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      </div>
    </Panel>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="border-b border-gray-100 px-5 py-4 last:border-b-0 dark:border-gray-800">
      {/* A section title as the portal's card headers: plain words, bold. */}
      <div className="mb-2.5 text-sm font-semibold text-gray-900 dark:text-white/90">{title}</div>
      {children}
    </div>
  );
}

function UserDetail({
  u,
  sites,
  domains,
  runs,
  onChange,
  onForgotten,
}: {
  u: AppUser;
  sites: Site[];
  domains: Map<string, SiteDomain>;
  runs: (VerdictSummary & { site: string })[];
  onChange: () => void;
  onForgotten: () => void;
}) {
  const confirmDrop = useConfirm();
  const confirm = useConfirm();
  const now = useNow();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const t = u.token;
  const ms = t ? Date.parse(t.expires_at) - now : 0;
  const ttl = u.ttl_s ?? 3600;
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
      onChange();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  // A token as the last one was (how long, auto renew), unless changed.
  const again = (autoRenew = u.auto_renew ?? true) =>
    act(() => sim.issueToken(u.id, { ttl_s: ttl, auto_renew: autoRenew }));
  const appLink = (site: string) => `/app/u/${encodeURIComponent(u.id)}/sites/${encodeURIComponent(site)}`;
  const siteName = (id: string) => sites.find((s) => s.external_id === id)?.name || id;

  return (
    <Panel>
      <div className="flex flex-wrap items-center gap-3 border-b border-gray-100 px-5 py-3.5 dark:border-gray-800">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{u.name}</h2>
        <span className="font-mono text-xs text-gray-500 dark:text-gray-400">{u.id}</span>
        <TokenBadge u={u} />
        <Button
          size="sm"
          variant="destructive"
          className="ml-auto"
          onClick={() =>
            void confirm({ title: `Forget ${u.name}?`, message: 'Their runs and tails on mapper-server stay.', confirm: 'Forget', danger: true }).then((ok) => {
              if (ok) void sim.deleteUser(u.id).then(onForgotten, (e) => setError(errorText(e)));
            })
          }
        >
          Forget
        </Button>
      </div>
      {error && (
        <div className="px-5 pt-4">
          <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>
        </div>
      )}

      <Section title="Token">
        {t && ms > 0 ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <Badge tone="success">valid</Badge>
            <span>
              <b>{left(ms)}</b> <span className="text-gray-500 dark:text-gray-400">left of {TTLS.find(([s]) => s === ttl)?.[1] ?? `${ttl} s`}</span>
            </span>
            <span className="h-1.5 w-40 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-800">
              <span className="block h-full bg-success-500" style={{ width: `${Math.max(0, Math.min(100, (ms / 1000 / ttl) * 100))}%` }} />
            </span>
            <label className="flex items-center gap-2" title="Renewed when under 60 s are left, as an app would (changing it gets a new token)">
              <Toggle on={t.auto_renew} disabled={busy} onChange={(on) => void again(on)} label="Auto renew" />
              Auto renew
            </label>
            <span className="ml-auto flex gap-2">
              {/* As every removing button: red outline, and asked first (the user is signed out of the app). */}
              <Button
                size="xs"
                variant="destructive"
                title="Forget the token, like signing out of the app"
                onClick={() =>
                  void confirmDrop({ title: `Drop ${u.name ?? u.id}'s token?`, message: 'The app is signed out until a new token is got.', confirm: 'Drop', danger: true }).then(
                    (ok) => ok && void act(() => sim.dropToken(u.id)),
                  )
                }
              >
                Drop
              </Button>
              <Button size="xs" variant="secondary" onClick={() => setEditing(!editing)}>
                {editing ? 'Close' : 'New token…'}
              </Button>
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <Badge tone="error">{t ? 'expired' : 'no token'}</Badge>
            <span className="text-gray-500 dark:text-gray-400">the app cannot connect as {u.name} until there is one</span>
            <span className="ml-auto flex gap-2">
              <Button size="xs" variant="secondary" onClick={() => setEditing(!editing)}>
                {editing ? 'Close' : 'Choose…'}
              </Button>
              <Button size="xs" loading={busy} onClick={() => void again()}>
                Get a token
              </Button>
            </span>
          </div>
        )}
        {editing && (
          <div className="mt-3 rounded-xl border border-gray-200 p-3 dark:border-gray-800">
            <TokenForm
              initial={{ ttl, autoRenew: u.auto_renew ?? true }}
              submitLabel="Get the new token"
              onSubmit={async (v) => {
                await act(() => sim.issueToken(u.id, v));
                setEditing(false);
              }}
            />
          </div>
        )}
      </Section>

      <Section title="Sites">
        {sites.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            No sites yet:{' '}
            <Link className="text-brand-600 hover:underline dark:text-brand-400" to="/sites">
              Sites
            </Link>
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500 dark:text-gray-400">
                <th className="pr-3 pb-1.5 font-medium">Site</th>
                <th className="pr-3 pb-1.5 font-medium">Tails installed</th>
                <th className="pr-3 pb-1.5 font-medium">Last run</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {sites.map((s) => {
                const n = domains.get(s.external_id)?.tails?.[u.id] ?? 0;
                const last = runs.find((r) => r.site === s.external_id);
                const w = last && verdictWords(last);
                return (
                  <tr key={s.external_id} className="border-t border-gray-100 dark:border-gray-800">
                    <td className="py-2.5 pr-3">
                      <b className="text-gray-900 dark:text-white">{s.name || s.external_id}</b> <span className="font-mono text-xs text-gray-500">{s.external_id}</span>
                    </td>
                    <td className="py-2.5 pr-3">{n || <span className="text-gray-400">—</span>}</td>
                    <td className="py-2.5 pr-3">{w ? <Badge tone={w.tone}>{w.text}</Badge> : <span className="text-gray-400">—</span>}</td>
                    <td className="py-2 text-right whitespace-nowrap">
                      <Link className="text-brand-600 hover:underline dark:text-brand-400" to={appLink(s.external_id)}>
                        Open in the app →
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Section>

      <Section title="Recent runs">
        {runs.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">No runs yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500 dark:text-gray-400">
                <th className="pr-3 pb-1.5 font-medium">Run</th>
                <th className="pr-3 pb-1.5 font-medium">Site</th>
                <th className="pb-1.5 font-medium">Verdict</th>
              </tr>
            </thead>
            <tbody>
              {runs.slice(0, 8).map((r) => {
                const w = verdictWords(r);
                return (
                  <tr key={r.run_id} className="border-t border-gray-100 dark:border-gray-800">
                    <td className="py-2.5 pr-3">
                      {/* Named by when it was queued (rule 2), its id small under it. */}
                      <Link className="font-medium text-brand-600 hover:underline dark:text-brand-400" title={fullWhen(r.queued_at)} to={`${appLink(r.site)}/runs/${encodeURIComponent(r.run_id)}`}>
                        {runName(r)}
                      </Link>
                      <div>
                        <RunId id={r.run_id} />
                      </div>
                    </td>
                    <td className="py-2.5 pr-3">{siteName(r.site)}</td>
                    <td className="py-2">
                      <Badge tone={w.tone}>{w.text}</Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Section>
    </Panel>
  );
}
