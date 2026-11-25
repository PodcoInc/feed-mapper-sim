import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorText, sim } from '../api/client';
import type { AppUser, Site } from '../api/types';
import { left, useNow } from '../app/UserBar';
import { Badge, Button, Card, ErrorBanner, inputClass, Spinner, Toggle } from '../components/ui';
import { useConfirm } from '../components/ui/Confirm';

/**
 * The app users the simulator acts as, and their tokens (lifetime, auto renew, which domains).
 * Signing in, as a field user does, is in the app (/app).
 */
export default function UsersPage() {
  const [users, setUsers] = useState<AppUser[] | null>(null);
  const [sites, setSites] = useState<Site[]>([]);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    sim.users().then(setUsers).catch((e) => setError(errorText(e)));
    sim.sites().then(setSites).catch((e) => setError(errorText(e)));
  }, []);
  useEffect(() => {
    reload();
    const t = window.setInterval(reload, 10000);
    return () => window.clearInterval(t);
  }, [reload]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-gray-900 dark:text-white">App users</h1>
        <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
          The simulator plays the app&apos;s backend: it gets each user a token (POST /auth/token with the mapping key) and keeps it; the browser
          never sees it. Open a site to act as that user in the app. To act as two users at once, open the second one in another tab.
        </p>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      <NewUser
        onDone={() => {
          setError(null);
          reload();
        }}
      />
      {users === null ? (
        <Spinner />
      ) : users.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">No app users yet.</p>
      ) : (
        users.map((u) => <UserCard key={u.id} u={u} sites={sites.filter((s) => s.members.includes(u.id))} onChange={reload} />)
      )}
    </div>
  );
}

type Scope = 'sites' | 'all' | 'list';

