import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { errorText, sim } from '../api/client';
import type { AppUser } from '../api/types';
import { Badge, Button } from '../components/ui';
import { when } from './results';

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

export const RENEWED = 'sim:token-renewed';
/** A call was refused for the token (401); its detail is the user. */
export const SIGNED_OUT = 'sim:signed-out';

/** Gets the user a new token (as the app's backend would) and tells the pages to reload. */
export async function renewToken(user: string) {
  await sim.issueToken(user, {});
  window.dispatchEvent(new Event(RENEWED));
}

/** Runs `fn` after the user got a new token from the header menu (pages reconnect or reload). */
export function useTokenRenewed(fn: () => void) {
  useEffect(() => {
    window.addEventListener(RENEWED, fn);
    return () => window.removeEventListener(RENEWED, fn);
  }, [fn]);
}

/**
 * Who this tab acts as, in the top bar: the name and a dot for the token (green, orange in its
 * last 2 min, red when gone). Tapping it opens the token's time left, Get a new token (as the
 * app's backend would), Switch user and Sign out.
 */
/** `portal`: this run in the portal (a simulator tool), offered in the menu so the bar stays short on a phone. */
export function UserMenu({ user, portal }: { user: string; portal?: string }) {
  const { appUser, error, reload } = useAppUser(user);
  const now = useNow();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [renewError, setRenewError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  const renew = async () => {
    setBusy(true);
    setRenewError(null);
    try {
      await sim.issueToken(user, {});
      await reload();
      window.dispatchEvent(new Event(RENEWED));
    } catch (e) {
      setRenewError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const t = appUser?.token;
  const ms = t ? Date.parse(t.expires_at) - now : 0;
  // A saved auto-renew user whose token could not be got (at start): no token, not "expired" (its
  // expires_at is the zero time); why is in renew_error.
  const none = !t || (!!t.renew_error && ms <= 0);
  const bad = !!error || (appUser && none) || (t && ms <= 0);
  const dot = bad ? 'bg-error-500' : ms < 120000 ? 'bg-warning-500' : 'bg-success-500';
  const short = none ? 'no token' : ms <= 0 ? 'expired' : ms >= 3600000 ? `${Math.floor(ms / 3600000)} h` : ms >= 60000 ? `${Math.floor(ms / 60000)} min` : `${Math.floor(ms / 1000)} s`;
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex cursor-pointer items-center gap-1.5 rounded-full border border-gray-200 px-2.5 py-1 text-sm hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-white/5"
        title={t?.renew_error && none ? t.renew_error : 'App user and token'}
      >
        <span className={['h-2 w-2 rounded-full', dot].join(' ')} />
        <span className="font-medium text-gray-800 dark:text-gray-100">{appUser?.name ?? user}</span>
        <span className={['text-xs', bad ? 'text-error-600 dark:text-error-400' : 'text-gray-500'].join(' ')}>{error ? 'error' : short}</span>
        <span className="text-xs text-gray-400">▾</span>
      </button>
      {open && (
        <div className="absolute right-0 top-full z-30 mt-2 w-64 rounded-xl border border-gray-200 bg-white p-3 text-sm shadow-lg dark:border-gray-700 dark:bg-gray-900">
          <div className="font-semibold text-gray-900 dark:text-white">
            {appUser?.name ?? user} <span className="font-normal text-gray-500">({user})</span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {error && <Badge tone="error">{error}</Badge>}
            {appUser && none && (
              <Badge tone="error" title={t?.renew_error}>
                no token
              </Badge>
            )}
            {t && !none && (
              <Badge tone={ms <= 0 ? 'error' : ms < 120000 ? 'warning' : 'success'} title={`Expires at ${when(t.expires_at)}`}>
                token {ms <= 0 ? 'expired' : `${left(ms)} left`}
              </Badge>
            )}
            {t?.auto_renew && <Badge tone="brand">auto renew</Badge>}
          </div>
          {t?.renew_error && <p className="mt-2 text-xs text-error-600 dark:text-error-400">{t.renew_error}</p>}
          {renewError && <p className="mt-2 text-xs text-error-600 dark:text-error-400">{renewError}</p>}
          <Button size="xs" variant="soft" className="mt-3 w-full" loading={busy} onClick={() => void renew()}>
            Get a new token
          </Button>
          {portal && (
            <a
              href={portal}
              target="_blank"
              rel="noreferrer"
              className="mt-2 block text-xs text-violet-700 hover:underline dark:text-violet-300"
              title="This run in the Feed Portal: its waveforms, scores and match graph (simulator only; the real app has no portal)"
            >
              This run in the portal ↗
            </a>
          )}
          <div className="mt-3 flex items-center justify-between border-t border-gray-100 pt-2 text-xs dark:border-gray-800">
            <Link to="/app" className="text-brand-600 hover:underline dark:text-brand-400" onClick={() => setOpen(false)}>
              Switch user
            </Link>
            <button
              type="button"
              className="cursor-pointer text-gray-500 hover:underline"
              title="Sign out: the app's backend drops this user's token"
              onClick={() => void sim.dropToken(user).finally(() => nav('/app'))}
            >
              Sign out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
