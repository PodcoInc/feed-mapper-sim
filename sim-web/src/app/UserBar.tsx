import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorText, sim } from '../api/client';
import type { AppUser } from '../api/types';
import { Badge, Button } from '../components/ui';

/** The user as the sim-server holds them, read again every 10 s (auto renew changes the token). */
export function useAppUser(user: string) {
  const [u, setU] = useState<AppUser | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(
    () =>
      sim
        .user(user)
        .then((v) => {
          setU(v);
          setError(null);
          return v;
        })
        .catch((e) => {
          setError(errorText(e));
          return null;
        }),
    [user],
  );
  useEffect(() => {
    void reload();
    const t = window.setInterval(() => void reload(), 10000);
    return () => window.clearInterval(t);
  }, [reload]);
  return { appUser: u, error, reload };
}

export function useNow(everyMs = 1000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(t);
  }, [everyMs]);
  return now;
}

export function left(ms: number): string {
  if (ms <= 0) return 'expired';
  const s = Math.floor(ms / 1000);
  if (s >= 3600) return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
  if (s >= 60) return `${Math.floor(s / 60)} min ${s % 60} s`;
  return `${s} s`;
}

/**
 * Who this tab acts as, and their token: how long it has left, which domains it allows, and a
 * button to get a new one (as the app's backend would).
 */
export function UserBar({ user, site, onRenewed }: { user: string; site?: string; onRenewed?: () => void }) {
  const { appUser, error, reload } = useAppUser(user);
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const [renewError, setRenewError] = useState<string | null>(null);

  const renew = async () => {
    setBusy(true);
    setRenewError(null);
    try {
      const t = appUser?.token;
      await sim.issueToken(user, {
        domains: t?.scope === 'all' ? 'all' : t?.scope === 'list' ? (t.domains ?? undefined) : undefined,
      });
      await reload();
      onRenewed?.();
    } catch (e) {
      setRenewError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const t = appUser?.token;
  const ms = t ? Date.parse(t.expires_at) - now : 0;
  const outOfScope = !!(t && site && t.domains && !t.domains.includes(site));
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-violet-200 bg-violet-50/60 px-4 py-2 text-sm dark:border-violet-500/30 dark:bg-violet-500/[0.07]">
      <span className="text-gray-600 dark:text-gray-300">App user</span>
      <span className="font-semibold text-gray-900 dark:text-white">
        {appUser?.name ?? user} <span className="font-normal text-gray-500">({user})</span>
      </span>
      {error && <Badge tone="error">{error}</Badge>}
      {appUser && !t && <Badge tone="error">no token</Badge>}
      {t && (
        <>
          <Badge tone={ms <= 0 ? 'error' : ms < 120000 ? 'warning' : 'success'} title={`Expires at ${new Date(t.expires_at).toLocaleString()}`}>
            token {ms <= 0 ? 'expired' : `${left(ms)} left`}
          </Badge>
          <span className="text-xs text-gray-500 dark:text-gray-400" title="The domains this token may use">
            {t.domains ? `domains: ${t.domains.join(', ')}` : 'domains: all'}
          </span>
          {t.auto_renew && <Badge tone="brand">auto renew</Badge>}
        </>
      )}
      {outOfScope && <Badge tone="warning">this site is not in the token: get a new token</Badge>}
      <span className="ml-auto flex items-center gap-2">
        {renewError && <span className="text-xs text-error-600 dark:text-error-400">{renewError}</span>}
        <Button size="xs" variant="soft" loading={busy} onClick={() => void renew()}>
          Get a new token
        </Button>
        <Link to="/app" className="text-xs text-brand-600 hover:underline dark:text-brand-400">
          Switch user
        </Link>
      </span>
    </div>
  );
}