function TokenForm({
  initial,
  submitLabel,
  onSubmit,
}: {
  initial: { ttl: number; autoRenew: boolean; scope: Scope; domains: string };
  submitLabel: string;
  onSubmit: (v: { ttl_s: number; auto_renew: boolean; domains?: 'all' | string[] }) => Promise<void>;
}) {
  const [ttl, setTtl] = useState(initial.ttl);
  const [autoRenew, setAutoRenew] = useState(initial.autoRenew);
  const [scope, setScope] = useState<Scope>(initial.scope);
  const [domains, setDomains] = useState(initial.domains);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await onSubmit({
        ttl_s: ttl,
        auto_renew: autoRenew,
        domains:
          scope === 'all'
            ? 'all'
            : scope === 'list'
              ? domains
                  .split(',')
                  .map((d) => d.trim())
                  .filter(Boolean)
              : undefined,
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-end gap-3 text-sm">
      <label className="flex flex-col gap-1">
        Valid for (s)
        <input
          className={`${inputClass} w-24`}
          type="number"
          min={300}
          max={43200}
          step={60}
          value={ttl}
          onChange={(e) => setTtl(Number(e.target.value))}
          title="300–43200 (mapper-server's limits); 300 to see a token expire soon"
        />
      </label>
      <label className="flex items-center gap-2 pb-1.5" title="Renew when under 60 s are left, as an app would">
        <Toggle on={autoRenew} onChange={setAutoRenew} label="Auto renew" />
        Auto renew
      </label>
      <label className="flex flex-col gap-1">
        Domains
        <select className={inputClass} value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
          <option value="sites">the sites they are a member of</option>
          <option value="all">all (no limit)</option>
          <option value="list">these…</option>
        </select>
      </label>
      {scope === 'list' && (
        <label className="flex flex-col gap-1">
          External ids (comma separated)
          <input className={`${inputClass} w-56`} value={domains} onChange={(e) => setDomains(e.target.value)} placeholder="SITE-40, SITE-41" />
        </label>
      )}
      <Button size="sm" loading={busy} onClick={() => void submit()}>
        {submitLabel}
      </Button>
    </div>
  );
}

function NewUser({ onDone }: { onDone: () => void }) {
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Card header={<span className="font-medium">New app user</span>}>
      <div className="space-y-3">
        <div className="flex flex-wrap gap-3 text-sm">
          <label className="flex flex-col gap-1">
            Id
            <input className={`${inputClass} w-40`} value={id} onChange={(e) => setId(e.target.value)} placeholder="ken" />
          </label>
          <label className="flex flex-col gap-1">
            Name
            <input className={`${inputClass} w-48`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ken" />
          </label>
        </div>
        <TokenForm
          initial={{ ttl: 3600, autoRenew: false, scope: 'sites', domains: '' }}
          submitLabel="Get token"
          onSubmit={async (v) => {
            setError(null);
            try {
              await sim.issueToken(id.trim(), { ...v, name: name.trim() || undefined });
              setId('');
              setName('');
              onDone();
            } catch (e) {
              setError(errorText(e));
            }
          }}
        />
        <p className="text-xs text-gray-500 dark:text-gray-400">
          By default the token allows the sites the user is a member of (as a real backend would), so add the user to a site first (Sites page).
        </p>
        {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      </div>
    </Card>
  );
}

function UserCard({ u, sites, onChange }: { u: AppUser; sites: Site[]; onChange: () => void }) {
  const confirm = useConfirm();
  const now = useNow();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const t = u.token;
  const ms = t ? Date.parse(t.expires_at) - now : 0;
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      onChange();
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <Card
      header={
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold text-gray-900 dark:text-white">{u.name}</span>
          <span className="text-sm text-gray-500">{u.id}</span>
          {!t ? (
            <Badge tone="gray">no token</Badge>
          ) : (
            <>
              <Badge tone={ms <= 0 ? 'error' : ms < 120000 ? 'warning' : 'success'}>token {ms <= 0 ? 'expired' : `${left(ms)} left`}</Badge>
              <span className="text-xs text-gray-500 dark:text-gray-400">{t.domains ? `domains: ${t.domains.join(', ')}` : 'domains: all'}</span>
              {t.auto_renew && <Badge tone="brand">auto renew</Badge>}
            </>
          )}
          <span className="ml-auto flex gap-2">
            <Button size="xs" variant="soft" onClick={() => setEditing(!editing)}>
              {editing ? 'Close' : 'New token…'}
            </Button>
            {t && (
              <Button size="xs" variant="secondary" onClick={() => void act(() => sim.dropToken(u.id))} title="Forget the token, like signing out of the app">
                Drop token
              </Button>
            )}
            <Button
              size="xs"
              variant="ghost"
              onClick={() =>
                void confirm({ title: `Forget ${u.name}?`, message: 'Their runs and tails on mapper-server stay.', confirm: 'Forget', danger: true }).then(
                  (ok) => {
                    if (ok) void act(() => sim.deleteUser(u.id));
                  },
                )
              }
            >
              Forget
            </Button>
          </span>
        </div>
      }
    >
      <div className="space-y-3">
        {editing && (
          <TokenForm
            initial={{
              ttl: u.ttl_s ?? 3600,
              autoRenew: u.auto_renew ?? false,
              scope: t?.scope ?? 'sites',
              domains: t?.scope === 'list' ? (t.domains ?? []).join(', ') : '',
            }}
            submitLabel="Get new token"
            onSubmit={async (v) => {
              await act(() => sim.issueToken(u.id, v));
              setEditing(false);
            }}
          />
        )}
        {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
        {sites.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Not a member of any site. <Link className="text-brand-600 hover:underline dark:text-brand-400" to="/sites">Sites</Link>
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {sites.map((s) => (
              <Link
                key={s.external_id}
                to={`/app/u/${encodeURIComponent(u.id)}/sites/${encodeURIComponent(s.external_id)}`}
                className="rounded-lg border border-gray-200 px-3 py-2 text-sm hover:border-brand-400 hover:bg-brand-50 dark:border-gray-700 dark:hover:bg-brand-500/10"
              >
                <span className="font-medium text-gray-900 dark:text-white">{s.name}</span>{' '}
                <span className="text-gray-500">{s.external_id}</span>
                {t?.domains && !t.domains.includes(s.external_id) && (
                  <Badge tone="warning" className="ml-2">
                    not in token
                  </Badge>
                )}
              </Link>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}
